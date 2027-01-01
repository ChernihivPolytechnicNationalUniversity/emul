import { bytesOf, macOf } from "@/net/access-point"
import { joined } from "@/net/crypto"
import { FullMac, type Asked, type Bss, type Failure } from "@/net/full-mac"
import type { Security } from "@/net/security"
import { type Control, type Reply, word, words, type WlanCommands } from "./control"
import { CHANNEL, type Sdpcm } from "./sdpcm"

/** Command and event numbers, statuses and reasons of the WLAN firmware (cyw43-driver, cyw43_ll.h and cyw43_ll.c). */
const WLC = { GET_BSSID: 23, GET_SSID: 25, SET_SSID: 26, GET_CHANNEL: 29, SET_CHANNEL: 30, DISASSOC: 52, GET_RSSI: 127, SET_WSEC: 134, GET_ASSOCLIST: 159, SET_WPA_AUTH: 165, SET_WSEC_PMK: 268 } as const
const EVENT = { SET_SSID: 0, AUTH: 3, DEAUTH_IND: 6, ASSOC: 7, ASSOC_IND: 8, DISASSOC: 11, DISASSOC_IND: 12, LINK: 16, PRUNE: 23, PSK_SUP: 46, ESCAN_RESULT: 69 } as const
const STATUS = { SUCCESS: 0, FAIL: 1, NO_NETWORKS: 3, ABORT: 4, NO_ACK: 5, PARTIAL: 8 } as const
const SUPPLICANT = { KEYED: 6, WAIT_M1: 4, WAIT_M3: 8 } as const
const REASON = { RSN_MISMATCH: 8, SUP_DEAUTH: 14, SUP_TIMEOUT: 15, BEACONS_LOST: 1 } as const
const WPA_AUTH = { WPA_PSK: 4, WPA2_PSK: 0x80, SAE: 0x40000 } as const
const WSEC = { WEP: 1, TKIP: 2, AES: 4 } as const
const NOT_ASSOCIATED = -17
const BAD_ARGUMENT = -2
const LINK_UP = 1
const MOST_GUESTS = 10
const PASSPHRASE = 1
const SCAN = { SSID_LENGTH: 8, SSID: 12, TYPE: 51, CHANNELS: 68, LIST: 72, ABORT: 2 } as const
const JOIN = { BSSID: 56, CHANNELS: 64, LIST: 68 } as const
const BSS_INFO = 128
const BSS_INFO_VERSION = 109
const BANDWIDTH_20 = 0x1000
const OK: Reply = { status: 0, data: new Uint8Array(0) }
const big = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
const half = (v: number) => [v >> 8, v & 255]
const named = (length: number, ssid: Uint8Array) => ssid.slice(0, Math.min(length, 32))

/** The Wi-Fi of the CYW43439 as its driver sees it: commands in, events and Ethernet frames out, a radio with its own MAC behind. */
export class Wlan implements WlanCommands {
  readonly radio: FullMac
  private readonly control: Control
  private readonly frames: Sdpcm
  private readonly keys = ["", ""]
  private rawKey: Uint8Array | undefined
  private phrased = false
  private wsec = 0
  private auth = 0
  private spot = { ssid: new Uint8Array(0), channel: 1, wsec: 0, auth: 0, up: false }
  private syncId = 0

