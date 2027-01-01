import { p256 } from "@noble/curves/nist.js"
import { hmac } from "@noble/hashes/hmac.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { joined } from "./crypto"

const P256 = 19
const SIZE = 32
const { Fp, Fn } = p256.Point
const { a, b } = p256.Point.CURVE()
type Point = InstanceType<typeof p256.Point>

const text = (s: string) => new TextEncoder().encode(s)
const numberOf = (bytes: Uint8Array) => bytes.reduce((v, x) => (v << 8n) | BigInt(x), 0n)
const bytesOf = (v: bigint) => Uint8Array.from({ length: SIZE }, (_, n) => Number((v >> BigInt(8 * (SIZE - 1 - n))) & 255n))
const elementOf = (p: Point) => p.toBytes(false).subarray(1)
const same = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((v, i) => v === y[i])

/** KDF-Hash-Length with SHA-256 (IEEE 802.11-2020, 12.7.1.7.2). */
export function sha256Kdf(key: Uint8Array, label: string, context: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length)
  const bits = length * 8
  for (let n = 1, at = 0; at < length; n++, at += SIZE) out.set(hmac(sha256, key, joined([n & 255, n >> 8], text(label), context, [bits & 255, bits >> 8])).subarray(0, length - at), at)
  return out
}

/** The password element by hunting and pecking on P-256 (IEEE 802.11-2020, 12.4.4.2.2). */
export function passwordElement(password: string, one: Uint8Array, other: Uint8Array): Point {
  const first = one.findIndex((v, i) => v !== other[i])
  const addresses = one[first] > other[first] ? joined(one, other) : joined(other, one)
  for (let counter = 1; ; counter++) {
    const seed = hmac(sha256, addresses, joined(text(password), [counter]))
    const x = numberOf(sha256Kdf(seed, "SAE Hunting and Pecking", bytesOf(Fp.ORDER), SIZE))
    if (x >= Fp.ORDER) continue
    const square = Fp.create(x * x * x + a * x + b)
    if (Fp.pow(square, (Fp.ORDER - 1n) / 2n) !== 1n) continue
    const y = Fp.sqrt(square)
    return p256.Point.fromAffine({ x, y: Number(y & 1n) === (seed[SIZE - 1] & 1) ? y : Fp.ORDER - y })
  }
}

export type SaeKeys = { pmk: Uint8Array; id: Uint8Array }
export type SaeAnswer = { status: number; body: Uint8Array }
const DONE = 0
const REFUSED = 1
const CHALLENGE_FAILED = 15
const GROUP_UNSUPPORTED = 77
const GROUP = Uint8Array.of(P256, 0)
const none = new Uint8Array(0)

/** One side of a Simultaneous Authentication of Equals (IEEE 802.11-2020, 12.4): the access point answers, a station begins. */
export class Sae {
  private readonly element: Point
  private own: Uint8Array = none
  private theirs: Uint8Array = none
  private kck: Uint8Array = none
  private agreed: SaeKeys | null = null
  private sent = 0
  private secret: { value: bigint; sum: bigint } | null = null

  constructor(password: string, ownAddress: Uint8Array, peerAddress: Uint8Array) {
    this.element = passwordElement(password, ownAddress, peerAddress)
  }

  /** The commit of the side that begins. */
  begin(): Uint8Array {
    const value = numberOf(p256.utils.randomSecretKey())
    const mask = numberOf(p256.utils.randomSecretKey())
    const sum = Fn.create(value + mask)
    this.secret = { value, sum }
    this.own = joined(bytesOf(sum), elementOf(this.element.multiply(mask).negate()))
    return joined(GROUP, this.own)
  }
  /** The confirm of the side that begins, once the other's commit is in. */
  prove(): Uint8Array {
    this.sent++
    const count = Uint8Array.of(this.sent & 255, this.sent >> 8)
    return joined(count, this.proof(count, this.own, this.theirs))
  }
  commit(body: Uint8Array): SaeAnswer {
    if (body[0] !== P256 || body[1] !== 0) return { status: GROUP_UNSUPPORTED, body: body.slice(0, 2) }
    const theirs = body.slice(2, 2 + 3 * SIZE)
    if (theirs.length < 3 * SIZE) return { status: REFUSED, body: none }
    const scalar = numberOf(theirs.subarray(0, SIZE))
    const element = pointOf(theirs.subarray(SIZE))
    if (!element || scalar <= 1n || scalar >= Fn.ORDER) return { status: REFUSED, body: none }
    if (!this.secret) this.begin()
    const { value: secret, sum } = this.secret!
    this.theirs = theirs
    const shared = this.element.multiply(scalar).add(element)
    if (shared.is0()) return { status: REFUSED, body: none }
    const seed = hmac(sha256, new Uint8Array(SIZE), bytesOf(shared.multiply(secret).toAffine().x))
    const context = bytesOf(Fn.create(sum + scalar))
    const keys = sha256Kdf(seed, "SAE KCK and PMK", context, 2 * SIZE)
    this.kck = keys.slice(0, SIZE)
    this.agreed = { pmk: keys.slice(SIZE), id: context.slice(0, 16) }
    return { status: DONE, body: joined(GROUP, this.own) }
  }
  confirm(body: Uint8Array): SaeAnswer & { keys?: SaeKeys } {
    if (!this.agreed || body.length < 2 + SIZE) return { status: REFUSED, body: none }
    if (!same(body.subarray(2, 2 + SIZE), this.proof(body.subarray(0, 2), this.theirs, this.own))) return { status: CHALLENGE_FAILED, body: none }
    return { status: DONE, body: this.prove(), keys: this.agreed }
  }
  private proof(count: Uint8Array, from: Uint8Array, to: Uint8Array) {
    return hmac(sha256, this.kck, joined(count, from, to))
  }
}
function pointOf(bytes: Uint8Array): Point | null {
  try {
    return p256.Point.fromBytes(joined([4], bytes))
  } catch {
    return null
  }
}
