import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { drivePin, IO, idleChip, put, run, selectPin, SRAM, TIMER0, word, XOSC } from "../lib/rp2350"

const POWMAN = 0x40100000
const KEY = 0x5afe0000
const BADPASSWD = 0x00
const STATE = 0x38
const SET_TIME = 0x6c
const TIME_LOW = 0x74
const ALARM_TIME = 0x84
const TIMER = 0x88
const PWRUP0 = 0x8c
const LAST_PWRUP = 0xa0
const SCRATCH = 0xb0
const INTE = 0xe4
const INTS = 0xec
const RUN = 2
const CLEAR = 4
const ALARM_ENAB = 1 << 4
const PWRUP_ON_ALARM = 1 << 5
const ALARM = 1 << 6
const USE_XOSC = 1 << 9
const CORE_OFF = 8
const WAKE_ENABLE = 1 << 6
const HIGH = 1 << 7
const EDGE = 1 << 8
const WATCHDOG_SCRATCH = 0x400d800c
const DORMANT = 0x636f6d61

const reg = (m: Rp2350, at: number) => word(m, POWMAN + at)
const set = (m: Rp2350, at: number, v: number) => put(m, POWMAN + at, KEY | v)
const request = (m: Rp2350, state: number) => set(m, STATE, state << 4)
function nap(m: Rp2350, state: number, milliseconds: number) {
  set(m, TIMER, RUN | USE_XOSC)
  set(m, ALARM_TIME, milliseconds)
  set(m, TIMER, RUN | ALARM_ENAB | PWRUP_ON_ALARM)
  request(m, state)
  run(m, milliseconds / 2000)
  const asleep = m.powerMode
  run(m, milliseconds / 2000 + 10e-3)
  return asleep
}

describe("rp2350 always-on timer", () => {
  it("counts milliseconds from the time it was set to (RP2350 datasheet, §12.10.3)", () => {
    const m = idleChip()
    set(m, SET_TIME, 1000)
    set(m, TIMER, RUN | USE_XOSC)
    run(m, 0.1)
    expect(Math.abs(reg(m, TIME_LOW) - 1100)).toBeLessThanOrEqual(1)
    set(m, TIMER, RUN | CLEAR)
    run(m, 0.01)
    expect(Math.abs(reg(m, TIME_LOW) - 10)).toBeLessThanOrEqual(1)
  })

  it("loads SET_TIME again each time it is started (§12.10.3)", () => {
    const m = idleChip()
    set(m, SET_TIME, 1000)
    set(m, TIMER, RUN | USE_XOSC)
    run(m, 0.1)
    set(m, TIMER, 0)
    set(m, TIMER, RUN)
    expect(Math.abs(reg(m, TIME_LOW) - 1000)).toBeLessThanOrEqual(1)
  })

  it("ignores a write without the key and says so (§6.4)", () => {
    const m = idleChip()
    put(m, POWMAN + SET_TIME, 5)
    expect([reg(m, SET_TIME), reg(m, BADPASSWD)]).toEqual([0, 1])
  })

  it("interrupts at the alarm, until the flag is cleared (§12.10.4)", () => {
    const m = idleChip()
    set(m, TIMER, RUN | USE_XOSC)
    set(m, ALARM_TIME, 50)
    put(m, POWMAN + INTE, 2)
    set(m, TIMER, RUN | ALARM_ENAB)
    run(m, 48e-3)
    expect(reg(m, INTS)).toBe(0)
    run(m, 3e-3)
    expect(reg(m, INTS)).toBe(2)
    set(m, TIMER, RUN | ALARM)
    expect(reg(m, INTS)).toBe(0)
  })
})

describe("rp2350 power states", () => {
  it("keeps in P1 the memories the state names and the scratch registers (§6.2.2, tables 507 and 550)", () => {
    const kept = [0, 1, 2, 3].map((memories) => {
      const m = idleChip()
      put(m, SRAM + 0x100, 1)
      put(m, SRAM + 0x40100, 1)
      put(m, POWMAN + SCRATCH, 0xabc)
      expect(nap(m, CORE_OFF | memories, 30)).toBe("off")
      expect([m.powerMode, m.resets, reg(m, SCRATCH), reg(m, LAST_PWRUP)]).toEqual(["sleep", 1, 0xabc, 1 << 6])
      return [word(m, SRAM + 0x100), word(m, SRAM + 0x40100)]
    })
    expect(kept).toEqual([[1, 1], [1, 0], [0, 1], [0, 0]])
  })

  it("loses the watchdog's scratch registers with the core (§7.3.1)", () => {
    const m = idleChip()
    put(m, WATCHDOG_SCRATCH, 0x77)
    nap(m, CORE_OFF, 30)
    expect([m.resets, word(m, WATCHDOG_SCRATCH)]).toEqual([1, 0])
  })

  it("refuses to power a memory up and the core down at once (§6.2.3, table 508)", () => {
    const m = idleChip()
    request(m, 1)
    request(m, CORE_OFF)
    expect(reg(m, STATE) & (1 << 10)).toBe(1 << 10)
    run(m, 1e-3)
    expect(m.powerMode).not.toBe("off")
  })

  it("turns the cache's power off with the core's and not alone (§6.2.3, STATE)", () => {
    const CACHE_OFF = 4
    const m = idleChip()
    request(m, CACHE_OFF)
    expect(reg(m, STATE) & (1 << 10)).toBe(1 << 10)
    request(m, CORE_OFF | CACHE_OFF)
    run(m, 1e-3)
    expect(m.powerMode).toBe("off")
  })

  it("wakes by a level or an edge on a pin (§6.2.3.2)", () => {
    for (const [mode, high] of [[HIGH, true], [HIGH | EDGE, true], [0, false], [EDGE, false]] as const) {
      const m = idleChip()
      selectPin(m, 5, 5)
      drivePin(m, 5, !high)
      run(m, 1e-4)
      set(m, PWRUP0, 5 | WAKE_ENABLE | mode)
      request(m, CORE_OFF)
      run(m, 10e-3)
      expect(m.powerMode, `mode ${mode}`).toBe("off")
      drivePin(m, 5, high)
      run(m, 10e-3)
      expect([m.powerMode, m.resets, reg(m, LAST_PWRUP)], `mode ${mode}`).toEqual(["sleep", 1, 2])
    }
  })

  it("stops the clocks when dormant and goes on where it was after an edge (§6.5.3)", () => {
    const m = idleChip()
    selectPin(m, 7, 5)
    drivePin(m, 7, false)
    run(m, 1e-4)
    put(m, IO + 0x2d8, 8 << 28)
    const before = word(m, TIMER0 + 0x28)
    put(m, XOSC + 8, DORMANT)
    run(m, 5e-3)
    expect(m.powerMode).toBe("dormant")
    drivePin(m, 7, true)
    run(m, 1e-3)
    expect([m.powerMode, m.resets]).toEqual(["sleep", 0])
    expect(Math.abs(word(m, TIMER0 + 0x28) - before - 1000)).toBeLessThanOrEqual(2)
  })
})