  constructor(now: () => number, control: Control, frames: Sdpcm) {
    this.control = control
    this.frames = frames
    this.radio = new FullMac(now, macOf(control.mac, 0), {
      onBss: (bss) => this.found(bss),
      onScanned: (aborted) => this.event(EVENT.ESCAN_RESULT, aborted ? STATUS.ABORT : STATUS.SUCCESS, 0, 0, null, joined(words(12), words(BSS_INFO_VERSION), [this.syncId & 255, this.syncId >> 8, 0, 0])),
      onAuthenticated: (bss) => this.event(EVENT.AUTH, STATUS.SUCCESS, 0, 0, bss.bssid),
      onAssociated: (bss) => {
        this.event(EVENT.ASSOC, STATUS.SUCCESS, 0, 0, bss.bssid)
        this.event(EVENT.LINK, STATUS.SUCCESS, 0, LINK_UP, bss.bssid)
        this.event(EVENT.SET_SSID, STATUS.SUCCESS, 0, 0, bss.bssid, bss.ssid)
      },
      onKeyed: () => this.event(EVENT.PSK_SUP, SUPPLICANT.KEYED, 0, 0, this.radio.joined?.bssid ?? null),
      onFailed: (failure) => this.failed(failure),
      onEthernet: (hotspot, frame) => frames.send(CHANNEL.DATA, joined([0x20, 0, hotspot ? 1 : 0, 0], frame)),
      onGuest: (mac, came) => this.event(came ? EVENT.ASSOC_IND : EVENT.DISASSOC_IND, STATUS.SUCCESS, 0, 0, mac, new Uint8Array(0), 1),
    })
    frames.onPacket = (data) => this.sent(data)
    frames.room = () => this.radio.room
    control.onUp = () => {
      this.addressed()
      this.radio.turn(control.up)
    }
  }
  reset() {
    this.keys.fill("")
    this.rawKey = undefined
    this.wsec = this.auth = 0
    this.spot = { ssid: new Uint8Array(0), channel: 1, wsec: 0, auth: 0, up: false }
    this.radio.reset()
  }
  /** The access point goes by the station's address with the bit of a local one turned (IEEE 802-2014, 8.2.2). */
  private addressed() {
    const own = this.control.address
    this.radio.mac = macOf(own, 0)
    this.radio.hotspotMac = macOf(Uint8Array.of(own[0] ^ 2, ...own.subarray(1)), 0)
  }

  private sent(data: Uint8Array) {
    if (data.length < 4) return
    this.radio.send((data[2] & 15) === 1, data.slice(4 + 4 * data[3]))
    this.frames.refill()
  }
  private listens(number: number) {
    const mask = this.control.valueOf("bsscfg:event_msgs")?.subarray(4) ?? this.control.valueOf("event_msgs")
    return !mask || ((mask[number >> 3] ?? 0) & (1 << (number & 7))) !== 0
  }
  /** An event as an Ethernet frame of type 0x886c (cyw43_ll.c, sdpcm_process_rx_packet and cyw43_ll_parse_async_event). */
  private event(number: number, status: number, reason: number, flags: number, from: string | null, data: Uint8Array = new Uint8Array(0), itf = 0) {
    if (!this.listens(number)) return
    const own = this.control.address
    const address = from ? bytesOf(from) : [0, 0, 0, 0, 0, 0]
    const name = new Uint8Array(16)
    name.set(new TextEncoder().encode(itf ? "wl0.1" : "wl0"))
    const message = [...half(2), ...half(flags), ...big(number), ...big(status), ...big(reason), ...big(0), ...big(data.length), ...address, ...name, itf, itf]
    const head = [...own, own[0] ^ 2, ...own.subarray(1), 0x88, 0x6c, ...half(0x8001), ...half(message.length + 10 + data.length), 0, 0x00, 0x10, 0x18, ...half(1)]
    this.frames.send(CHANNEL.EVENT, joined([0x20, 0, itf, 0], head, message, data))
  }
  private found(bss: Bss) {
    const info = new Uint8Array(BSS_INFO + bss.elements.length)
    const v = new DataView(info.buffer)
    v.setUint32(0, BSS_INFO_VERSION, true)
    v.setUint32(4, info.length, true)
    info.set(bytesOf(bss.bssid), 8)
    v.setUint16(14, bss.interval, true)
    v.setUint16(16, bss.capability, true)
    info[18] = bss.ssid.length
    info.set(bss.ssid, 19)
    v.setUint32(52, bss.rates.length, true)
    info.set(bss.rates.slice(0, 16), 56)
    v.setUint16(72, BANDWIDTH_20 | bss.channel, true)
    info[76] = bss.dtim
    v.setInt16(78, bss.rssi, true)
    info[88] = bss.channel
    v.setUint16(116, BSS_INFO, true)
    v.setUint32(120, bss.elements.length, true)
    info.set(bss.elements, BSS_INFO)
    this.event(EVENT.ESCAN_RESULT, STATUS.PARTIAL, 0, 0, bss.bssid, joined(words(12 + info.length), words(BSS_INFO_VERSION), [this.syncId & 255, this.syncId >> 8, 1, 0], info))
  }
  private failed({ step, code, by }: Failure) {
    const status = by === "silence" ? STATUS.NO_ACK : STATUS.FAIL
    if (step === "search") return this.event(EVENT.SET_SSID, STATUS.NO_NETWORKS, 0, 0, null)
    if (step === "security") {
      if (this.auth !== WPA_AUTH.WPA_PSK) this.event(EVENT.PRUNE, STATUS.SUCCESS, REASON.RSN_MISMATCH, 0, null)
      return this.event(EVENT.SET_SSID, STATUS.NO_NETWORKS, 0, 0, null)
    }
    if (step === "auth") {
      this.event(EVENT.AUTH, status, code, 0, null)
      return this.event(EVENT.SET_SSID, STATUS.FAIL, code, 0, null)
    }
    if (step === "assoc") {
      this.event(EVENT.ASSOC, status, code, 0, null)
      return this.event(EVENT.SET_SSID, STATUS.FAIL, code, 0, null)
    }
    if (step === "keys") {
      this.event(EVENT.LINK, STATUS.SUCCESS, code, 0, null)
      return this.event(EVENT.PSK_SUP, by === "silence" && !code ? SUPPLICANT.WAIT_M1 : SUPPLICANT.WAIT_M3, by === "silence" ? REASON.SUP_TIMEOUT : REASON.SUP_DEAUTH, 0, null)
    }
    if (by === "them") this.event(EVENT.DEAUTH_IND, STATUS.SUCCESS, code, 0, null)
    this.event(EVENT.LINK, STATUS.SUCCESS, by === "silence" ? REASON.BEACONS_LOST : code, 0, null)
  }

