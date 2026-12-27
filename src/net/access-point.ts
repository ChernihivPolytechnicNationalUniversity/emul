import { cipherHeader, countOf, hmacMd5, open, OVERHEAD, rc4, seal, type CipherName, type Protection } from "./ciphers"
import { aesWrap, hmacSha1, joined, PROTECTED, pskOf, sha1Prf } from "./crypto"
import { MODES, wepKey, type Mode, type Security } from "./security"

const BROADCAST = "ff:ff:ff:ff:ff:ff"
const TU_US = 1024
const BEACON_TU = 100
export const RATES_B = [0x82, 0x84, 0x8b, 0x96, 0x0c, 0x12, 0x18, 0x24]
const RATES_G = [0x30, 0x48, 0x60, 0x6c]
export const SNAP = [0xaa, 0xaa, 0x03, 0, 0, 0]
const ASSOCIATED = 0xc001
const CAPABILITY = 0x0421
export const MANAGEMENT = 24
export const TYPE = { ASSOC_REQUEST: 0x00, ASSOC_RESPONSE: 0x10, REASSOC_REQUEST: 0x20, REASSOC_RESPONSE: 0x30, PROBE_REQUEST: 0x40, PROBE_RESPONSE: 0x50, BEACON: 0x80, DISASSOC: 0xa0, AUTH: 0xb0, DEAUTH: 0xc0 } as const
const REASON_NOT_ASSOCIATED = 7
const REASON_LEAVING = 3
const UNSUPPORTED_AUTH = 13

const REASON_HANDSHAKE_TIMEOUT = 15
const INVALID_ELEMENT = 40
export const PRIVACY = 0x0010
export const EAPOL = [0x88, 0x8e]
const GROUP_KEY = 1
const TRIES = 4
const RETRY_US = 1_000_000
export const KEY = { INFO: 5, REPLAY: 9, NONCE: 17, IV: 49, MIC: 81, DATA_LENGTH: 97, DATA: 99 } as const
export const INFO = { MD5: 1, SHA1: 2, PAIRWISE: 8, INSTALL: 0x40, ACK: 0x80, MIC: 0x100, SECURE: 0x200, SEALED: 0x1000 } as const
const DESCRIPTOR = { RSN: 2, WPA: 254 } as const
const UNSUPPORTED_KEYS = 43
const KEY_LENGTH: Record<CipherName, number> = { wep: 13, tkip: 32, ccmp: 16 }

export type ApConfig = { ssid: string; channel: number; bssid: string; onlyB?: boolean; security?: Security; password?: string }
type Stage = "hello" | "keys" | "group"
type Handshake = { rsn: boolean; pair: "tkip" | "ccmp"; stage: Stage; nonce: Uint8Array; replay: number; tries: number; at: number; ptk: Uint8Array | null }
export type Session = Protection & { sent: number; heard: number }
export const session = (cipher: CipherName, key: Uint8Array): Session => ({ cipher, key, sent: 0, heard: -1 })

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))
export const macOf = (b: Uint8Array, at: number) => Array.from(b.subarray(at, at + 6), (v) => v.toString(16).padStart(2, "0")).join(":")
export const bytesOf = (mac: string) => mac.split(":").map((v) => parseInt(v, 16))

export class AccessPoint {
  config: ApConfig
  readonly stations = new Set<string>()
  private readonly known = new Set<string>()
  private readonly pending = new Map<string, Handshake>()
  private readonly sessions = new Map<string, Session>()
  private readonly mode: Mode | null
  private readonly group: Session | null
  private psk: Uint8Array | null = null
  private now = 0
  private sequence = 0
  send: (frame: Uint8Array) => void = () => {}
  onEthernet: (frame: Uint8Array) => void = () => {}
  onStation: (mac: string, joined: boolean) => void = () => {}

  constructor(config: ApConfig) {
    this.config = config
    this.mode = config.security ? MODES[config.security] : null
    this.group = this.mode && session(this.mode.group, this.mode.group === "wep" ? wepKey(config.password ?? "") ?? new Uint8Array(5) : random(KEY_LENGTH[this.mode.group]))
  }
  readonly beaconUs = BEACON_TU * TU_US

  private get fastRates() {
    return this.config.onlyB ? [] : [50, RATES_G.length, ...RATES_G]
  }
  private get capability() {
    return CAPABILITY | (this.mode ? PRIVACY : 0)
  }

