import { p256 } from "@noble/curves/nist.js"
import { aesEncrypt, aesKeySchedule, joined } from "@/net/crypto"
import type { Address } from "./pairing"

const SIZE = 32
const BLOCK = 16
const flipped = (v: Uint8Array) => v.slice().reverse()
const number = (v: Uint8Array) => v.reduce((n, x) => (n << 8n) | BigInt(x), 0n)

/** AES-CMAC (RFC 4493), its numbers highest byte first. */
export function cmac(key: Uint8Array, data: Uint8Array): Uint8Array {
  const keys = aesKeySchedule(key)
  const doubled = (v: Uint8Array) => v.map((x, n) => ((x << 1) | ((v[n + 1] ?? 0) >> 7)) ^ (n === BLOCK - 1 && v[0] & 128 ? 0x87 : 0))
  const one = doubled(aesEncrypt(keys, new Uint8Array(BLOCK)))
  const count = Math.max(1, Math.ceil(data.length / BLOCK))
  const whole = data.length > 0 && data.length % BLOCK === 0
  const last = new Uint8Array(BLOCK)
  last.set(data.subarray((count - 1) * BLOCK))
  if (!whole) last[data.length % BLOCK] = 128
  const mask = whole ? one : doubled(one)
  let x: Uint8Array = new Uint8Array(BLOCK)
  for (let n = 0; n < count - 1; n++) x = aesEncrypt(keys, x.map((v, k) => v ^ data[n * BLOCK + k]))
  return aesEncrypt(keys, x.map((v, k) => v ^ last[k] ^ mask[k]))
}
/** The functions of LE Secure Connections (Bluetooth Core 5.4, Vol 3, Part H, 2.2.6 to 2.2.9), which take and give numbers lowest byte first. */
const over = (key: Uint8Array, ...parts: Uint8Array[]) => flipped(cmac(flipped(key), joined(...parts.map(flipped))))
export const f4 = (u: Uint8Array, v: Uint8Array, x: Uint8Array, z: number) => over(x, u, v, Uint8Array.of(z))
const SALT = Uint8Array.from("6c888391aaf5a53860370bdb5a6083be".match(/../g)!, (v) => parseInt(v, 16))
const NAME = Uint8Array.from("btle", (c) => c.charCodeAt(0))
const place = (a: Address) => joined(a.bytes, [a.random ? 1 : 0])
export function f5(shared: Uint8Array, first: Uint8Array, second: Uint8Array, a: Address, b: Address) {
  const t = cmac(SALT, flipped(shared))
  const part = (n: number) => flipped(cmac(t, joined([n], NAME, flipped(first), flipped(second), flipped(place(a)), flipped(place(b)), [1, 0])))
  return { mac: part(0), ltk: part(1) }
}
export const f6 = (mac: Uint8Array, first: Uint8Array, second: Uint8Array, r: Uint8Array, io: Uint8Array, a: Address, b: Address) => over(mac, first, second, r, io, place(a), place(b))
export function g2(u: Uint8Array, v: Uint8Array, x: Uint8Array, y: Uint8Array): number {
  const out = over(x, u, v, y)
  return ((out[0] | (out[1] << 8) | (out[2] << 16) | (out[3] << 24)) >>> 0) % 1e6
}

/** One side's key pair on P-256; the halves of a public key go over the air lowest byte first (Vol 3, Part H, 3.5.6). */
export class Exchange {
  private readonly secret: Uint8Array
  readonly open: Uint8Array

  constructor(secret: Uint8Array) {
    this.secret = secret
    const point = p256.getPublicKey(secret, false)
    this.open = joined(flipped(point.subarray(1, 1 + SIZE)), flipped(point.subarray(1 + SIZE)))
  }
  /** The secret both sides share, or nothing when the other key is not on the curve or is this one sent back. */
  shared(theirs: Uint8Array): Uint8Array | null {
    if (theirs.length !== 2 * SIZE || theirs.subarray(0, SIZE).every((v, n) => v === this.open[n])) return null
    try {
      const point = p256.Point.fromAffine({ x: number(flipped(theirs.subarray(0, SIZE))), y: number(flipped(theirs.subarray(SIZE))) })
      point.assertValidity()
      return flipped(p256.getSharedSecret(this.secret, point.toBytes(false), false).slice(1, 1 + SIZE))
    } catch {
      return null
    }
  }
}
export const halfOf = (key: Uint8Array) => key.subarray(0, SIZE)
