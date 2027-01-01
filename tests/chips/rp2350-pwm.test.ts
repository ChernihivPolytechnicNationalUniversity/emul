import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { drivePin, type Edge, edgesOf, idleChip, pllSys150, put, run, selectPin, SRAM, word } from "../lib/rp2350"

const PWM = 0x400a8000
const DMA = 0x50000000
const CSR = 0x00
const DIV = 0x04
const CTR = 0x08
const CC = 0x0c
const TOP = 0x10
const EN = 0xf0
const INTR = 0xf4
const INTE0 = 0xf8
const INTS0 = 0x100
const PHASE_CORRECT = 2
const INVERT_A = 4
const INVERT_B = 8
const GATED = 1 << 4
const RISING = 2 << 4
const FALLING = 3 << 4
const PH_RET = 1 << 6
const PH_ADV = 1 << 7
const DREQ_WRAP3 = 35
const MICROSECOND = 12 << 4

const slice = (n: number, at: number) => PWM + 20 * n + at
const counter = (m: Rp2350, n = 0) => word(m, slice(n, CTR))
const cycles = (m: Rp2350, count: number) => m.runUntil(m.timeAt(m.cycle + count))
const microseconds = (edges: Edge[], from: number) => edges.map((e) => Math.round((e.at - from) * 1e6))
const either = (a: number, b = 0) => a | (b << 16)

function slow(top: number, compare: number, control = 1) {
  const m = idleChip()
  selectPin(m, 0, 4)
  selectPin(m, 1, 4)
  put(m, slice(0, DIV), MICROSECOND)
  put(m, slice(0, TOP), top)
  put(m, slice(0, CC), compare)
  const a = edgesOf(m, 0)
  const b = edgesOf(m, 1)
  const from = m.time
  put(m, slice(0, CSR), control)
  return { m, a, b, from }
}
function counting(mode: number, divider: number) {
  const m = idleChip()
  selectPin(m, 1, 4)
  drivePin(m, 1, false)
  put(m, slice(0, DIV), divider << 4)
  put(m, slice(0, CSR), 1 | mode)
  return m
}
function pulses(m: Rp2350, count: number) {
  for (let n = 0; n < count; n++) {
    drivePin(m, 1, true)
    run(m, 1e-6)
    drivePin(m, 1, false)
    run(m, 1e-6)
  }
}

const LIMIT = 20000

function guarded(m: Rp2350) {
  const redraw = m.pwm.onOutput
  let calls = 0
  m.pwm.onOutput = (n) => {
    if (++calls > LIMIT) throw new Error("the slice asks for an event at the same moment without end")
    redraw(n)
  }
}