  beacon(timeUs: number) {
    this.now = timeUs
    for (const [mac, h] of this.pending) if (timeUs - h.at >= RETRY_US) this.challenge(mac, h)
    this.send(this.management(TYPE.BEACON, BROADCAST, [...this.description(timeUs), 5, 4, 0, 1, 0, 0]))
  }
  private description(timeUs: number) {
    const { ssid, channel } = this.config
    const name = new TextEncoder().encode(ssid)
    const low = timeUs >>> 0
    const high = Math.floor(timeUs / 2 ** 32)
    return [
      ...[low, low >>> 8, low >>> 16, low >>> 24, high, high >>> 8, high >>> 16, high >>> 24].map((v) => v & 255),
      BEACON_TU, 0, this.capability & 255, this.capability >> 8,
      0, name.length, ...name,
      1, RATES_B.length, ...RATES_B,
      3, 1, channel,
      ...this.fastRates,
      ...(this.mode?.rsn ?? []),
      ...(this.mode?.wpa ?? []),
    ]
  }
  private header(control: number, flags: number, a1: string, a2: string, a3: string) {
    const n = this.sequence++ & 0xfff
    return [control, flags, 0, 0, ...bytesOf(a1), ...bytesOf(a2), ...bytesOf(a3), (n << 4) & 255, n >> 4]
  }
  private management(type: number, to: string, body: number[]) {
    return Uint8Array.from([...this.header(type, 0, to, this.config.bssid, this.config.bssid), ...body])
  }

  heard(frame: Uint8Array, timeUs: number) {
    this.now = timeUs
    if (frame.length < 10) return
    const kind = (frame[0] >> 2) & 3
    if (kind === 0 && frame.length >= MANAGEMENT) this.manage(frame, timeUs)
    else if (kind === 2 && frame.length >= MANAGEMENT) this.data(frame)
  }
  private manage(frame: Uint8Array, timeUs: number) {
    const { bssid, ssid } = this.config
    const type = frame[0] & 0xf0
    const to = macOf(frame, 4)
    const from = macOf(frame, 10)
    if (type === TYPE.PROBE_REQUEST) {
      const wanted = element(frame, MANAGEMENT, 0)
      if (wanted?.length && new TextDecoder().decode(wanted) !== ssid) return
      return this.send(this.management(TYPE.PROBE_RESPONSE, from, this.description(timeUs)))
    }
    if (to !== bssid) return
    switch (type) {
      case TYPE.AUTH: {
        const open = frame[MANAGEMENT] === 0 && frame[MANAGEMENT + 1] === 0
        if (frame[MANAGEMENT + 2] !== 1) return
        if (open) this.known.add(from)
        return this.send(this.management(TYPE.AUTH, from, [frame[MANAGEMENT], frame[MANAGEMENT + 1], 2, 0, open ? 0 : UNSUPPORTED_AUTH, 0]))
      }
      case TYPE.ASSOC_REQUEST:
      case TYPE.REASSOC_REQUEST: {
        if (!this.known.has(from)) return this.send(this.management(TYPE.DEAUTH, from, [REASON_NOT_ASSOCIATED, 0]))
        const chosen = this.chosen(frame, MANAGEMENT + (type === TYPE.ASSOC_REQUEST ? 4 : 10))
        const refused = typeof chosen === "number" ? chosen : 0
        const open = !this.mode || this.mode.group === "wep"
        this.leave(from)
        if (!refused && open) {
          this.stations.add(from)
          if (this.group) this.sessions.set(from, session("wep", this.group.key))
        }
        this.send(this.management(type === TYPE.ASSOC_REQUEST ? TYPE.ASSOC_RESPONSE : TYPE.REASSOC_RESPONSE, from, [this.capability & 255, this.capability >> 8, refused, 0, ASSOCIATED & 255, ASSOCIATED >> 8, 1, RATES_B.length, ...RATES_B, ...this.fastRates]))
        if (typeof chosen === "number") return
        if (open) return this.onStation(from, true)
        const h: Handshake = { ...chosen, stage: "hello", nonce: random(32), replay: 0, tries: 0, at: timeUs, ptk: null }
        this.pending.set(from, h)
        return this.challenge(from, h)
      }
      case TYPE.DISASSOC:
      case TYPE.DEAUTH:
        this.known.delete(from)
        this.leave(from)
    }
  }
  private leave(mac: string) {
    this.pending.delete(mac)
    this.sessions.delete(mac)
    if (this.stations.delete(mac)) this.onStation(mac, false)
  }

