import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { crystal, idleChip, put, run, SRAM, started, T0, T1, word } from "../lib/rp2350"

const WATCHDOG = 0x400d8000
const PSM_WDSEL = 0x40018008
const RESETS_WDSEL = 0x40020004
const CTRL = 0x00
const LOAD = 0x04
const REASON = 0x08
const SCRATCH = 0x0c
const ENABLE = 1 << 30
const TRIGGER = 1 << 31
const TIMER = 1
const FORCE = 2
const EVERYTHING = 0x1ffffff
const REBOOT = 0x20
const MARK = SRAM + 0x400

const reg = (m: Rp2350, at: number) => word(m, WATCHDOG + at)
function watched() {
  const m = idleChip()
  put(m, PSM_WDSEL, EVERYTHING)
  return m
}

describe("rp2350 watchdog", () => {
  it("resets the chip LOAD microseconds after the last feed (RP2350 datasheet, §12.9.3)", () => {
    const m = watched()
    put(m, WATCHDOG + LOAD, 1000)
    put(m, WATCHDOG + CTRL, ENABLE)
    for (let n = 0; n < 5; n++) {
      run(m, 900e-6)
      put(m, WATCHDOG + LOAD, 1000)
    }
    run(m, 995e-6)
    expect([m.resets, reg(m, REASON)]).toEqual([0, 0])
    expect(Math.abs((reg(m, CTRL) & 0xffffff) - 5)).toBeLessThanOrEqual(1)
    run(m, 10e-6)
    expect([m.resets, reg(m, REASON)]).toEqual([1, TIMER])
  })

  it("holds its count while it is not enabled (table 1359)", () => {
    const m = watched()
    put(m, WATCHDOG + LOAD, 1000)
    run(m, 2e-3)
    expect(reg(m, CTRL) & 0xffffff).toBe(1000)
    put(m, WATCHDOG + CTRL, ENABLE)
    run(m, 300e-6)
    put(m, WATCHDOG + CTRL, 0)
    run(m, 5e-3)
    expect(Math.abs((reg(m, CTRL) & 0xffffff) - 700)).toBeLessThanOrEqual(1)
    expect(m.resets).toBe(0)
  })

  it("resets at once by TRIGGER, and is off afterwards (table 1359 and table 1361)", () => {
    const m = watched()
    put(m, WATCHDOG + CTRL, TRIGGER)
    run(m, 10e-3)
    expect([m.resets, reg(m, REASON)]).toEqual([1, FORCE])
    expect(reg(m, CTRL)).toBe(7 << 24)
    run(m, 0.1)
    expect(m.resets).toBe(1)
  })

  it("leaves its scratch registers and the memory as they were (§12.9.5)", () => {
    const m = watched()
    for (let n = 0; n < 8; n++) put(m, WATCHDOG + SCRATCH + 4 * n, 0x100 + n)
    put(m, MARK, 77)
    put(m, WATCHDOG + CTRL, TRIGGER)
    run(m, 10e-3)
    expect(Array.from({ length: 8 }, (_, n) => reg(m, SCRATCH + 4 * n))).toEqual([0x100, 0x101, 0x102, 0x103, 0x104, 0x105, 0x106, 0x107])
    expect(word(m, MARK)).toBe(77)
  })

  it("resets nothing when no block is chosen for it (§12.9.4)", () => {
    const m = idleChip()
    put(m, PSM_WDSEL, 0)
    put(m, RESETS_WDSEL, 0)
    put(m, WATCHDOG + LOAD, 100)
    put(m, WATCHDOG + CTRL, ENABLE)
    run(m, 1e-3)
    expect(m.resets).toBe(0)
  })

  it("starts the code its scratch registers point to after the reset, once (§5.2.4)", () => {
    const m = started((a) => {
      a.label("wait")
      a.wfi()
      a.j("wait")
      while (a.words.length < REBOOT / 4) a.wfi()
      a.label("again")
      a.li(T0, MARK)
      a.lw(T1, 0, T0)
      a.addi(T1, T1, 1)
      a.sw(T1, 0, T0)
      a.j("wait")
    })
    crystal(m)
    const magic = 0xb007c0d3
    const entry = 0x10000000 + REBOOT
    put(m, PSM_WDSEL, EVERYTHING)
    ;[magic, entry ^ -magic, SRAM + 0x8000, entry].forEach((v, n) => put(m, WATCHDOG + SCRATCH + 4 * (4 + n), v))
    put(m, WATCHDOG + CTRL, TRIGGER)
    run(m, 20e-3)
    expect(word(m, MARK)).toBe(1)
    put(m, WATCHDOG + CTRL, TRIGGER)
    run(m, 20e-3)
    expect([m.resets, word(m, MARK)]).toEqual([2, 1])
  })
})
