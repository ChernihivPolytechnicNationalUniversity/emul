import { aesDecrypt, aesEncrypt, aesKeySchedule } from "@/net/crypto"

const BLOCK = 16
export const AES_MODE = { ECB: 0, CTR: 1, CBC: 2, XTS: 3 } as const
export type AesJob = {
  mode: number
  decrypt: boolean
  key: Uint8Array
  /** The second key of XTS, for the tweak. */
  tweak: Uint8Array
  /** The initial vector, the counter or the number of the data unit; left as the next block needs it. */
  vector: Uint8Array
  counterBytes: number
  /** Blocks in a data unit of XTS. */
  unit: number
}
const mixed = (a: Uint8Array, b: ArrayLike<number>) => a.map((v, n) => v ^ b[n])
function count(vector: Uint8Array, bytes: number) {
  for (let n = BLOCK - 1; n >= BLOCK - bytes; n--) if (++vector[n] & 255) return
}
function double(tweak: Uint8Array) {
  let carry = 0
  tweak.forEach((v, n) => {
    tweak[n] = (v << 1) | carry
    carry = v >> 7
  })
  if (carry) tweak[0] ^= 0x87
}

/** AES over whole blocks in the four modes of the engine (FIPS 197, SP 800-38A, SP 800-38E). */
export function aes(job: AesJob, data: Uint8Array): Uint8Array {
  const { mode, decrypt, key, vector } = job
  const keys = aesKeySchedule(key)
  const out = new Uint8Array(data.length)
  const second = mode === AES_MODE.XTS ? aesKeySchedule(job.tweak) : keys
  let tweak = mode === AES_MODE.XTS ? aesEncrypt(second, vector) : vector
  for (let at = 0, n = 0; at < data.length; at += BLOCK, n++) {
    const block = data.slice(at, at + BLOCK)
    const run = (b: Uint8Array) => (decrypt ? aesDecrypt(key, b) : aesEncrypt(keys, b))
    if (mode === AES_MODE.ECB) out.set(run(block), at)
    else if (mode === AES_MODE.CTR) {
      out.set(mixed(block, aesEncrypt(keys, vector)), at)
      count(vector, job.counterBytes)
    } else if (mode === AES_MODE.CBC) {
      const result = decrypt ? mixed(aesDecrypt(key, block), vector) : aesEncrypt(keys, mixed(block, vector))
      vector.set(decrypt ? block : result)
      out.set(result, at)
    } else {
      if (n && n % job.unit === 0) {
        for (let b = 0; b < BLOCK && !(++vector[b] & 255); b++);
        tweak = aesEncrypt(second, vector)
      }
      out.set(mixed(run(mixed(block, tweak)), tweak), at)
      double(tweak)
    }
  }
  return out
}
/** GHASH, block by block, from the hash of what came before (SP 800-38D §6.4). */
export function ghash(key: Uint8Array, hash: Uint8Array, data: Uint8Array): Uint8Array {
  const number = (b: Uint8Array) => b.reduce((v, x) => (v << 8n) | BigInt(x), 0n)
  const h = number(key)
  let y = number(hash)
  for (let at = 0; at < data.length; at += BLOCK) {
    const x = y ^ number(data.subarray(at, at + BLOCK))
    let v = h
    y = 0n
    for (let bit = 127n; bit >= 0n; bit--) {
      if ((x >> bit) & 1n) y ^= v
      v = v & 1n ? (v >> 1n) ^ (0xe1n << 120n) : v >> 1n
    }
  }
  return Uint8Array.from({ length: BLOCK }, (_, n) => Number((y >> BigInt(8 * (15 - n))) & 255n))
}
