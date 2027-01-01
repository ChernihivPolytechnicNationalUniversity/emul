import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, catchEdge, drivePin, idleChip, put, run, selectPin, word } from "../lib/bl616"

const T = 0x2000a500
const TCCR = 0x00
const MATCH = [0x10, 0x1c]
const COUNT = [0x2c, 0x30]
const STATUS = [0x38, 0x3c]
const ENABLE = [0x44, 0x48]
const PRELOAD = [0x50, 0x54]
const RELOAD = [0x5c, 0x60]
const WMER = 0x64
const WMR = 0x68
const WVR = 0x6c
const WSR = 0x70
const CLEAR = [0x78, 0x7c]
const WICR = 0x80
const TCER = 0x84
const TCMR = 0x88
const EDGE = [0x90, 0x94]
const WCR = 0x98
const WFAR = 0x9c
const WSAR = 0xa0
const TCDR = 0xbc
const GPIO = 0xc0
const LATCH1 = 0xc4
const LATCH2 = 0xc8
const CLOCK_PINS = 0x20000258
const IRQ_TIMER = [52, 53]
const IRQ_WDT = 54
const NO_CLOCK = 0x155
const XTAL = 3
const PIN = 4
const US = 1e-6

const reg = (m: Bl616, at: number) => word(m, T + at)
const set = (m: Bl616, at: number, v: number) => put(m, T + at, v)
const guarded = (m: Bl616, at: number, v: number) => {
  set(m, WFAR, 0xbaba)
  set(m, WSAR, 0xeb10)
  set(m, at, v)
}
/** A timer that counts microseconds of the crystal, with the comparators given. */
function microseconds(n: number, matches: number[], { preload = 0, reload = 0, free = false } = {}) {
  const m = idleChip()
  set(m, TCCR, (NO_CLOCK & ~(15 << (4 * n))) | (XTAL << (4 * n)))
  set(m, TCDR, 39 << (8 + 8 * n))
  matches.forEach((v, k) => set(m, MATCH[n] + 4 * k, v))
  set(m, PRELOAD[n], preload)
  set(m, RELOAD[n], reload)
  set(m, TCMR, free ? 2 << n : 0)
  return m
}
function watchdog(match: number, resets: boolean) {
  const m = idleChip()
  set(m, TCCR, 0x55 | (XTAL << 8))
  set(m, TCDR, 39 << 24)
  guarded(m, WMR, match)
  guarded(m, WMER, resets ? 3 : 1)
  return m
}

