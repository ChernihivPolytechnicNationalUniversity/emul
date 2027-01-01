import { aesEncrypt } from "@/net/crypto"

export const CONTINUES = 1
export const STARTS = 2
export const CONTROL = 3
/** A packet of a connection: the header and what it carries, with the check value when it is encrypted (Bluetooth Core 5.4, Vol 6, Part B, 2.4). */
export type Packet = { llid: number; nesn: number; sn: number; md: boolean; data: Uint8Array }
export const ADVERT = { IND: 0, DIRECT: 1, NONCONN: 2, SCAN_REQ: 3, SCAN_RSP: 4, CONNECT_IND: 5, SCAN_IND: 6 } as const
export const CONNECT_LENGTH = 34
export const ADVERT_ACCESS = 0x8e89bed6
export const TURNAROUND_US = 150
export const UNIT_US = 1250
export const MIC = 4

/** Preamble, access address, header, payload and CRC at 1 or 2 Mbit/s (Core 5.4, Vol 6, Part B, 2.1). */
export const packetUs = (bytes: number, fast = false) => (fast ? 4 * (bytes + 11) : 8 * (bytes + 10))

/** The carriers of the advertising channels 37 to 39, and of a data channel (Vol 6, Part B, 1.4.1). */
export const ADVERT_MHZ = [2402, 2426, 2480] as const
export const dataMhz = (channel: number) => (channel < 11 ? 2404 : 2406) + 2 * channel

export const allowed = (map: Uint8Array) => Array.from({ length: 37 }, (_, n) => n).filter((n) => (map[n >> 3] >> (n & 7)) & 1)
const swapped = (v: number) => {
  let out = 0
  for (let n = 0; n < 8; n++) if (v & (1 << n)) out |= 128 >> n
  return out
}
/** Channel selection algorithm #1 (Core 5.4, Vol 6, Part B, 4.5.8.2): the channel, and the unmapped one the next event starts from. */
export function hopOne(last: number, hop: number, used: number[]) {
  const unmapped = (last + hop) % 37
  return { unmapped, channel: used.includes(unmapped) || !used.length ? unmapped : used[unmapped % used.length] }
}
/** Channel selection algorithm #2 (Core 5.4, Vol 6, Part B, 4.5.8.3). */
export function hopTwo(access: number, counter: number, used: number[]) {
  const id = (access >>> 16) ^ (access & 0xffff)
  let u = (counter & 0xffff) ^ id
  for (let round = 0; round < 3; round++) u = (17 * ((swapped(u >> 8) << 8) | swapped(u & 255)) + id) & 0xffff
  const e = u ^ id
  const unmapped = e % 37
  return used.includes(unmapped) || !used.length ? unmapped : used[(used.length * e) >>> 16]
}

/** AES-CCM of the link layer (Core 5.4, Vol 6, Part E): `first` is the first byte of the header. */
export function crypt(keys: Uint8Array, iv: Uint8Array, count: number, fromCentral: boolean, first: number, data: Uint8Array, opening: boolean): Uint8Array | null {
  const length = opening ? data.length - MIC : data.length
  if (length <= 0) return null
  const nonce = [count & 255, (count >>> 8) & 255, (count >>> 16) & 255, (count >>> 24) & 255, (Math.floor(count / 2 ** 32) & 127) | (fromCentral ? 128 : 0), ...iv]
  const pad = (n: number) => aesEncrypt(keys, Uint8Array.of(1, ...nonce, n >> 8, n & 255))
  const plain = new Uint8Array(length)
  const out = new Uint8Array(length + MIC)
  for (let at = 0, n = 1; at < length; at += 16, n++) {
    const key = pad(n)
    for (let k = 0; k < 16 && at + k < length; k++) out[at + k] = data[at + k] ^ key[k]
  }
  plain.set(opening ? out.subarray(0, length) : data)
  let x = aesEncrypt(keys, Uint8Array.of(0x49, ...nonce, length >> 8, length & 255))
  x[1] ^= 1
  x[2] ^= first & 0xe3
  x = aesEncrypt(keys, x)
  for (let at = 0; at < length; at += 16) {
    for (let k = 0; k < 16 && at + k < length; k++) x[k] ^= plain[at + k]
    x = aesEncrypt(keys, x)
  }
  const key = pad(0)
  for (let k = 0; k < MIC; k++) out[length + k] = x[k] ^ key[k]
  if (!opening) return out
  return out.subarray(length).every((v, k) => v === data[length + k]) ? plain : null
}

/** The acknowledgement of a connection, one end of it (Core 5.4, Vol 6, Part B, 4.5.9). */
export class Acknowledger {
  sn = 0
  nesn = 0
  /** Whether the packet says the last one sent has arrived, and whether what it brings is new. */
  take(p: Packet, room = true) {
    const arrived = p.nesn !== this.sn
    const fresh = p.sn === this.nesn && room
    if (arrived) this.sn ^= 1
    if (fresh) this.nesn ^= 1
    return { arrived, fresh }
  }
}

/** A connection as one end's radio meets it in the air. */
export interface BleLink {
  /** What the other end sends on this channel between the two moments, in seconds of the board's clock. */
  hear(event: LinkEvent, from: number, to: number): { packet: Packet; at: number | null } | null
  say(event: LinkEvent, packet: Packet): void
}
export type LinkEvent = { counter: number; channel: number; fast?: boolean }
/** What a radio asks of the air around it. */
export interface BleEther {
  /** One advertising event, with the answer to a scan request; what came back is a connection request or nothing. */
  advertise(pdu: Uint8Array, answer: Uint8Array | null): Uint8Array | null
  listening(on: boolean): void
  request(pdu: Uint8Array): void
  /** The connection request went over the air whole at this moment. */
  joined(pdu: Uint8Array, at: number, asCentral: boolean): void
  link(access: number): BleLink | null
  /** How strong the other end of a connection arrives, in dBm. */
  level(access: number): number | null
  silence(): void
}
/** The power a radio sends with and the levels at which it loses one packet in ten, at 1 and at 2 Mbit/s. */
export type BlePower = { dbm: number; needs: number; needsFast: number }
/** A radio as the air sees it. */
export interface BleRadio {
  readonly power: BlePower
  ether: BleEther | null
  hearAdvert(pdu: Uint8Array, answer: Uint8Array | null, rssi: number): void
  readonly seconds: number
  /** A piece of work to do again and again while somebody is connected. */
  beat: { seconds: number; run: () => void } | null
}
