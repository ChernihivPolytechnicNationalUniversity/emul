import { aesDecryptBy, aesEncrypt, aesKeySchedule } from "@/net/crypto"

const BLOCK = 16
/** XTS counts its data units by the line of the cache (read back from images made by bflb_fw_post_proc 1.4.8). */
const UNIT = 32

/** A stretch of the flash the core reads deciphered: by CTR, or by XTS when there is a second key. */
export type CipherRegion = { from: number; to: number; base: number; key: Uint8Array; tweak: Uint8Array | null; vector: Uint8Array }

function counters(r: CipherRegion, from: number, out: Uint8Array) {
  const keys = aesKeySchedule(r.key)
  const input = new Uint8Array(BLOCK)
  input.set(r.vector)
  const count = new DataView(input.buffer)
  for (let at = 0; at < out.length; at += BLOCK) {
    count.setUint32(12, Math.floor((from + at - r.base) / BLOCK))
    const stream = aesEncrypt(keys, input)
    for (let n = 0; n < BLOCK; n++) out[at + n] ^= stream[n]
  }
}
function units(r: CipherRegion, second: Uint8Array, from: number, out: Uint8Array) {
  const [keys, tweaks] = [aesKeySchedule(r.key), aesKeySchedule(second)]
  const input = new Uint8Array(BLOCK)
  input.set(r.vector, 4)
  const number = new DataView(input.buffer)
  for (let at = 0; at < out.length; at += UNIT) {
    number.setUint32(0, Math.floor((from + at - r.base) / UNIT), true)
    const tweak = aesEncrypt(tweaks, input)
    for (let block = at; block < at + UNIT; block += BLOCK) {
      const plain = aesDecryptBy(keys, out.slice(block, block + BLOCK).map((v, n) => v ^ tweak[n]))
      for (let n = 0; n < BLOCK; n++) out[block + n] = plain[n] ^ tweak[n]
      let carry = 0
      for (let n = 0; n < BLOCK; n++) {
        const v = tweak[n]
        tweak[n] = (v << 1) | carry
        carry = v >> 7
      }
      if (carry) tweak[0] ^= 0x87
    }
  }
}

/** The flash as the core sees it through the AES of SF_CTRL, kept beside the real one. */
export class ClearFlash {
  private readonly flash: Uint8Array
  private readonly bytes: Uint8Array
  private known = ""
  private stale: [from: number, to: number] = [0, 0]

  constructor(flash: Uint8Array) {
    this.flash = flash
    this.bytes = new Uint8Array(flash.buffer.byteLength).fill(0xff)
  }
  changed(from: number, to: number) {
    const [a, b] = this.stale
    this.stale = a === b ? [from, to] : [Math.min(a, from), Math.max(b, to)]
  }
  through(regions: readonly CipherRegion[]): ArrayBuffer {
    const now = JSON.stringify(regions.map((r) => [r.from, r.to, r.base, [...r.key], r.tweak && [...r.tweak], [...r.vector]]))
    if (now !== this.known) this.stale = [0, this.flash.length]
    this.known = now
    const [from, to] = this.stale
    this.stale = [0, 0]
    this.bytes.set(this.flash.subarray(from, to), from)
    for (const r of [...regions].reverse()) {
      const a = Math.max(from & -UNIT, r.from)
      const b = Math.min((to + UNIT - 1) & -UNIT, r.to, this.flash.length)
      if (a >= b) continue
      const part = this.flash.slice(a, b)
      if (r.tweak) units(r, r.tweak, a, part)
      else counters(r, a, part)
      this.bytes.set(part, a)
    }
    return this.bytes.buffer as ArrayBuffer
  }
}