describe("bl616 timer", () => {
  it.each([0, 1])("timer %i counts and reloads as drawn (BL616 reference manual 0.98, fig. 13.3)", (n) => {
    const m = microseconds(n, [13, 16, 19], { preload: 10, reload: 3 })
    set(m, TCER, 2 << n)
    const seen: number[][] = []
    run(m, 0.5 * US)
    for (let k = 0; k < 16; k++) {
      seen.push([reg(m, COUNT[n]), reg(m, STATUS[n])])
      run(m, US)
    }
    expect(seen.map(([count]) => count)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 10, 11, 12, 13, 14])
    expect(seen.map(([, status]) => status)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 3, 3, 3, 7, 7, 7, 7, 7])
  })
  it("a free running timer passes its comparators (BL616 reference manual 0.98, 13.3.1.2)", () => {
    const m = microseconds(0, [5, 6, 7], { preload: 100, reload: 1, free: true })
    set(m, TCER, 2)
    run(m, 50.5 * US)
    expect([reg(m, COUNT[0]), reg(m, STATUS[0])]).toEqual([50, 7])
  })
  it("keeps the period over a long time without a reader (BL616 reference manual 0.98, fig. 13.3)", () => {
    const m = microseconds(0, [998], { reload: 1 })
    set(m, TCER, 2)
    run(m, 0.0123455)
    expect(reg(m, COUNT[0])).toBe(345)
  })
  it("takes the clock TCCR chooses (BL616 reference manual 0.98, 13.4.1)", () => {
    const counts = [0, 1, 2, 3, 5].map((source) => {
      const m = idleChip()
      set(m, TCCR, 0x150 | source)
      set(m, TCER, 2)
      run(m, 0.125)
      return reg(m, COUNT[0])
    })
    expect(counts).toEqual([5e6, 4096, 128, 5e6, 0])
  })
  it("asks for the core only when enabled, until it is cleared (BL616 reference manual 0.98, 13.3.3)", () => {
    const m = microseconds(1, [3, 8])
    set(m, ENABLE[1], 2)
    set(m, TCER, 4)
    run(m, 6 * US)
    expect([reg(m, STATUS[1]), asks(m, IRQ_TIMER[1])]).toEqual([1, false])
    run(m, 5 * US)
    expect([reg(m, STATUS[1]), asks(m, IRQ_TIMER[1]), asks(m, IRQ_TIMER[0])]).toEqual([3, true, false])
    set(m, CLEAR[1], 2)
    expect([reg(m, STATUS[1]), asks(m, IRQ_TIMER[1])]).toEqual([1, false])
  })
  it("gives a pulse instead of a level where TILR says edge (BL616 reference manual 0.98, 13.4.27)", () => {
    const m = microseconds(0, [3])
    set(m, EDGE[0], 1)
    set(m, ENABLE[0], 1)
    set(m, TCER, 2)
    catchEdge(m, IRQ_TIMER[0])
    run(m, 10 * US)
    expect(asks(m, IRQ_TIMER[0])).toBe(true)
    put(m, 0xe0801000 + 4 * IRQ_TIMER[0], 0)
    expect([reg(m, STATUS[0]), asks(m, IRQ_TIMER[0])]).toEqual([1, false])
  })
  it("holds an aligned comparator back until an interrupt (BL616 reference manual 0.98, 13.4.26)", () => {
    const m = microseconds(0, [18], { reload: 1 })
    set(m, TCMR, 1 << 5)
    set(m, TCER, 2)
    run(m, 5.5 * US)
    set(m, MATCH[0], 8)
    run(m, 13 * US)
    expect(reg(m, COUNT[0])).toBe(18)
    run(m, 10 * US)
    expect(reg(m, COUNT[0])).toBe(8)
    run(m, 2 * US)
    expect(reg(m, COUNT[0])).toBe(0)
  })
  it("starts again after its count is cleared (BL616 reference manual 0.98, 13.4.25)", () => {
    const m = microseconds(0, [1000])
    set(m, TCER, 2)
    run(m, 20 * US)
    set(m, TCER, 2 | (1 << 5))
    run(m, 20 * US)
    expect(reg(m, COUNT[0])).toBe(0)
    set(m, TCER, 2)
    run(m, 7.5 * US)
    expect(reg(m, COUNT[0])).toBe(7)
  })
  it("counts a pin's pulses, two behind (Bouffalo SDK, timer_gpio_clock)", () => {
    const m = idleChip()
    selectPin(m, 1, 31)
    put(m, CLOCK_PINS, 0xd00 | (1 << 12))
    drivePin(m, 1, false)
    set(m, TCCR, 0x150 | PIN)
    set(m, TCMR, 2)
    set(m, TCER, 2)
    run(m, US)
    for (let n = 0; n < 50; n++) {
      drivePin(m, 1, true)
      run(m, US)
      drivePin(m, 1, false)
      run(m, US)
    }
    expect(reg(m, COUNT[0])).toBe(48)
  })
  it.each([["high", 200], ["low", 120]])("measures how long a pin is %s (BL616 reference manual 0.98, 13.3.1.3)", (active, width) => {
    const low = active === "low"
    const m = idleChip()
    selectPin(m, 3, 31)
    put(m, CLOCK_PINS, 0x700 | (3 << 12))
    drivePin(m, 3, false)
    set(m, TCCR, 0x150 | XTAL)
    set(m, TCMR, 2)
    set(m, GPIO, low ? 2 | (1 << 5) : 2)
    set(m, TCER, 2)
    run(m, US)
    drivePin(m, 3, true)
    run(m, 5 * US)
    drivePin(m, 3, false)
    run(m, 3 * US)
    if (low) drivePin(m, 3, true)
    expect(reg(m, GPIO) >>> 31).toBe(1)
    expect(reg(m, LATCH2) - reg(m, LATCH1)).toBe(width)
  })
})

describe("bl616 watchdog", () => {
  it("interrupts two counts after its value, unless it is fed (BL616 reference manual 0.98, fig. 13.4)", () => {
    const m = watchdog(6, false)
    run(m, 5.5 * US)
    expect(reg(m, WVR)).toBe(5)
    guarded(m, WCR, 1)
    run(m, 7.5 * US)
    expect([reg(m, WVR), asks(m, IRQ_WDT)]).toEqual([7, false])
    run(m, US)
    expect([reg(m, WVR), asks(m, IRQ_WDT)]).toEqual([8, true])
    guarded(m, WICR, 1)
    expect(asks(m, IRQ_WDT)).toBe(false)
  })
  it("resets the chip and says so afterwards (BL616 reference manual 0.98, 13.3.4 and 13.4.21)", () => {
    const m = watchdog(100, true)
    run(m, 101 * US)
    expect([m.resets, reg(m, WSR)]).toEqual([0, 0])
    run(m, 2 * US)
    expect([m.resets, reg(m, WSR), reg(m, WMER), m.resetReason]).toEqual([1, 1, 0, 2])
    guarded(m, WSR, 0)
    expect(reg(m, WSR)).toBe(0)
  })
  it("ignores a write without both keys before it (BL616 reference manual 0.98, 13.4.30 and 13.4.31)", () => {
    const m = watchdog(100, true)
    set(m, WMER, 0)
    set(m, WSAR, 0xeb10)
    set(m, WMER, 0)
    set(m, WFAR, 0xbaba)
    set(m, WMR, 5)
    expect([reg(m, WMER), reg(m, WMR)]).toEqual([3, 100])
    guarded(m, WMER, 0)
    set(m, WMR, 5)
    expect([reg(m, WMER), reg(m, WMR)]).toEqual([0, 100])
  })
})
