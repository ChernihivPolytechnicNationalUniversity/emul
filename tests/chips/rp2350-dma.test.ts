import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { idleChip, put, run, SRAM, word } from "../lib/rp2350"

const DMA = 0x50000000
const CHANNEL = 0x40
const COUNT = 0x08
const CTRL = 0x0c
const INTR = 0x400
const INTE0 = 0x404
const INTS0 = 0x40c
const TIMER0 = 0x440
const MULTI = 0x450
const SNIFF_CTRL = 0x454
const SNIFF_DATA = 0x458
const ABORT = 0x464
const EN = 1
const WORDS = 2 << 2
const INCR_READ = 1 << 4
const INCR_READ_REV = 1 << 5
const INCR_WRITE = 1 << 6
const RING_WRITE = 1 << 12
const QUIET = 1 << 23
const BSWAP = 1 << 24
const SNIFF = 1 << 25
const chainTo = (n: number) => n << 13
const ring = (bits: number) => bits << 8
const pacedBy = (n: number) => n << 17
const AT_ONCE = pacedBy(63)
const COPY = EN | WORDS | INCR_READ | INCR_WRITE | AT_ONCE
const FROM = SRAM + 0x100
const TO = SRAM + 0x200

const channel = (n: number) => DMA + CHANNEL * n
const reg = (m: Rp2350, at: number) => word(m, DMA + at)
const words = (m: Rp2350, at: number, count: number) => Array.from({ length: count }, (_, n) => word(m, at + 4 * n))
const fill = (m: Rp2350, at: number, values: number[]) => values.forEach((v, n) => put(m, at + 4 * n, v))
const busy = (m: Rp2350, n: number) => (word(m, channel(n) + CTRL) >>> 26) & 1
function start(m: Rp2350, n: number, from: number, to: number, count: number, control: number) {
  ;[from, to, count, control].forEach((v, k) => put(m, channel(n) + 4 * k, v))
}

