import { cmac } from "@noble/ciphers/aes.js"
import { bytesOf, EAPOL, element, INFO, KEY, session, type Session } from "./access-point"
import { hmacMd5, rc4 } from "./ciphers"
import { aesUnwrap, hmacSha1, joined, sha1Prf } from "./crypto"
import { sha256Kdf } from "./sae"

const RSN_OUI = [0x00, 0x0f, 0xac]
const GROUP_DATA = 1
const TKIP = 2
const VERSION_MASK = 7
const NOTHING = new Uint8Array(0)
const ZERO = new Uint8Array(32)

/** A TKIP key as the station uses it: its Michael keys the other way round than the access point's. */
const turned = (key: Uint8Array) => session("tkip", joined(key.subarray(0, 16), key.subarray(24, 32), key.subarray(16, 24)))

/** How the keys of a network are made: from a pass phrase with WPA or WPA2, or agreed upon by SAE. */
export type KeyScheme = "wpa" | "wpa2" | "sae"
export type Sides = { station: string; bssid: string }

/** A station's side of the four-way and the group key handshake (IEEE 802.11-2020, 12.7.6 and 12.7.7). */
export class Supplicant {
  private readonly scheme: KeyScheme
  private readonly pmk: Uint8Array
  private readonly sides: Sides
  private readonly element: Uint8Array
  private readonly group: number
  private nonce: Uint8Array = ZERO
  private ptk: Uint8Array | null = null
  pair: Session | null = null
  everyone: Session | null = null
  /** The first message has been answered. */
  begun = false
  send: (eapol: Uint8Array) => void = () => {}
  onKeyed: () => void = () => {}

  /** `element`: what the station put into its association request, `group`: the suite of the group key. */
  constructor(scheme: KeyScheme, pmk: Uint8Array, sides: Sides, element: Uint8Array, group: number) {
    this.scheme = scheme
    this.pmk = pmk
    this.sides = sides
    this.element = element
    this.group = group
  }
  get keyed() {
    return this.pair !== null && this.everyone !== null
  }

  take(packet: Uint8Array) {
    if (packet.length < KEY.DATA || packet[1] !== 3) return
    const view = new DataView(packet.buffer, packet.byteOffset, packet.length)
    const info = view.getUint16(KEY.INFO)
    if (!(info & INFO.ACK)) return
    if (!(info & INFO.MIC)) return this.first(packet)
    if (!this.ptk) return
    const unsigned = packet.slice(0, 4 + view.getUint16(2))
    unsigned.fill(0, KEY.MIC, KEY.MIC + 16)
    if (this.mic(unsigned).some((v, i) => v !== packet[KEY.MIC + i])) return
    const data = packet.slice(KEY.DATA, KEY.DATA + view.getUint16(KEY.DATA_LENGTH))
    const before = this.keyed
    if (info & INFO.PAIRWISE) {
      const plain = info & INFO.SEALED ? aesUnwrap(this.ptk.subarray(16, 32), data) : null
      const found = plain && element(plain, 0, 0xdd, [...RSN_OUI, GROUP_DATA])
      this.answer(packet, (info & (INFO.PAIRWISE | VERSION_MASK)) | INFO.MIC | (info & INFO.SECURE), NOTHING, ZERO)
      if (found) this.everyone = this.grouped(found.slice(6))
      this.pair = this.scheme === "wpa" ? turned(this.ptk.subarray(32, 64)) : session("ccmp", this.ptk.slice(32, 48))
    } else {
      this.everyone = this.grouped(this.scheme === "wpa" ? rc4(joined(packet.subarray(KEY.IV, KEY.IV + 16), this.ptk.subarray(16, 32)), data, 256) : (element(aesUnwrap(this.ptk.subarray(16, 32), data) ?? NOTHING, 0, 0xdd, [...RSN_OUI, GROUP_DATA])?.slice(6) ?? NOTHING))
      this.answer(packet, (info & VERSION_MASK) | INFO.MIC | INFO.SECURE, NOTHING, ZERO)
    }
    if (!before && this.keyed) this.onKeyed()
  }
  private first(packet: Uint8Array) {
    const theirs = packet.slice(KEY.NONCE, KEY.NONCE + 32)
    this.nonce = crypto.getRandomValues(new Uint8Array(32))
    const [low, high] = [this.sides.bssid, this.sides.station].sort()
    const at = this.nonce.findIndex((v, i) => v !== theirs[i])
    const [a, b] = this.nonce[at] < theirs[at] ? [this.nonce, theirs] : [theirs, this.nonce]
    const context = joined(bytesOf(low), bytesOf(high), a, b)
    this.ptk = this.scheme === "sae" ? sha256Kdf(this.pmk, "Pairwise key expansion", context, 48) : sha1Prf(this.pmk, "Pairwise key expansion", context, 64)
    this.begun = true
    this.answer(packet, { wpa: INFO.MD5, wpa2: INFO.SHA1, sae: 0 }[this.scheme] | INFO.PAIRWISE | INFO.MIC, this.element, this.nonce)
  }
  private grouped(key: Uint8Array): Session {
    return this.group === TKIP ? turned(key) : session("ccmp", key.slice(0, 16))
  }
  private mic(packet: Uint8Array) {
    const key = this.ptk!.subarray(0, 16)
    return this.scheme === "sae" ? cmac(packet, key) : this.scheme === "wpa2" ? hmacSha1(key, packet).subarray(0, 16) : hmacMd5(key, packet)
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
    p.set(this.mic(p), KEY.MIC)
    this.send(joined(EAPOL, p))
  }
}