  private chosen(frame: Uint8Array, at: number): { rsn: boolean; pair: "tkip" | "ccmp" } | number {
    const mode = this.mode
    if (!mode || mode.group === "wep") return { rsn: false, pair: "tkip" }
    if (!mode.psk) return UNSUPPORTED_KEYS
    if (mode.rsn && element(frame, at, 48)) return { rsn: true, pair: "ccmp" }
    if (mode.wpa && element(frame, at, 221, [0x00, 0x50, 0xf2, 1])) return { rsn: false, pair: "tkip" }
    return INVALID_ELEMENT
  }

  private challenge(mac: string, h: Handshake) {
    if (h.tries++ >= TRIES) {
      this.known.delete(mac)
      this.leave(mac)
      return this.send(this.management(TYPE.DEAUTH, mac, [REASON_HANDSHAKE_TIMEOUT, 0]))
    }
    h.at = this.now
    h.replay++
    const hash = h.pair === "ccmp" ? INFO.SHA1 : INFO.MD5
    const iv = h.stage === "group" ? random(16) : new Uint8Array(16)
    const kek = h.ptk?.subarray(16, 32)
    const group = this.group!
    let info = hash | INFO.PAIRWISE | INFO.ACK
    let data = new Uint8Array(0)
    if (h.stage === "keys") {
      info |= INFO.INSTALL | INFO.MIC
      if (h.rsn) {
        info |= INFO.SECURE | INFO.SEALED
        data = aesWrap(kek!, this.keyData()) as Uint8Array<ArrayBuffer>
      } else data = Uint8Array.from(this.mode!.wpa!)
    } else if (h.stage === "group") {
      info = hash | (GROUP_KEY << 4) | INFO.ACK | INFO.MIC | INFO.SECURE
      data = rc4(joined(iv, kek!), group.key, 256) as Uint8Array<ArrayBuffer>
    }
    const p = new Uint8Array(KEY.DATA + data.length)
    const view = new DataView(p.buffer)
    p.set([1, 3])
    view.setUint16(2, p.length - 4)
    p[4] = h.rsn ? DESCRIPTOR.RSN : DESCRIPTOR.WPA
    view.setUint16(KEY.INFO, info)
    view.setUint16(7, KEY_LENGTH[h.stage === "group" ? group.cipher : h.pair])
    view.setUint32(KEY.REPLAY + 4, h.replay)
    p.set(h.nonce, KEY.NONCE)
    p.set(iv, KEY.IV)
    view.setUint16(KEY.DATA_LENGTH, data.length)
    p.set(data, KEY.DATA)
    if (h.ptk) p.set(this.mic(h, p), KEY.MIC)
    this.carry(mac, this.config.bssid, joined(EAPOL, p), this.sessions.get(mac) ?? null)
  }
  private mic(h: Handshake, packet: Uint8Array) {
    const key = h.ptk!.subarray(0, 16)
    return h.pair === "ccmp" ? hmacSha1(key, packet).subarray(0, 16) : hmacMd5(key, packet)
  }
  private keyData() {
    const { key } = this.group!
    const data = [...this.mode!.rsn!, ...(this.mode!.wpa ?? []), 0xdd, 6 + key.length, 0x00, 0x0f, 0xac, 1, GROUP_KEY, 0, ...key]
    if (data.length % 8) data.push(0xdd)
    while (data.length % 8) data.push(0)
    return Uint8Array.from(data)
  }
  private answered(mac: string, packet: Uint8Array) {
    const h = this.pending.get(mac)
    if (!h || packet.length < KEY.DATA || packet[1] !== 3) return
    const view = new DataView(packet.buffer, packet.byteOffset, packet.length)
    if (!(view.getUint16(KEY.INFO) & INFO.MIC) || view.getUint32(KEY.REPLAY + 4) !== h.replay) return
    const ptk = h.ptk ?? this.pairwise(mac, h.nonce, packet.subarray(KEY.NONCE, KEY.NONCE + 32))
    const unsigned = packet.slice(0, 4 + view.getUint16(2))
    unsigned.fill(0, KEY.MIC, KEY.MIC + 16)
    if (this.mic({ ...h, ptk }, unsigned).some((v, i) => v !== packet[KEY.MIC + i])) return
    h.ptk = ptk
    h.tries = 0
    if (h.stage === "hello") {
      h.stage = "keys"
      return this.challenge(mac, h)
    }
    if (h.stage === "keys") {
      this.sessions.set(mac, session(h.pair, ptk.slice(32, 32 + KEY_LENGTH[h.pair])))
      if (!h.rsn) {
        h.stage = "group"
        return this.challenge(mac, h)
      }
    }
    this.pending.delete(mac)
    this.stations.add(mac)
    this.onStation(mac, true)
  }
  private pairwise(mac: string, ours: Uint8Array, theirs: Uint8Array) {
    this.psk ??= pskOf(this.config.password!, this.config.ssid)
    const [low, high] = [this.config.bssid, mac].sort()
    const first = ours.findIndex((v, i) => v !== theirs[i])
    const [a, b] = ours[first] < theirs[first] ? [ours, theirs] : [theirs, ours]
    return sha1Prf(this.psk, "Pairwise key expansion", joined(bytesOf(low), bytesOf(high), a, b), 64)
  }

