import { describe, expect, it } from "vitest"
import { CLOCKS, CLR, idleChip, PLL_SYS, pllSys150, put, run, TICKS, TIMER0, UART0, word, XOSC } from "../lib/rp2350"

const measured = (m: ReturnType<typeof idleChip>, source: number) => {
  put(m, CLOCKS + 0x8c, 12000)
  put(m, CLOCKS + 0xa0, source)
  run(m, 2e-3)
  expect(word(m, CLOCKS + 0xa4) & 0x10).toBe(0x10)
  return word(m, CLOCKS + 0xa8) / 32
}

describe("rp2350 clocks", () => {
  it("make 150 MHz of the 12 MHz crystal with a feedback of 125 over 5 and 2 (RP2350 datasheet, §8.6.3)", () => {
    const m = idleChip()
    pllSys150(m)
    expect(m.systemHz).toBe(150e6)
    expect(word(m, PLL_SYS) >>> 31).toBe(1)
    expect(word(m, CLOCKS + 0x44)).toBe(2)
    expect(word(m, CLOCKS + 0x38)).toBe(4)
  })

  it("give no clock while a PLL's post dividers are off (table 670)", () => {
    const m = idleChip()
    pllSys150(m)
    put(m, PLL_SYS + 4, 8)
    expect(measured(m, 1)).toBe(0)
  })

  it("pass the reference clock through a PLL in bypass, undivided (§8.6.5)", () => {
    const m = idleChip()
    pllSys150(m)
    put(m, PLL_SYS, 0x101)
    expect(m.systemHz).toBe(12e6)
  })

  it("divide clk_sys by the integer and the fraction of CLK_SYS_DIV (table 592)", () => {
    const m = idleChip()
    pllSys150(m)
    put(m, CLOCKS + 0x40, 0x28000)
    expect(m.systemHz).toBe(60e6)
    put(m, CLOCKS + 0x40, 0x30000)
    expect(m.systemHz).toBe(50e6)
  })

  it("keep time and the timers running evenly through a change of clk_sys (§8.5.1)", () => {
    const m = idleChip()
    const [from, ticks] = [m.time, word(m, TIMER0 + 0x28)]
    run(m, 1e-3)
    const before = m.time
    pllSys150(m)
    expect(Math.abs(m.time - before)).toBeLessThan(1e-6)
    run(m, 1e-3)
    put(m, CLOCKS + 0x3c, 0)
    run(m, 1e-3)
    expect(Math.abs(m.time - from - 3e-3)).toBeLessThan(1e-6)
    expect(Math.abs(word(m, TIMER0 + 0x28) - ticks - 3000)).toBeLessThanOrEqual(1)
  })

  it("carry a timer's count over a change of clk_ref to a slower rate (§8.5.1)", () => {
    const m = idleChip()
    const from = word(m, TIMER0 + 0x28)
    run(m, 1e-3)
    put(m, CLOCKS + 0x34, 0x20000)
    run(m, 1e-3)
    expect(Math.abs(word(m, TIMER0 + 0x28) - from - 1500)).toBeLessThanOrEqual(2)
  })

  it("stop the UART's clock with clk_peri's enable bit and show it in ENABLED (table 594)", () => {
    const m = idleChip()
    expect(word(m, CLOCKS + 0x48) >>> 28).toBe(1)
    put(m, UART0 + 0x24, 1)
    put(m, CLOCKS + CLR + 0x48, 0x800)
    expect(word(m, CLOCKS + 0x48) >>> 28).toBe(0)
    expect(m.peripheralHz).toBe(0)
  })

  it("are measured by the frequency counter in kHz with 5 bits of fraction (§8.1.4)", () => {
    const m = idleChip()
    pllSys150(m)
    expect(measured(m, 9)).toBe(150000)
    expect(measured(m, 5)).toBe(12000)
    expect(measured(m, 8)).toBe(12000)
  })

  it("report the crystal stable once it is enabled, and keep it on a code that is neither on nor off (§8.2.8)", () => {
    const m = idleChip()
    expect(word(m, XOSC + 4) >>> 31).toBe(1)
    expect((word(m, XOSC + 4) >>> 12) & 1).toBe(1)
    put(m, XOSC, 0xaa0)
    expect(word(m, XOSC + 4) >>> 31).toBe(1)
    put(m, XOSC, 0xd1eaa0)
    expect(word(m, XOSC + 4) >>> 31).toBe(0)
  })

  it("show the tick generator's count going down from its cycles (table 658)", () => {
    const m = idleChip()
    put(m, TICKS + 0x18, 0)
    put(m, TICKS + 0x1c, 500)
    put(m, TICKS + 0x18, 1)
    run(m, 10e-6)
    const count = word(m, TICKS + 0x20)
    run(m, 10e-6)
    expect(count).toBeGreaterThan(0)
    expect(count - word(m, TICKS + 0x20)).toBeGreaterThan(100)
  })
})