  set(number: number, data: Uint8Array, itf: number) {
    if (number === WLC.SET_WSEC && !itf) this.wsec = word(data, 0)
    else if (number === WLC.SET_WPA_AUTH && !itf) this.auth = word(data, 0)
    else if (number === WLC.SET_CHANNEL) this.spot.channel = word(data, 0) & 255
  }
  command(kind: "get" | "set", number: number, name: string, data: Uint8Array, itf: number): Reply | null {
    const { radio } = this
    switch (number) {
      case WLC.SET_SSID:
        return this.join(named(word(data, 0), data.subarray(4)))
      case WLC.DISASSOC:
        if (!itf && radio.joined) {
          radio.leave()
          this.event(EVENT.DISASSOC, STATUS.SUCCESS, 0, 0, null)
        } else if (!itf) radio.leave()
        return OK
      case WLC.SET_WSEC_PMK: {
        const length = data[0] | (data[1] << 8)
        const key = data.slice(4, 4 + length)
        const typed = ((data[2] | (data[3] << 8)) & PASSPHRASE) !== 0
        this.keys[itf & 1] = typed ? new TextDecoder().decode(key) : ""
        if (!itf) {
          this.rawKey = typed ? undefined : key
          this.phrased = true
        }
        return OK
      }
      case WLC.GET_BSSID:
        return radio.joined ? { status: 0, data: Uint8Array.from(bytesOf(radio.joined.bssid)) } : { status: NOT_ASSOCIATED, data: OK.data }
      case WLC.GET_SSID: {
        const ssid = radio.joined?.ssid ?? new Uint8Array(0)
        return { status: 0, data: joined(words(ssid.length), ssid, new Uint8Array(32 - ssid.length)) }
      }
      case WLC.GET_CHANNEL:
        return { status: 0, data: joined(words(radio.channel), words(radio.channel), words(0)) }
      case WLC.GET_RSSI:
        return { status: 0, data: words(radio.rssi >>> 0) }
      case WLC.GET_ASSOCLIST: {
        const guests = radio.guests.slice(0, word(data, 0))
        return { status: 0, data: joined(words(guests.length), ...guests.map(bytesOf)) }
      }
    }
    return this.variable(kind, name, data, itf)
  }
  private variable(kind: "get" | "set", name: string, data: Uint8Array, itf: number): Reply | null {
    const { spot } = this
    if (kind === "get") {
      if (name === "bss") return spot.up ? { status: 0, data: words(1) } : { status: NOT_ASSOCIATED, data: words(0) }
      return name === "maxassoc" ? { status: 0, data: words(MOST_GUESTS) } : null
    }
    switch (name) {
      case "escan":
        return this.scan(data)
      case "join":
        return this.join(named(word(data, 0), data.subarray(4)), macOf(data, JOIN.BSSID), word(data, JOIN.CHANNELS) ? [data[JOIN.LIST]] : undefined)
      case "sae_password":
        this.keys[itf & 1] = new TextDecoder().decode(data.subarray(2, 2 + (data[0] | (data[1] << 8))))
        return OK
      case "bsscfg:ssid":
        spot.ssid = named(word(data, 4), data.subarray(8))
        return OK
      case "bsscfg:wsec":
        spot.wsec = word(data, 4)
        return OK
      case "bsscfg:wpa_auth":
        spot.auth = word(data, 4)
        return OK
      case "bss":
        this.host(word(data, 4) !== 0)
        return OK
    }
    return null
  }
  private scan(data: Uint8Array): Reply {
    if (data.length < SCAN.LIST) return { status: BAD_ARGUMENT, data: OK.data }
    const action = data[4] | (data[5] << 8)
    this.syncId = data[6] | (data[7] << 8)
    if (action === SCAN.ABORT) this.radio.stopScan()
    else {
      const count = data[SCAN.CHANNELS] | (data[SCAN.CHANNELS + 1] << 8)
      this.radio.scan({ ssid: named(word(data, SCAN.SSID_LENGTH), data.subarray(SCAN.SSID)), passive: data[SCAN.TYPE] === 1, channels: Array.from({ length: count }, (_, n) => data[SCAN.LIST + 2 * n]).filter((c) => c > 0 && c < 15) })
    }
    return OK
  }
  private get allowed(): Asked[] {
    if (this.auth & WPA_AUTH.SAE) return this.phrased ? ["wpa3", "wpa2"] : ["wpa3"]
    if (this.auth & WPA_AUTH.WPA2_PSK) return this.auth & WPA_AUTH.WPA_PSK ? ["wpa2", "wpa"] : ["wpa2"]
    if (this.auth & WPA_AUTH.WPA_PSK) return ["wpa"]
    return this.wsec & WSEC.WEP ? ["wep"] : ["open"]
  }
  private join(ssid: Uint8Array, bssid?: string, channels?: number[]): Reply {
    this.radio.join({ ssid, bssid: bssid === "ff:ff:ff:ff:ff:ff" ? undefined : bssid, channels, allowed: this.allowed, password: this.keys[0], key: this.rawKey })
    this.phrased = false
    return OK
  }
  private get security(): Security | undefined {
    const { auth, wsec } = this.spot
    if (auth & WPA_AUTH.SAE) return auth & WPA_AUTH.WPA2_PSK ? "wpa2-wpa3" : "wpa3"
    if (auth & WPA_AUTH.WPA2_PSK) return wsec & WSEC.TKIP ? "wpa-wpa2" : "wpa2"
    return auth & WPA_AUTH.WPA_PSK ? "wpa" : undefined
  }
  private host(up: boolean) {
    const { spot } = this
    if (up === spot.up) return
    spot.up = up
    this.addressed()
    this.radio.setHotspot(up ? { ssid: new TextDecoder().decode(spot.ssid), channel: spot.channel, security: this.security, password: this.keys[1] || undefined } : null)
    this.event(EVENT.LINK, STATUS.SUCCESS, 0, up ? LINK_UP : 0, this.radio.hotspotMac, new Uint8Array(0), 1)
  }
}
