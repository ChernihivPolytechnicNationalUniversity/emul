import { bytesOf, EAPOL, element, INFO, KEY, macOf, MANAGEMENT, PRIVACY, RATES_B, session, SNAP, TYPE, type Session } from "./access-point"
import { cipherHeader, countOf, open, OVERHEAD, seal } from "./ciphers"
import { aesUnwrap, hmacSha1, joined, PROTECTED, pskOf, sha1Prf } from "./crypto"

const RETRY_US = 1_000_000
const LEAVING = 8
const CAPABILITY = 0x0421
const RSN = [48, 20, 1, 0]
const OUI = [0x00, 0x0f, 0xac]
const CCMP = 4
const TKIP = 2
const PSK = 2
const GROUP_DATA = 1
const BROADCAST = "ff:ff:ff:ff:ff:ff"
const ZERO = new Uint8Array(32)

type Hotspot = { ssid: string; bssid: string; group: number | null }

export class Station {
  readonly mac: string
  private spot: Hotspot | null = null
  private stage: "idle" | "auth" | "assoc" | "keys" | "joined" = "idle"
  private at = -Infinity
  private sequence = 0
  private psk: { of: string; key: Uint8Array } | null = null
  private nonce: Uint8Array = ZERO
  private ptk: Uint8Array | null = null
  private pair: Session | null = null
  private group: Session | null = null
  passwordOf: (ssid: Uint8Array) => string = () => ""
  send: (frame: Uint8Array) => void = () => {}
  onEthernet: (frame: Uint8Array) => void = () => {}
  onJoined: (ssid: string | null) => void = () => {}

  constructor(mac: string) {
    this.mac = mac
  }
  get joined() {
    return this.stage === "joined"
  }
  get bssid() {
    return this.spot?.bssid ?? null
  }

  heard(frame: Uint8Array, timeUs: number) {
    if (frame.length < MANAGEMENT) return
    const kind = (frame[0] >> 2) & 3
    if (kind === 0) this.manage(frame, timeUs)
    else if (kind === 2) this.data(frame)
  }
  part() {
    if (this.spot && this.stage !== "idle") this.send(Uint8Array.from([...this.header(TYPE.DISASSOC, 0, this.spot.bssid), LEAVING, 0]))
    this.leave()
  }
  leave() {
    const was = this.joined
    this.stage = "idle"
    this.at = -Infinity
    this.ptk = this.pair = this.group = null
    if (was) this.onJoined(null)
  }

  private header(control: number, flags: number, to: string) {
    const n = this.sequence++ & 0xfff
    return [control, flags, 0, 0, ...bytesOf(this.spot!.bssid), ...bytesOf(this.mac), ...bytesOf(to), (n << 4) & 255, n >> 4]
  }
  private manage(frame: Uint8Array, timeUs: number) {
    const type = frame[0] & 0xf0
    if (type === TYPE.BEACON) return this.seen(frame, timeUs)
    if (!this.spot || macOf(frame, 10) !== this.spot.bssid || ![this.mac, BROADCAST].includes(macOf(frame, 4))) return
    if (type === TYPE.DEAUTH || type === TYPE.DISASSOC) {
      this.leave()
      this.at = timeUs
    } else if (type === TYPE.AUTH && this.stage === "auth" && !frame[MANAGEMENT + 4] && !frame[MANAGEMENT + 5]) this.associate()
    else if (type === TYPE.ASSOC_RESPONSE && this.stage === "assoc" && !frame[MANAGEMENT + 2] && !frame[MANAGEMENT + 3]) {
      this.stage = this.spot.group === null ? "joined" : "keys"
      if (this.joined) this.onJoined(this.spot.ssid)
    }
  }
  private seen(frame: Uint8Array, timeUs: number) {
    const name = element(frame, MANAGEMENT + 12, 0)
    if (!name?.length) return
    const ssid = new TextDecoder().decode(name)
    const bssid = macOf(frame, 10)
    const rsn = element(frame, MANAGEMENT + 12, 48)
    const secured = ((frame[MANAGEMENT + 10] | (frame[MANAGEMENT + 11] << 8)) & PRIVACY) !== 0
    if (this.spot && (this.spot.ssid !== ssid || this.spot.bssid !== bssid || (this.spot.group !== null) !== secured)) this.leave()
    if (this.joined || timeUs - this.at < RETRY_US) return
    if (secured) {
      const password = this.passwordOf(name)
      if (!rsn || !password) return
      const of = JSON.stringify([ssid, password])
      if (this.psk?.of !== of) this.psk = { of, key: pskOf(password, ssid) }
    }
    this.ptk = this.pair = this.group = null
    this.spot = { ssid, bssid, group: secured ? rsn![5] : null }
    this.stage = "auth"
    this.at = timeUs
    this.send(Uint8Array.from([...this.header(TYPE.AUTH, 0, bssid), 0, 0, 1, 0, 0, 0]))
  }
  private get rsn() {
    return [...RSN, ...OUI, this.spot!.group!, 1, 0, ...OUI, CCMP, 1, 0, ...OUI, PSK, 0, 0]
  }
  private associate() {
    this.stage = "assoc"
    const { ssid, bssid, group } = this.spot!
    const name = new TextEncoder().encode(ssid)
    const capability = CAPABILITY | (group === null ? 0 : PRIVACY)
    this.send(Uint8Array.from([...this.header(TYPE.ASSOC_REQUEST, 0, bssid), capability & 255, capability >> 8, 1, 0, 0, name.length, ...name, 1, RATES_B.length, ...RATES_B, ...(group === null ? [] : this.rsn)]))
  }