  private data(frame: Uint8Array) {
    const from = macOf(frame, 10)
    if ((frame[1] & 3) !== 1 || macOf(frame, 4) !== this.config.bssid) return
    if (!this.stations.has(from) && !this.pending.has(from)) return this.send(this.management(TYPE.DEAUTH, from, [REASON_NOT_ASSOCIATED, 0]))
    const known = this.sessions.get(from)
    if (frame[1] & PROTECTED) {
      const count = known ? countOf(known.cipher, frame) : 0
      const opened = known && (known.cipher === "wep" || count > known.heard) ? open(known, frame) : null
      if (!opened) return
      known!.heard = count
      const at = 24 + (frame[0] & 0x80 ? 2 : 0)
      const { header, trailer } = OVERHEAD[known!.cipher]
      frame = joined(opened.subarray(0, at), opened.subarray(at + header, -trailer))
    } else if (known && !this.pending.has(from)) return
    const subtype = frame[0] >> 4
    if (subtype & 4) return
    const at = subtype & 8 ? 26 : 24
    if (frame.length < at + 8 || SNAP.some((v, i) => frame[at + i] !== v)) return
    if (frame[at + 6] === EAPOL[0] && frame[at + 7] === EAPOL[1]) return this.answered(from, frame.subarray(at + 8))
    if (!this.stations.has(from)) return
    const out = new Uint8Array(14 + frame.length - at - 8)
    out.set(frame.subarray(16, 22), 0)
    out.set(frame.subarray(10, 16), 6)
    out.set(frame.subarray(at + 6), 12)
    this.onEthernet(out)
  }

  deliver(ethernet: Uint8Array) {
    if (ethernet.length < 14) return
    const to = macOf(ethernet, 0)
    if (!(ethernet[0] & 1) && !this.stations.has(to)) return
    if (!this.stations.size) return
    this.carry(to, macOf(ethernet, 6), ethernet.subarray(12), ethernet[0] & 1 ? this.group : (this.sessions.get(to) ?? null))
  }
  private carry(to: string, from: string, payload: Uint8Array, by: Session | null) {
    const header = this.header(0x08, 0x02 | (by ? PROTECTED : 0), to, this.config.bssid, from)
    if (!by) return this.send(joined(header, SNAP, payload))
    const id = by === this.group && by.cipher !== "wep" ? GROUP_KEY : 0
    this.send(seal(by, joined(header, cipherHeader(by.cipher, ++by.sent, id), SNAP, payload, new Uint8Array(OVERHEAD[by.cipher].trailer))))
  }
  dismiss() {
    for (const mac of [...this.stations, ...this.pending.keys()]) {
      this.send(this.management(TYPE.DEAUTH, mac, [REASON_LEAVING, 0]))
      if (this.stations.has(mac)) this.onStation(mac, false)
    }
    this.drop()
  }
  drop() {
    this.stations.clear()
    this.pending.clear()
    this.sessions.clear()
    this.known.clear()
  }
}

export function element(frame: Uint8Array, at: number, id: number, start: number[] = []): Uint8Array | null {
  while (at + 2 <= frame.length) {
    const length = frame[at + 1]
    if (frame[at] === id && start.every((v, i) => frame[at + 2 + i] === v)) return frame.subarray(at + 2, at + 2 + length)
    at += 2 + length
  }
  return null
}