describe("rp2350 dma", () => {
  it("steps addresses down, by two, and round a ring (RP2350 datasheet, table 1259)", () => {
    const m = idleChip()
    fill(m, FROM, [1, 2, 3, 4, 5, 6])
    start(m, 0, FROM + 20, TO, 6, (COPY | INCR_READ_REV) & ~chainTo(15))
    run(m, 1e-5)
    expect(words(m, TO, 6)).toEqual([6, 5, 4, 3, 2, 1])
    expect(reg(m, 0)).toBe(FROM - 4)
    start(m, 0, FROM, TO, 3, (COPY & ~INCR_READ) | INCR_READ_REV)
    run(m, 1e-5)
    expect(words(m, TO, 3)).toEqual([1, 3, 5])
    start(m, 0, FROM, TO + 8, 6, COPY | ring(4) | RING_WRITE)
    run(m, 1e-5)
    expect(words(m, TO, 4)).toEqual([3, 4, 5, 6])
  })

  it("copies bytes and halfwords, and swaps their order on request (table 1259, BSWAP)", () => {
    const m = idleChip()
    put(m, FROM, 0x04030201)
    start(m, 0, FROM + 1, TO, 2, COPY & ~WORDS)
    run(m, 1e-5)
    expect(word(m, TO)).toBe(0x0302)
    start(m, 0, FROM, TO, 1, COPY | BSWAP)
    run(m, 1e-5)
    expect(word(m, TO)).toBe(0x01020304)
    start(m, 0, FROM, TO, 2, (COPY & ~WORDS) | (1 << 2) | BSWAP)
    run(m, 1e-5)
    expect(word(m, TO)).toBe(0x03040102)
  })

  it("chains to another channel, which starts with its count reloaded (§12.6.3.2)", () => {
    const m = idleChip()
    fill(m, FROM, [1, 2, 3, 4])
    put(m, channel(1), FROM + 8)
    put(m, channel(1) + 4, TO + 8)
    put(m, channel(1) + COUNT, 2)
    put(m, channel(1) + 0x10, COPY | chainTo(1))
    start(m, 0, FROM, TO, 2, COPY | chainTo(1))
    run(m, 1e-5)
    expect(words(m, TO, 4)).toEqual([1, 2, 3, 4])
    expect([reg(m, INTR), busy(m, 0), busy(m, 1)]).toEqual([3, 0, 0])
  })

  it("follows a list of control blocks to its null trigger, with one quiet interrupt (§12.6.3.3)", () => {
    const m = idleChip()
    const blocks = SRAM + 0x300
    fill(m, FROM, [0x11, 0x22, 0x33])
    fill(m, blocks, [1, FROM, 2, FROM + 4, 0, 0])
    put(m, channel(1) + 0x10, COPY | QUIET)
    put(m, channel(1) + 4, TO)
    start(m, 0, blocks, channel(1) + 0x38, 2, COPY | ring(3) | RING_WRITE | QUIET)
    run(m, 1e-4)
    expect(words(m, TO, 4)).toEqual([0x11, 0x22, 0x33, 0])
    expect([reg(m, INTR), busy(m, 1)]).toEqual([2, 0])
  })

  it("moves data at the pace of its timers, X words in Y cycles (§12.6.8.1)", () => {
    const m = idleChip()
    put(m, DMA + TIMER0, (1 << 16) | 120)
    start(m, 0, FROM, TO, 1000, EN | WORDS | pacedBy(59))
    run(m, 1e-3)
    expect(Math.abs(word(m, channel(0) + COUNT) - 900)).toBeLessThanOrEqual(1)
  })

  it("pauses without EN and ends early on an abort, with no interrupt (§12.6.8.3)", () => {
    const m = idleChip()
    put(m, DMA + TIMER0, (1 << 16) | 120)
    start(m, 0, FROM, TO, 1000, EN | WORDS | pacedBy(59))
    run(m, 1e-4)
    put(m, channel(0) + 0x10, WORDS | pacedBy(59))
    const left = word(m, channel(0) + COUNT)
    run(m, 1e-4)
    expect([word(m, channel(0) + COUNT), busy(m, 0)]).toEqual([left, 1])
    put(m, DMA + ABORT, 1)
    run(m, 1e-5)
    expect([word(m, channel(0) + COUNT), busy(m, 0), reg(m, INTR), reg(m, ABORT)]).toEqual([0, 0, 0, 0])
  })

  it("starts again by itself in TRIGGER_SELF mode, with an interrupt each time (§12.6.2.2.1)", () => {
    const m = idleChip()
    put(m, DMA + INTE0, 1)
    put(m, DMA + TIMER0, (1 << 16) | 12)
    start(m, 0, FROM, TO, (1 << 28) | 10, EN | WORDS | pacedBy(59))
    for (let round = 0; round < 3; round++) {
      run(m, 10.5e-6)
      expect(reg(m, INTS0)).toBe(1)
      put(m, DMA + INTS0, 1)
      expect([reg(m, INTR), busy(m, 0)]).toEqual([0, 1])
    }
  })

  it("runs without end in ENDLESS mode, but halts at once for a count of 0 (§12.6.2.2.1)", () => {
    const m = idleChip()
    start(m, 0, FROM, TO, 0xf0000001, EN | WORDS | AT_ONCE)
    run(m, 1e-5)
    expect([busy(m, 0), reg(m, INTR)]).toEqual([1, 0])
    const n = idleChip()
    start(n, 0, FROM, TO, 0xf0000000, EN | WORDS | AT_ONCE)
    run(n, 1e-5)
    expect(busy(n, 0)).toBe(0)
  })

  it("starts several channels at once, except those without EN (§12.6.3)", () => {
    const m = idleChip()
    fill(m, FROM, [7, 8])
    for (const n of [0, 1, 2]) {
      put(m, channel(n), FROM)
      put(m, channel(n) + 4, TO + 4 * n)
      put(m, channel(n) + COUNT, 1)
      put(m, channel(n) + 0x10, (n === 1 ? COPY & ~EN : COPY) | chainTo(n))
    }
    put(m, DMA + MULTI, 7)
    run(m, 1e-5)
    expect(words(m, TO, 3)).toEqual([7, 0, 7])
  })

  it("does not chain from a channel that had nothing to transfer (§D.4.2, RP2350-E8)", () => {
    const m = idleChip()
    for (const n of [0, 1]) {
      put(m, channel(n) + COUNT, 0)
      put(m, channel(n) + 0x10, COPY | chainTo(n ^ 1))
    }
    expect(() => put(m, DMA + MULTI, 1)).not.toThrow()
    run(m, 1e-5)
    expect([busy(m, 0), busy(m, 1), reg(m, INTR) & 2]).toEqual([0, 0, 0])
  })

  it("stops on a bus error, says which side it was on, and raises its interrupt (table 1259, AHB_ERROR)", () => {
    const failed = (from: number, to: number) => {
      const m = idleChip()
      start(m, 0, from, to, 4, COPY)
      run(m, 1e-5)
      return [word(m, channel(0) + CTRL) >>> 29, busy(m, 0), reg(m, INTR)]
    }
    expect(failed(0xd0000000, TO)).toEqual([0b110, 0, 1])
    expect(failed(FROM, 0xd0000000)).toEqual([0b101, 0, 1])
  })
})

describe("rp2350 dma sniffer", () => {
  const TEXT = [..."123456789"].map((c) => c.charCodeAt(0))
  const REVERSED = 1 << 10
  const INVERTED = 1 << 11
  function check(calc: number, seed: number, size: 0 | 1 | 2 = 0, count = TEXT.length, output = 0) {
    const m = idleChip()
    TEXT.forEach((v, n) => m.write(FROM + n, v, 1))
    put(m, DMA + SNIFF_CTRL, 1 | (calc << 5) | output)
    put(m, DMA + SNIFF_DATA, seed)
    start(m, 0, FROM, TO, count, (COPY & ~WORDS) | (size << 2) | SNIFF)
    run(m, 1e-5)
    return reg(m, SNIFF_DATA)
  }

  it("gives the check values of CRC-32, CRC-32/BZIP2 and CRC-16/CCITT-FALSE (CRC RevEng catalogue)", () => {
    expect(check(1, 0xffffffff, 0, 9, REVERSED | INVERTED)).toBe(0xcbf43926)
    expect(check(0, 0xffffffff, 0, 9, INVERTED)).toBe(0xfc891918)
    expect(check(2, 0xffff)).toBe(0x29b1)
  })

  it("sums bytes and finds the parity of their ones (table 1287)", () => {
    expect(check(15, 1000)).toBe(1000 + TEXT.reduce((a, b) => a + b))
    expect(check(14, 0)).toBe(TEXT.reduce((n, v) => n + v.toString(2).replaceAll("0", "").length, 0) % 2)
  })

  it("comes to the same CRC-32 of a buffer whatever the transfer size (table 1287)", () => {
    const bytes = check(1, 0xffffffff, 0, 8)
    expect([check(1, 0xffffffff, 1, 4), check(1, 0xffffffff, 2, 2)]).toEqual([bytes, bytes])
  })
})