  private data(frame: Uint8Array) {
    if (!this.spot || (frame[1] & 3) !== 2 || macOf(frame, 10) !== this.spot.bssid) return
    const everyone = (frame[4] & 1) === 1
    if (!everyone && macOf(frame, 4) !== this.mac) return
    if (macOf(frame, 16) === this.mac) return
    const qos = frame[0] & 0x80 ? 2 : 0
    if (frame[1] & PROTECTED) {
      const by = everyone ? this.group : this.pair
      const count = by ? countOf(by.cipher, frame) : 0
      const opened = by && count > by.heard ? open(by, frame) : null
      if (!opened) return
      by!.heard = count
      const { header, trailer } = OVERHEAD[by!.cipher]
      frame = joined(opened.subarray(0, 24 + qos), opened.subarray(24 + qos + header, -trailer))
    } else if (this.pair) return
    const at = 24 + qos
    if (frame[0] & 0x40 || frame.length < at + 8 || SNAP.some((v, i) => frame[at + i] !== v)) return
    if (frame[at + 6] === EAPOL[0] && frame[at + 7] === EAPOL[1]) return this.keys(frame.subarray(at + 8))
    if (this.joined) this.onEthernet(joined(frame.subarray(4, 10), frame.subarray(16, 22), frame.subarray(at + 6)))
  }
  deliver(ethernet: Uint8Array) {
    if (this.joined && ethernet.length >= 14) this.carry(macOf(ethernet, 0), ethernet.subarray(12))
  }
  private carry(to: string, payload: Uint8Array) {
    const by = this.pair
    const header = this.header(0x08, 0x01 | (by ? PROTECTED : 0), to)
    this.send(by ? seal(by, joined(header, cipherHeader(by.cipher, ++by.sent, 0), SNAP, payload, new Uint8Array(OVERHEAD[by.cipher].trailer))) : joined(header, SNAP, payload))
  }

  private keys(packet: Uint8Array) {
    if (packet.length < KEY.DATA || packet[1] !== 3 || !this.psk || (this.stage !== "keys" && !this.joined)) return
    const view = new DataView(packet.buffer, packet.byteOffset, packet.length)
    const info = view.getUint16(KEY.INFO)
    if (!(info & INFO.ACK)) return
    if (!(info & INFO.MIC)) {
      const theirs = packet.slice(KEY.NONCE, KEY.NONCE + 32)
      this.nonce = crypto.getRandomValues(new Uint8Array(32))
      const [low, high] = [this.spot!.bssid, this.mac].sort()
      const first = this.nonce.findIndex((v, i) => v !== theirs[i])
      const [a, b] = this.nonce[first] < theirs[first] ? [this.nonce, theirs] : [theirs, this.nonce]
      this.ptk = sha1Prf(this.psk.key, "Pairwise key expansion", joined(bytesOf(low), bytesOf(high), a, b), 64)
      return this.answer(packet, INFO.SHA1 | INFO.PAIRWISE | INFO.MIC, Uint8Array.from(this.rsn), this.nonce)
    }
    if (!this.ptk) return
    const unsigned = packet.slice(0, 4 + view.getUint16(2))
    unsigned.fill(0, KEY.MIC, KEY.MIC + 16)
    const mic = hmacSha1(this.ptk.subarray(0, 16), unsigned)
    for (let i = 0; i < 16; i++) if (mic[i] !== packet[KEY.MIC + i]) return
    const plain = info & INFO.SEALED ? aesUnwrap(this.ptk.subarray(16, 32), packet.slice(KEY.DATA, KEY.DATA + view.getUint16(KEY.DATA_LENGTH))) : null
    const found = plain && element(plain, 0, 0xdd, [...OUI, GROUP_DATA])
    if (found) this.group = this.grouped(found.slice(6))
    this.answer(packet, (info & (INFO.PAIRWISE | 7)) | INFO.MIC | (info & INFO.SECURE), new Uint8Array(0), ZERO)
    if (!(info & INFO.PAIRWISE)) return
    this.pair = session("ccmp", this.ptk.slice(32, 48))
    const before = this.joined
    this.stage = "joined"
    if (!before) this.onJoined(this.spot!.ssid)
  }
  private grouped(key: Uint8Array): Session {
    if (this.spot!.group !== TKIP) return session("ccmp", key.slice(0, 16))
    return session("tkip", joined(key.subarray(0, 16), key.subarray(24, 32), key.subarray(16, 24)))
  }
  private answer(asked: Uint8Array, info: number, data: Uint8Array, nonce: Uint8Array) {
    const p = new Uint8Array(KEY.DATA + data.length)
    const view = new DataView(p.buffer)
    p.set([1, 3])
    view.setUint16(2, p.length - 4)
    p[4] = asked[4]
    view.setUint16(KEY.INFO, info)
    p.set(asked.subarray(KEY.REPLAY, KEY.REPLAY + 8), KEY.REPLAY)
    p.set(nonce, KEY.NONCE)
    view.setUint16(KEY.DATA_LENGTH, data.length)
    p.set(data, KEY.DATA)
    p.set(hmacSha1(this.ptk!.subarray(0, 16), p).subarray(0, 16), KEY.MIC)
    this.carry(this.spot!.bssid, joined(EAPOL, p))
  }
}
