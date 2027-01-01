import { describe, expect, it } from "vitest"
import { CLOCKS, idleChip, put, SRAM, run, word } from "../lib/rp2350"

const CSR = 0x400c0000
const STAT = 0x50600000
const FIFO = 0x50600004
const DMA = 0x50000000
const DREQ_HSTX = 52
const FULL = 1 << 8
const EMPTY = 1 << 9
const OVERFLOW = 1 << 10
const SHIFTS = 6
const SETUP = (1 << 28) | (SHIFTS << 16) | (5 << 8)

function ready() {
  const m = idleChip()
  put(m, CLOCKS + 0x54, 0x800)
  put(m, CSR, SETUP)
  return m
}

describe("rp2350 hstx fifo", () => {
  it("holds eight words and flags a ninth (RP2350 datasheet, §12.11.8)", () => {
    const m = ready()
    expect(word(m, STAT)).toBe(EMPTY)
    for (let n = 0; n < 8; n++) put(m, FIFO, n)
    expect(word(m, STAT)).toBe(FULL | 8)
    put(m, FIFO, 9)
    expect(word(m, STAT)).toBe(FULL | OVERFLOW | 8)
    put(m, STAT, OVERFLOW)
    expect(word(m, STAT)).toBe(FULL | 8)
  })

  it("spends N_SHIFTS cycles of clk_hstx on a word, and is refilled by the DMA (§12.11.2)", () => {
    const m = ready()
    const start = m.time
    ;[SRAM, FIFO, 200, 1 | (2 << 2) | (1 << 4) | (DREQ_HSTX << 17)].forEach((v, n) => put(m, DMA + 4 * n, v))
    put(m, CSR, SETUP | 1)
    run(m, (100 * SHIFTS) / 12e6 - (m.time - start))
    const taken = 200 - word(m, DMA + 8) - (word(m, STAT) & 0xff)
    expect(Math.abs(taken - 100)).toBeLessThanOrEqual(2)
    expect(word(m, STAT) & OVERFLOW).toBe(0)
  })
})
