import { MD5_START, md5Block } from "@/net/ciphers"

const ROUNDS = 80
const WORD = (1n << 64n) - 1n
const primes: bigint[] = []
for (let n = 2n; primes.length < ROUNDS; n++) if (primes.every((p) => n % p)) primes.push(n)
function root(v: bigint, degree: bigint) {
  let [low, high] = [0n, 1n << 72n]
  while (low < high) {
    const middle = (low + high + 1n) >> 1n
    if (middle ** degree <= v) low = middle
    else high = middle - 1n
  }
  return low & WORD
}
/** The first 64 bits of the fractional parts of the primes' cube and square roots (FIPS 180-4 §4.2, §5.3). */
const K = primes.map((p) => root(p << 192n, 3n))
const ROOTS = primes.slice(0, 16).map((p) => root(p << 128n, 2n))
const K32 = Int32Array.from(K.slice(0, 64), (v) => Number(v >> 32n) | 0)
const high = (v: bigint) => Number(v >> 32n) | 0
const low = (v: bigint) => Number(v & 0xffffffffn) | 0
const turn = (v: number, n: number) => (v >>> n) | (v << (32 - n))
const turn64 = (v: bigint, n: bigint) => ((v >> n) | (v << (64n - n))) & WORD

const schedule = new Int32Array(80)
function sha1(state: Int32Array, data: DataView, at: number) {
  const w = schedule
  for (let n = 0; n < 80; n++) w[n] = n < 16 ? data.getInt32(at + 4 * n) : turn(w[n - 3] ^ w[n - 8] ^ w[n - 14] ^ w[n - 16], 31)
  let [a, b, c, d, e] = state
  for (let n = 0; n < 80; n++) {
    const f = n < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : n < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : n < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6
    const t = (turn(a, 27) + f + e + w[n]) | 0
    ;[e, d, c, b, a] = [d, c, turn(b, 2), a, t]
  }
  ;[a, b, c, d, e].forEach((v, n) => (state[n] += v))
}
function sha256(state: Int32Array, data: DataView, at: number) {
  const w = schedule
  for (let n = 0; n < 64; n++) {
    const [x, y] = [w[n - 15], w[n - 2]]
    w[n] = n < 16 ? data.getInt32(at + 4 * n) : (w[n - 16] + (turn(x, 7) ^ turn(x, 18) ^ (x >>> 3)) + w[n - 7] + (turn(y, 17) ^ turn(y, 19) ^ (y >>> 10))) | 0
  }
  let [a, b, c, d, e, f, g, h] = state
  for (let n = 0; n < 64; n++) {
    const s = (h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K32[n] + w[n]) | 0
    const t = (s + (turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
    ;[h, g, f, e, d, c, b, a] = [g, f, e, (d + s) | 0, c, b, a, t]
  }
  ;[a, b, c, d, e, f, g, h].forEach((v, n) => (state[n] += v))
}
function sha512(state: Int32Array, data: DataView, at: number) {
  const w: bigint[] = []
  for (let n = 0; n < ROUNDS; n++) {
    const [x, y] = [w[n - 15], w[n - 2]]
    w.push(n < 16 ? data.getBigUint64(at + 8 * n) : (w[n - 16] + (turn64(x, 1n) ^ turn64(x, 8n) ^ (x >> 7n)) + w[n - 7] + (turn64(y, 19n) ^ turn64(y, 61n) ^ (y >> 6n))) & WORD)
  }
  const start = Array.from({ length: 8 }, (_, n) => (BigInt(state[2 * n] >>> 0) << 32n) | BigInt(state[2 * n + 1] >>> 0))
  let [a, b, c, d, e, f, g, h] = start
  for (let n = 0; n < ROUNDS; n++) {
    const s = h + (turn64(e, 14n) ^ turn64(e, 18n) ^ turn64(e, 41n)) + ((e & f) ^ (~e & WORD & g)) + K[n] + w[n]
    const t = (s + (turn64(a, 28n) ^ turn64(a, 34n) ^ turn64(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c))) & WORD
    ;[h, g, f, e, d, c, b, a] = [g, f, e, (d + s) & WORD, c, b, a, t]
  }
  ;[a, b, c, d, e, f, g, h].forEach((v, n) => {
    const sum = (start[n] + v) & WORD
    state[2 * n] = high(sum)
    state[2 * n + 1] = low(sum)
  })
}
const md5 = (state: Int32Array, data: DataView, at: number) => md5Block(state, new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at)

const pairs = (values: bigint[]) => values.flatMap((v) => [high(v), low(v)])
/** The start of SHA-512/t: SHA-512 itself, from a start of its own, over the name (FIPS 180-4 §5.3.6). */
function truncated(bits: number) {
  const state = Int32Array.from(pairs(ROOTS.slice(0, 8).map((v) => v ^ 0xa5a5a5a5a5a5a5a5n)))
  const block = new Uint8Array(128)
  const name = new TextEncoder().encode(`SHA-512/${bits}`)
  block.set(name)
  block[name.length] = 0x80
  block[127] = 8 * name.length
  sha512(state, new DataView(block.buffer), 0)
  return [...state]
}
const SHA512 = { block: 128, wide: true, little: false, compress: sha512, cycles: 82 }
const SHA256 = { block: 64, wide: false, little: false, compress: sha256, cycles: 66 }
export type Hash = { block: number; wide: boolean; little: boolean; compress: (state: Int32Array, data: DataView, at: number) => void; cycles: number; start: readonly number[] }
const SHA1: Hash = { block: 64, wide: false, little: false, compress: sha1, cycles: 82, start: [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476, 0xc3d2e1f0 | 0] }
/** The engine's hashes by SE_SHA_0_MODE (BL616 reference manual 0.98 §25.3.2). */
export const HASHES: readonly Hash[] = [
  { ...SHA256, start: ROOTS.slice(0, 8).map(high) },
  { ...SHA256, start: ROOTS.slice(8).map(low) },
  SHA1,
  SHA1,
  { ...SHA512, start: pairs(ROOTS.slice(0, 8)) },
  { ...SHA512, start: pairs(ROOTS.slice(8)) },
  { ...SHA512, start: truncated(224) },
  { ...SHA512, start: truncated(256) },
]
export const MD5: Hash = { block: 64, wide: false, little: true, compress: md5, cycles: 66, start: MD5_START }