describe("rp2350 pwm", () => {
  it("keeps running when its count is above TOP, and finds the new period (§12.5.2.1)", () => {
    const changes: Record<string, (m: Rp2350) => void> = {
      "TOP lowered while stopped": (m) => {
        put(m, slice(0, CSR), 0)
        put(m, slice(0, TOP), 99)
        put(m, slice(0, CSR), 1)
      },
      "CTR written above TOP": (m) => {
        put(m, slice(0, CTR), 20000)
        put(m, slice(0, TOP), 99)
      },
      "phase-correct mode left on the way down": (m) => {
        put(m, slice(0, CSR), 1 | PHASE_CORRECT)
        run(m, 12e-3)
        put(m, slice(0, CSR), 1)
        put(m, slice(0, TOP), 99)
      },
    }
    const periods = Object.entries(changes).map(([name, change]) => {
      const { m, a } = slow(9999, 25)
      run(m, 5e-3)
      guarded(m)
      try {
        change(m)
        run(m, 70e-3)
      } catch (e) {
        return `${name}: ${(e as Error).message}`
      }
      const rises = a.filter((e) => e.level).slice(-2)
      return `${name}: ${Math.round((rises[1].at - rises[0].at) * 1e6)}`
    })
    expect(periods).toEqual(Object.keys(changes).map((name) => `${name}: 100`))
  })

  it("is high for CC of every TOP + 1 counts on each output (RP2350 datasheet, §12.5.2.1)", () => {
    const { m, a, b, from } = slow(99, either(25, 75))
    run(m, 210e-6)
    expect(microseconds(a, from)).toEqual([25, 100, 125, 200])
    expect(microseconds(b, from)).toEqual([75, 100, 175, 200])
  })

  it("stays low for CC = 0 and high for CC = TOP + 1, with no glitch (§12.5.2.2)", () => {
    const { m, a, b } = slow(99, either(0, 100))
    run(m, 5e-4)
    expect([a, b]).toEqual([[], []])
    expect([m.gpio.drive[0], m.gpio.drive[1]]).toEqual(["low", "high"])
  })

  it("takes new CC and TOP when the counter wraps (§12.5.2.3)", () => {
    const { m, a, from } = slow(99, 25)
    run(m, 110e-6)
    put(m, slice(0, CC), 75)
    put(m, slice(0, TOP), 199)
    run(m, 300e-6)
    expect(microseconds(a, from)).toEqual([25, 100, 125, 200, 275, 400])
  })

  it("centres the pulse on the turn and halves the rate in phase-correct mode (§12.5.2.1)", () => {
    const { m, a, from } = slow(99, 25, 1 | PHASE_CORRECT)
    run(m, 150.5e-6)
    expect(counter(m)).toBe(49)
    expect(word(m, PWM + INTR)).toBe(0)
    run(m, 100e-6)
    expect(word(m, PWM + INTR)).toBe(1)
    run(m, 180e-6)
    expect(microseconds(a, from)).toEqual([25, 175, 225, 375, 425])
  })

  it("inverts either output (table 1185)", () => {
    const { m, a, b, from } = slow(99, either(25, 25), 1 | INVERT_A)
    run(m, 90e-6)
    expect([a, b].map((e) => e.map((x) => x.level))).toEqual([[false, true], [false]])
    expect(microseconds(a, from)[1]).toBe(25)
    put(m, slice(0, CSR), 1 | INVERT_B)
    expect([m.gpio.drive[0], m.gpio.drive[1]]).toEqual(["low", "high"])
  })

  it("divides by 1 to 256 in sixteenths (§12.5.2.4)", () => {
    const counted = (divider: number, wait: number) => {
      const m = idleChip()
      put(m, slice(0, DIV), divider)
      put(m, slice(0, CSR), 1)
      cycles(m, wait)
      return counter(m)
    }
    expect(counted(16, 1000)).toBe(1000)
    expect(counted((2 << 4) | 8, 1000)).toBe(400)
    expect(counted((255 << 4) | 15, 256 * 30)).toBe(30)
    expect(counted(0, 256 * 30 + 9)).toBe(30)
  })

  it("moves the count by one with PH_ADV and PH_RET (§12.5.2.8)", () => {
    const m = idleChip()
    put(m, slice(0, DIV), 100 << 4)
    put(m, slice(0, CSR), 1)
    cycles(m, 1050)
    put(m, slice(0, CSR), 1 | PH_ADV)
    cycles(m, 1000)
    expect(counter(m)).toBe(21)
    put(m, slice(0, CSR), 1 | PH_RET)
    cycles(m, 1000)
    expect(counter(m)).toBe(30)
    expect(word(m, slice(0, CSR))).toBe(1)
  })

  it("keeps the count's pace while CSR is rewritten as it is (§12.5.2.4)", () => {
    const m = idleChip()
    put(m, slice(0, DIV), 100 << 4)
    put(m, slice(0, CSR), 1)
    for (let n = 0; n < 50; n++) {
      cycles(m, 90)
      put(m, slice(0, CSR), 1)
    }
    expect(counter(m)).toBe(45)
  })

  it("counts edges on B, or time while B is high, through the divider (§12.5.2.5)", () => {
    const rising = counting(RISING, 2)
    pulses(rising, 10)
    expect(counter(rising)).toBe(5)
    const falling = counting(FALLING, 1)
    pulses(falling, 7)
    expect(counter(falling)).toBe(7)
    const gated = counting(GATED, 4)
    drivePin(gated, 1, true)
    run(gated, 100e-6)
    drivePin(gated, 1, false)
    run(gated, 300e-6)
    expect(Math.abs(counter(gated) - 300)).toBeLessThanOrEqual(1)
  })

  it("starts slices together through EN, in step (§12.5.2.8)", () => {
    const m = idleChip()
    for (const n of [1, 9]) put(m, slice(n, DIV), 3 << 4)
    put(m, PWM + EN, (1 << 1) | (1 << 9))
    cycles(m, 3001)
    expect([counter(m, 1), counter(m, 9), counter(m, 2)]).toEqual([1000, 1000, 0])
    expect(word(m, slice(9, CSR))).toBe(1)
  })

  it("flags a wrap, cleared by a one, for the lines that enable it (§12.5.2.7)", () => {
    const { m } = slow(99, 10)
    put(m, PWM + INTE0, 1)
    run(m, 99e-6)
    expect(word(m, PWM + INTS0)).toBe(0)
    run(m, 2e-6)
    expect(word(m, PWM + INTS0)).toBe(1)
    put(m, PWM + INTR, 1)
    expect(word(m, PWM + INTS0)).toBe(0)
  })

  it("asks the DMA for one word at each wrap (§12.5.2.7)", () => {
    const m = idleChip()
    put(m, slice(3, DIV), MICROSECOND)
    put(m, slice(3, TOP), 9)
    for (let n = 0; n < 20; n++) put(m, SRAM + 4 * n, n + 1)
    put(m, DMA, SRAM)
    put(m, DMA + 4, slice(3, CC))
    put(m, DMA + 8, 20)
    put(m, DMA + 12, 1 | (2 << 2) | (1 << 4) | (DREQ_WRAP3 << 17))
    put(m, slice(3, CSR), 1)
    run(m, 105e-6)
    expect(word(m, slice(3, CC))).toBe(10)
  })

  it("tells the exact duty of an output too fast to follow, with its limits and inversion", () => {
    const m = idleChip()
    pllSys150(m)
    selectPin(m, 0, 4)
    put(m, slice(0, TOP), 999)
    const duty = (compare: number, control = 1) => {
      put(m, slice(0, CSR), 0)
      put(m, slice(0, CTR), 0)
      put(m, slice(0, CC), compare)
      put(m, slice(0, CSR), control)
      run(m, 1e-4)
      return m.averageOf(0)
    }
    expect(duty(333)).toBeCloseTo(0.333, 12)
    expect(duty(0)).toBe(0)
    expect(duty(1000)).toBe(1)
    expect(duty(5000)).toBe(1)
    expect(duty(250, 1 | INVERT_A | PHASE_CORRECT)).toBeCloseTo(0.75, 12)
    put(m, slice(0, DIV), 100 << 4)
    expect(duty(250)).toBeNull()
  })
})
