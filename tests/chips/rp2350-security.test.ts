import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { idleChip, put, run, SRAM, word } from "../lib/rp2350"

const SHA = 0x400f8000
const WDATA = SHA + 4
const SUM = SHA + 8
const DMA = 0x50000000
const DREQ_SHA256 = 54
const START = 1
const WDATA_RDY = 2
const SUM_VLD = 4
const NOT_READY = 16
const BSWAP = 1 << 12
const TRNG = 0x400f0000
const IMR = 0x100
const ISR = 0x104
const ICR = 0x108
const EHR = 0x114
const SOURCE = 0x12c
const SAMPLES = 0x130
const TRNG_LINE = 39

const encoder = new TextEncoder()
const cycles = (m: Rp2350, count: number) => m.runUntil(m.timeAt(m.cycle + count))
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")
const result = (m: Rp2350) => Array.from({ length: 8 }, (_, n) => word(m, SUM + 4 * n).toString(16).padStart(8, "0")).join("")
function padded(data: Uint8Array) {
  const out = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64)
  out.set(data)
  out[data.length] = 0x80
  new DataView(out.buffer).setUint32(out.length - 4, data.length * 8)
  return out
}
function digest(data: Uint8Array, size: 1 | 2 | 4) {
  const m = idleChip()
  put(m, SHA, START | BSWAP)
  const all = padded(data)
  for (let at = 0; at < all.length; at += size) {
    if (at && at % 64 === 0) cycles(m, 60)
    m.write(WDATA, all.subarray(at, at + size).reduceRight((v, b) => (v << 8) | b, 0), size)
  }
  cycles(m, 60)
  return result(m)
}

describe("rp2350 sha-256", () => {
  it("gives the digests of FIPS 180-4 for messages of one, two and more blocks", () => {
    expect(digest(encoder.encode("abc"), 4)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    expect(digest(encoder.encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"), 4)).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1")
    expect(digest(new Uint8Array(0), 4)).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
  })

  it("takes the message in bytes and halfwords alike (RP2350 datasheet, §12.13.3)", () => {
    const data = Uint8Array.from({ length: 150 }, (_, n) => n * 7)
    expect([digest(data, 1), digest(data, 2), digest(data, 4)]).toEqual([hash(data), hash(data), hash(data)])
  })

  it("takes big-endian words as they are without BSWAP (table 1390)", () => {
    const m = idleChip()
    put(m, SHA, START)
    const view = new DataView(padded(encoder.encode("abc")).buffer)
    for (let at = 0; at < 64; at += 4) put(m, WDATA, view.getUint32(at))
    cycles(m, 60)
    expect(result(m)).toBe(hash(encoder.encode("abc")))
  })

  it("is busy for 57 cycles after a block and flags a write that comes too early (§12.13.2)", () => {
    const m = idleChip()
    const flags = () => word(m, SHA) & (WDATA_RDY | SUM_VLD | NOT_READY)
    put(m, SHA, START | BSWAP)
    put(m, WDATA, 0)
    expect(flags()).toBe(WDATA_RDY)
    for (let n = 1; n < 16; n++) put(m, WDATA, 0)
    expect(flags()).toBe(0)
    cycles(m, 55)
    expect(flags()).toBe(0)
    put(m, WDATA, 0)
    expect(flags()).toBe(NOT_READY)
    cycles(m, 4)
    expect(flags()).toBe(WDATA_RDY | SUM_VLD | NOT_READY)
    put(m, SHA, BSWAP | NOT_READY)
    expect(flags()).toBe(WDATA_RDY | SUM_VLD)
  })

  it("takes whole blocks from the DMA at its own pace, in any transfer size (§12.13.4)", () => {
    const data = Uint8Array.from({ length: 300 }, (_, n) => n ^ 0x5a)
    const all = padded(data)
    const digests = [0, 1, 2].map((size) => {
      const m = idleChip()
      all.forEach((v, n) => m.write(SRAM + n, v, 1))
      put(m, SHA, START | BSWAP | (size << 8))
      ;[SRAM, WDATA, all.length >> size, 1 | (size << 2) | (1 << 4) | (DREQ_SHA256 << 17)].forEach((v, n) => put(m, DMA + 4 * n, v))
      run(m, 1e-4)
      expect(word(m, SHA) & NOT_READY).toBe(0)
      return result(m)
    })
    expect(digests).toEqual([hash(data), hash(data), hash(data)])
  })
})

describe("rp2350 trng", () => {
  const read = (m: Rp2350, at: number) => word(m, TRNG + at)
  function filled() {
    const m = idleChip()
    put(m, TRNG + SAMPLES, 20)
    put(m, TRNG + IMR, 0xe)
    put(m, TRNG + SOURCE, 1)
    run(m, 10e-3)
    return m
  }

  it("shows zeros until 192 bits are in, and clears them with the read of the last word (§12.12.3)", () => {
    const m = idleChip()
    put(m, TRNG + SOURCE, 1)
    expect([0, 1, 2, 3, 4, 5].map((n) => read(m, EHR + 4 * n))).toEqual([0, 0, 0, 0, 0, 0])
    const f = filled()
    put(f, TRNG + SAMPLES, 0xffff)
    const words = [0, 1, 2, 3, 4, 5].map((n) => read(f, EHR + 4 * n))
    expect(new Set([...words, 0]).size).toBe(7)
    expect([0, 1, 2, 3, 4, 5].map((n) => read(f, EHR + 4 * n))).toEqual([0, 0, 0, 0, 0, 0])
    expect(read(f, ISR)).toBe(0)
  })

  it("interrupts when the bits are ready and lets RNG_ICR take the flag back (table 1375)", () => {
    const m = filled()
    expect([read(m, ISR), m.controllers[0].lines[TRNG_LINE]]).toEqual([1, 1])
    put(m, TRNG + ICR, 1)
    expect([read(m, ISR), m.controllers[0].lines[TRNG_LINE]]).toEqual([0, 0])
  })
})
