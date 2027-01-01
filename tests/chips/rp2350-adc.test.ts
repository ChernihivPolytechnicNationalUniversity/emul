import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { CLOCKS, idleChip, put, run, SRAM, word } from "../lib/rp2350"

const ADC = 0x400a0000
const DMA = 0x50000000
const CS = 0x00
const RESULT = 0x04
const FCS = 0x08
const FIFO = 0x0c
const DIV = 0x10
const INTE = 0x18
const INTS = 0x20
const EN = 1
const TS_EN = 2
const ONCE = 4
const MANY = 8
const READY = 1 << 8
const FIFO_EN = 1
const SHIFT = 2
const DREQ_EN = 8
const DREQ_ADC = 48
const VOLTS: Record<number, number> = { 26: 0.5, 27: 1, 28: 2, 29: 3.29 }
const CONVERSION = 96 / 12e6

const input = (n: number) => n << 12
const code = (volts: number) => Math.floor((volts / 3.3) * 4096)
const reg = (m: Rp2350, at: number) => word(m, ADC + at)
const level = (m: Rp2350) => (reg(m, FCS) >> 16) & 15
const cycles = (m: Rp2350, count: number) => m.runUntil(m.timeAt(m.cycle + count))

function ready() {
  const m = idleChip()
  put(m, CLOCKS + 0x6c, 0x860)
  m.adc.volts = (pin) => VOLTS[pin]
  put(m, ADC + CS, EN)
  run(m, 1e-5)
  return m
}

describe("rp2350 adc", () => {
  it("converts in 96 cycles of clk_adc, READY low meanwhile (RP2350 datasheet, §12.4.3.1)", () => {
    const m = ready()
    expect(reg(m, CS) & READY).toBe(READY)
    put(m, ADC + CS, EN | ONCE | input(1))
    cycles(m, 94)
    expect(reg(m, CS)).toBe(EN | input(1))
    cycles(m, 4)
    expect(reg(m, CS)).toBe(EN | input(1) | READY)
    expect(reg(m, RESULT)).toBe(code(1))
  })

  it("reads the temperature sensor as 0.706 V at 27 °C and 891 at 20.1 °C, once it is on (§12.4.6)", () => {
    const m = ready()
    const read = (temperature: number, sensor = TS_EN) => {
      m.adc.temperature = temperature
      put(m, ADC + CS, EN | sensor | ONCE | input(4))
      run(m, 2 * CONVERSION)
      return reg(m, RESULT)
    }
    expect(read(27)).toBe(code(0.706))
    expect(read(20.1)).toBe(891)
  })

  it("goes round the inputs of RROBIN from AINSEL on (§12.4.3.3)", () => {
    const m = ready()
    put(m, ADC + FCS, FIFO_EN)
    put(m, ADC + CS, EN | MANY | (0b110 << 16))
    run(m, 7.5 * CONVERSION)
    expect(Array.from({ length: 7 }, () => reg(m, FIFO))).toEqual([0.5, 1, 2, 1, 2, 1, 2].map(code))
  })

  it("starts a conversion every 1 + INT + FRAC / 256 cycles (§12.4.3.2)", () => {
    const m = ready()
    put(m, ADC + FCS, FIFO_EN)
    put(m, ADC + DIV, (199 << 8) | 128)
    put(m, ADC + CS, EN | MANY)
    cycles(m, Math.floor(96 + 6 * 200.5) - 4)
    const before = level(m)
    cycles(m, 8)
    expect([before, level(m)]).toEqual([6, 7])
  })

  it("starts its divider afresh when DIV is written (table 1178)", () => {
    const m = ready()
    put(m, ADC + FCS, FIFO_EN)
    put(m, ADC + DIV, 47999 << 8)
    put(m, ADC + CS, EN | MANY)
    cycles(m, 1000)
    expect(level(m)).toBe(1)
    put(m, ADC + DIV, 999 << 8)
    cycles(m, 3200)
    expect(level(m)).toBeGreaterThanOrEqual(3)
  })

  it("keeps eight samples, loses the rest and says so, and flags a read of none (§12.4.3.4)", () => {
    const m = ready()
    put(m, ADC + FCS, FIFO_EN | SHIFT)
    put(m, ADC + CS, EN | MANY | input(2))
    run(m, 8.5 * CONVERSION)
    expect(reg(m, FCS) & 0xf0f00).toBe(0x80200)
    run(m, CONVERSION)
    expect(reg(m, FCS) & 0xf0f00).toBe(0x80a00)
    put(m, ADC + CS, EN)
    run(m, 2 * CONVERSION)
    expect(Array.from({ length: 8 }, () => reg(m, FIFO))).toEqual(new Array(8).fill(code(2) >> 4))
    reg(m, FIFO)
    expect(reg(m, FCS) & 0xf00).toBe(0xd00)
    put(m, ADC + FCS, 0xc00 | FIFO_EN)
    expect(reg(m, FCS) & 0xf00).toBe(0x100)
  })

  it("interrupts while the FIFO holds THRESH samples (§12.4.3.6)", () => {
    const m = ready()
    put(m, ADC + FCS, FIFO_EN | (3 << 24))
    put(m, ADC + INTE, 1)
    put(m, ADC + CS, EN | MANY)
    run(m, 2.5 * CONVERSION)
    expect(reg(m, INTS)).toBe(0)
    run(m, CONVERSION)
    expect(reg(m, INTS)).toBe(1)
    put(m, ADC + CS, EN)
    run(m, 2 * CONVERSION)
    reg(m, FIFO)
    reg(m, FIFO)
    expect(reg(m, INTS)).toBe(0)
  })

  it("streams bytes to memory through the DMA (§12.4.3.5)", () => {
    const m = ready()
    put(m, ADC + FCS, FIFO_EN | SHIFT | DREQ_EN | (1 << 24))
    ;[ADC + FIFO, SRAM, 12, 1 | (1 << 6) | (DREQ_ADC << 17)].forEach((v, n) => put(m, DMA + 4 * n, v))
    put(m, ADC + CS, EN | MANY | (0b1111 << 16))
    run(m, 12.5 * CONVERSION)
    const round = [0.5, 1, 2, 3.29].map((v) => code(v) >> 4)
    expect(Array.from({ length: 12 }, (_, n) => m.read(SRAM + n, 1))).toEqual([...round, ...round, ...round])
  })
})
