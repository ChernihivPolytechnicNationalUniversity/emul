import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { CLR, idleChip, put, RESETS, run, SET, TICKS, TIMER0, TIMER1, word } from "../lib/rp2350"

const TIMEHW = 0x00
const TIMELW = 0x04
const TIMEHR = 0x08
const TIMELR = 0x0c
const ALARM0 = 0x10
const ARMED = 0x20
const RAWH = 0x24
const RAWL = 0x28
const PAUSE = 0x30
const LOCKED = 0x34
const SOURCE = 0x38
const INTR = 0x3c
const INTE = 0x40
const INTF = 0x44
const INTS = 0x48

function setTime(m: Rp2350, high: number, low: number) {
  put(m, TIMER0 + TIMELW, low)
  put(m, TIMER0 + TIMEHW, high)
}

describe("rp2350 timer", () => {
  it("counts a tick of clk_ref over the generator's cycles (RP2350 datasheet, §8.5.1)", () => {
    const m = idleChip()
    setTime(m, 0, 0)
    run(m, 1e-3)
    expect(Math.abs(word(m, TIMER0 + RAWL) - 1000)).toBeLessThanOrEqual(1)
    put(m, TICKS + 0x18, 0)
    put(m, TICKS + 0x1c, 120)
    const stopped = word(m, TIMER0 + RAWL)
    run(m, 1e-3)
    expect(word(m, TIMER0 + RAWL)).toBe(stopped)
    put(m, TICKS + 0x18, 1)
    run(m, 1e-3)
    expect(Math.abs(word(m, TIMER0 + RAWL) - stopped - 100)).toBeLessThanOrEqual(1)
  })

  it("holds TIMEHR where the read of TIMELR caught it, and the raw registers run on (§12.8.4.1)", () => {
    const m = idleChip()
    setTime(m, 5, 0xffffff00)
    expect(word(m, TIMER0 + TIMELR)).toBeGreaterThanOrEqual(0xffffff00)
    run(m, 1e-3)
    expect(word(m, TIMER0 + RAWH)).toBe(6)
    expect(word(m, TIMER0 + TIMEHR)).toBe(5)
    expect(word(m, TIMER0 + TIMELR)).toBeLessThan(1000)
    expect(word(m, TIMER0 + TIMEHR)).toBe(6)
  })

  it("shows the high word as it is while no read of TIMELR holds it (§12.8.4.1)", () => {
    const m = idleChip()
    setTime(m, 5, 0)
    expect(word(m, TIMER0 + TIMEHR)).toBe(5)
  })

  it("keeps a written low word aside until the high word is written (table 1340)", () => {
    const m = idleChip()
    setTime(m, 0, 100)
    put(m, TIMER0 + TIMELW, 0x40000000)
    expect(word(m, TIMER0 + RAWL)).toBeLessThan(200)
    put(m, TIMER0 + TIMEHW, 7)
    expect(word(m, TIMER0 + RAWH)).toBe(7)
    expect(word(m, TIMER0 + RAWL)).toBeGreaterThanOrEqual(0x40000000)
  })

  it("fires an alarm when the low word gets there, once, and disarms it (§12.8.3)", () => {
    const m = idleChip()
    setTime(m, 0, 0)
    put(m, TIMER0 + INTE, 1)
    put(m, TIMER0 + ALARM0, 500)
    expect(word(m, TIMER0 + ARMED)).toBe(1)
    run(m, 498e-6)
    expect(word(m, TIMER0 + INTR)).toBe(0)
    run(m, 4e-6)
    expect([ARMED, INTR, INTS].map((r) => word(m, TIMER0 + r))).toEqual([0, 1, 1])
    put(m, TIMER0 + INTR, 1)
    expect(word(m, TIMER0 + INTR)).toBe(0)
    run(m, 1e-3)
    expect(word(m, TIMER0 + INTR)).toBe(0)
  })

  it("matches 32 bits: an alarm over the wrap fires after it, one just missed waits a whole turn (§12.8.3)", () => {
    const m = idleChip()
    setTime(m, 0, 0xffffff00)
    put(m, TIMER0 + ALARM0, 0x40)
    put(m, TIMER0 + ALARM0 + 4, 0xfffffe00)
    run(m, 310e-6)
    expect(word(m, TIMER0 + INTR)).toBe(0)
    run(m, 20e-6)
    expect(word(m, TIMER0 + INTR)).toBe(1)
    expect(word(m, TIMER0 + ARMED)).toBe(2)
    setTime(m, 9, 0xfffffdf0)
    run(m, 20e-6)
    expect(word(m, TIMER0 + INTR)).toBe(3)
  })

  it("disarms by writing ones to ARMED (table 1338)", () => {
    const m = idleChip()
    setTime(m, 0, 0)
    for (let n = 0; n < 4; n++) put(m, TIMER0 + ALARM0 + 4 * n, 100 + n)
    put(m, TIMER0 + ARMED, 0b0101)
    expect(word(m, TIMER0 + ARMED)).toBe(0b1010)
    run(m, 200e-6)
    expect(word(m, TIMER0 + INTR)).toBe(0b1010)
  })

  it("clears a fired alarm by the clear alias, as the maker's timer_lowlevel example does (§12.8.4.2)", () => {
    const m = idleChip()
    setTime(m, 0, 0)
    put(m, TIMER0 + SET + INTE, 1)
    put(m, TIMER0 + ALARM0, 10)
    run(m, 20e-6)
    expect(word(m, TIMER0 + INTS)).toBe(1)
    put(m, TIMER0 + CLR + INTR, 1)
    expect(word(m, TIMER0 + INTS)).toBe(0)
  })

  it("shows a forced interrupt in INTS only (§12.8.5)", () => {
    const m = idleChip()
    put(m, TIMER0 + INTF, 4)
    expect([INTR, INTE, INTS].map((r) => word(m, TIMER0 + r))).toEqual([0, 0, 4])
    put(m, TIMER0 + INTF, 0)
    expect(word(m, TIMER0 + INTS)).toBe(0)
  })

  it("stands still while paused and can be set there, and goes on from that time (§12.8.5)", () => {
    const m = idleChip()
    setTime(m, 0, 0)
    put(m, TIMER0 + ALARM0, 1050)
    put(m, TIMER0 + PAUSE, 1)
    run(m, 1e-3)
    expect(word(m, TIMER0 + RAWL)).toBeLessThan(5)
    expect(word(m, TIMER0 + INTR)).toBe(0)
    setTime(m, 3, 1000)
    expect([word(m, TIMER0 + RAWH), word(m, TIMER0 + RAWL)]).toEqual([3, 1000])
    put(m, TIMER0 + PAUSE, 0)
    run(m, 100e-6)
    expect(Math.abs(word(m, TIMER0 + RAWL) - 1100)).toBeLessThanOrEqual(1)
    expect(word(m, TIMER0 + INTR)).toBe(1)
  })

  it("counts clk_sys cycles when SOURCE says so (§12.8.1.1)", () => {
    const m = idleChip()
    put(m, TIMER1 + SOURCE, 1)
    const from = word(m, TIMER1 + RAWL)
    run(m, 1e-3)
    expect(Math.abs(word(m, TIMER1 + RAWL) - from - 12000)).toBeLessThanOrEqual(12)
  })

  it("takes no writes once LOCKED, until it is reset (§12.8.5)", () => {
    const m = idleChip()
    put(m, TIMER1 + ALARM0, 0x55)
    put(m, TIMER1 + LOCKED, 1)
    put(m, TIMER1 + ALARM0, 0x77)
    put(m, TIMER1 + LOCKED, 0)
    expect([word(m, TIMER1 + LOCKED), word(m, TIMER1 + ALARM0)]).toEqual([1, 0x55])
    put(m, RESETS + SET, 1 << 24)
    put(m, RESETS + CLR, 1 << 24)
    expect(word(m, TIMER1 + LOCKED)).toBe(0)
  })

  it("starts again from zero after RESETS, alone of the two timers (§7.5)", () => {
    const m = idleChip()
    run(m, 1e-3)
    put(m, RESETS + SET, 1 << 23)
    put(m, RESETS + CLR, 1 << 23)
    expect(word(m, TIMER0 + RAWL)).toBeLessThan(3)
    expect(word(m, TIMER1 + RAWL)).toBeGreaterThan(900)
  })
})
