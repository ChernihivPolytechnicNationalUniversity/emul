import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, type Edge, edgesOf, idleChip, levelOf, put, run, selectPin, word } from "../lib/bl616"

const PWM = 0x2000a400
const INT_CONFIG = 0x00
const CONFIG0 = 0x40
const CONFIG1 = 0x44
const PERIOD = 0x48
const DEAD_TIME = 0x4c
const THRESHOLDS = 0x50
const STATUS = 0x60
const MASK = 0x64
const CLEAR = 0x68
const ENABLE = 0x6c
const PAIRS = 0x200001c0
const FUNCTION = 16
const IRQ = 49
const STOP = 1 << 27
const GRACEFUL = 1 << 28
const STOPPED = 1 << 29
const STOP_ON_REPEAT = 1 << 19
const BRAKE = 1 << 24
const NO_TRIGGER = 15 << 20
const RUN = NO_TRIGGER | GRACEFUL
const POSITIVE = 1
/** Both outputs of channel 0 on, the complement idle at 1 as after reset. */
const BOTH = 13
const ACTIVE_HIGH = 0xff0000
const US = 1e-6

const reg = (m: Bl616, at: number) => word(m, PWM + at)
const set = (m: Bl616, at: number, v: number) => put(m, PWM + at, v)
const span = (low: number, high: number) => low | (high << 16)
const at = (edges: Edge[], from: number) => edges.map((e) => [Math.round((e.at - from) / US), e.level])

/** Channel 0 as pairs on pins 0 and 1, counting microseconds of the crystal. */
function pair({ period = 100, low = 10, high = 60, outputs = ACTIVE_HIGH | BOTH, dead = 0, control = 0, div = 40, repeats = 0 } = {}) {
  const m = idleChip()
  put(m, PAIRS, 1)
  selectPin(m, 0, FUNCTION)
  selectPin(m, 1, FUNCTION)
  set(m, CONFIG1, outputs)
  set(m, PERIOD, span(period, repeats))
  set(m, THRESHOLDS, span(low, high))
  set(m, DEAD_TIME, dead)
  const p = edgesOf(m, 0)
  const n = edgesOf(m, 1)
  const from = m.time
  set(m, CONFIG0, RUN | control | div)
  return { m, p, n, from }
}

describe("bl616 pwm", () => {
  it("is 1 between its thresholds, and its complement outside them (BL616 reference manual 0.98, fig. 12.1)", () => {
    const { m, p, n, from } = pair()
    run(m, 165 * US)
    expect(at(p, from)).toEqual([[10, true], [60, false], [110, true], [160, false]])
    expect(at(n, from)).toEqual([[10, false], [60, true], [110, false], [160, true]])
  })
  it("turns each pin over with its own polarity bit (BL616 reference manual 0.98, 12.3.2)", () => {
    const { m, p, n, from } = pair({ outputs: BOTH | (1 << 17) })
    run(m, 65 * US)
    expect(at(p, from)).toEqual([[10, false], [60, true]])
    expect(at(n, from)).toEqual([[10, false], [60, true]])
  })
  it.each([[5, 5], [127, 127], [0x81, 130], [0xc3, 280], [0xe1, 528]])("dead time code %i delays each rise by %i counts (BL616 reference manual 0.98, table 12.2)", (dead, counts) => {
    const { m, p, n, from } = pair({ period: 2000, low: 100, high: 1100, dead })
    run(m, 2150 * US)
    expect(at(p, from).slice(0, 2)).toEqual([[100 + counts, true], [1100, false]])
    expect(at(n, from).slice(0, 3)).toEqual([[100, false], [1100 + counts, true], [2100, false]])
  })
  it("a pulse shorter than its dead time never comes (BL616 reference manual 0.98, 12.3.5)", () => {
    const { m, p, from } = pair({ low: 10, high: 20, dead: 12 })
    run(m, 250 * US)
    expect(at(p, from)).toEqual([])
  })
  it("stays put where the thresholds cover the whole period or none of it (BL616 reference manual 0.98, 12.3.3)", () => {
    const levels = [[0, 100], [0, 0], [100, 100]].map(([low, high]) => {
      const { m } = pair({ low, high })
      run(m, 250 * US)
      return [levelOf(m, 0), levelOf(m, 1)]
    })
    expect(levels).toEqual([["high", "low"], ["low", "high"], ["low", "high"]])
  })
  it("a channel that is off rests in its idle state (BL616 reference manual 0.98, 12.3.3)", () => {
    const { m } = pair({ outputs: ACTIVE_HIGH | 2 })
    run(m, 30 * US)
    expect([levelOf(m, 0), levelOf(m, 1)]).toEqual(["high", "low"])
  })
  it("the brake puts the preset levels out without an interrupt (BL616 reference manual 0.98, 12.3.4)", () => {
    const { m } = pair({ outputs: ACTIVE_HIGH | BOTH | (1 << 25) })
    set(m, MASK, 0)
    set(m, CLEAR, 0x7ff)
    run(m, 30 * US)
    const before = reg(m, STATUS)
    set(m, CONFIG0, RUN | BRAKE | 40)
    expect([levelOf(m, 0), levelOf(m, 1), reg(m, STATUS)]).toEqual(["low", "high", before])
    set(m, CONFIG0, RUN | 40)
    expect([levelOf(m, 0), levelOf(m, 1)]).toEqual(["high", "low"])
  })
  it("counts the clock it is given through its divider (BL616 reference manual 0.98, table 12.1)", () => {
    const periods = [[0, 40], [1, 80], [2, 0], [0, 1]].map(([source, div]) => {
      const { m, p } = pair({ period: 1000, low: 100, high: 500, control: source << 30, div })
      m.hear(1)
      run(m, 0.07)
      const rises = p.filter((e) => e.level)
      return (rises[1].at - rises[0].at) / US
    })
    const expected = [1000, 2000, 1e9 / 32768, 25]
    periods.forEach((v, n) => expect(v / expected[n]).toBeCloseTo(1, 5))
  })
  it("carries channel n on every fourth pin, or in pairs on every eighth (BL616 reference manual 0.98, chapter 4)", () => {
    const pins = [0, 1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 17, 20, 21, 22, 27, 28, 29, 30]
    const m = idleChip()
    pins.forEach((p) => selectPin(m, p, FUNCTION))
    const highs = (outputs: number) => {
      set(m, CONFIG1, ACTIVE_HIGH | outputs)
      return pins.filter((p) => levelOf(m, p) === "high")
    }
    expect([2, 0x20, 0x200, 0x2000].map(highs)).toEqual([[0, 12, 16, 20, 28], [1, 13, 17, 21, 29], [2, 10, 14, 22, 30], [3, 11, 15, 27]])
    put(m, PAIRS, 1)
    expect([2, 8, 0x20, 0x80, 0x200, 0x800, 0x2000, 0x8000].map(highs)).toEqual([[0, 16], [1, 17], [2, 10], [3, 11, 27], [12, 20, 28], [13, 21, 29], [14, 22, 30], [15]])
  })
  it("marks a threshold when the count meets it (BL616 reference manual 0.98, 12.3.7)", () => {
    const { m } = pair()
    set(m, THRESHOLDS + 4, span(200, 300))
    set(m, THRESHOLDS + 8, span(200, 300))
    set(m, THRESHOLDS + 12, span(200, 300))
    set(m, CLEAR, 0x7ff)
    const seen = [9.5, 1, 49, 1, 39, 1].map((us) => {
      run(m, us * US)
      return reg(m, STATUS)
    })
    expect(seen).toEqual([0, 1, 1, 3, 3, 0x103])
  })
  it("interrupts for what is both enabled and unmasked (BL616 reference manual 0.98, 12.4.11 and 12.4.13)", () => {
    const { m } = pair()
    run(m, 20 * US)
    expect([asks(m, IRQ), reg(m, INT_CONFIG)]).toEqual([false, 0])
    set(m, INT_CONFIG, 1 << 8)
    set(m, MASK, 0x7ff & ~2)
    set(m, ENABLE, 2)
    run(m, 35 * US)
    expect(asks(m, IRQ)).toBe(false)
    run(m, 10 * US)
    expect([asks(m, IRQ), reg(m, INT_CONFIG)]).toEqual([true, 1])
    set(m, CLEAR, 2)
    expect(asks(m, IRQ)).toBe(false)
  })
  it("stops after the periods it is told to count, and goes on once that is cleared (BL616 reference manual 0.98, 12.4.2)", () => {
    const { m, p } = pair({ repeats: 3, control: STOP_ON_REPEAT })
    run(m, 299.5 * US)
    expect(reg(m, STATUS) & 0x400).toBe(0)
    run(m, 700 * US)
    expect([p.filter((e) => e.level).length, reg(m, STATUS) & 0x400, reg(m, CONFIG0) & STOPPED]).toEqual([3, 0x400, STOPPED])
    set(m, CLEAR, 0x400)
    expect(reg(m, CONFIG0) & STOPPED).toBe(0)
    run(m, 1000 * US)
    expect(p.filter((e) => e.level)).toHaveLength(6)
  })
  it.each([[GRACEFUL, [[10, true], [60, false]], 0], [0, [[10, true], [30, false]], STOPPED]])("stop mode %i ends the period or cuts it (BL616 reference manual 0.98, 12.4.2)", (mode, edges, stopped) => {
    const { m, p, from } = pair()
    run(m, 30 * US)
    set(m, CONFIG0, NO_TRIGGER | mode | STOP | 40)
    expect(reg(m, CONFIG0) & STOPPED).toBe(stopped)
    run(m, 300 * US)
    expect(at(p, from)).toEqual(edges)
    expect(reg(m, CONFIG0) & STOPPED).toBe(STOPPED)
  })
  it("gives a fast output as a share, and its edges to whoever needs them", () => {
    const { m, p } = pair({ low: 10, high: 60, dead: 20, div: 1 })
    run(m, 10 * US)
    expect([m.averageOf(0), m.averageOf(1), m.averageOf(2)]).toEqual([0.3, 0.3, null])
    const quiet = p.length
    m.hear(1)
    run(m, 25 * US)
    expect([m.averageOf(0), m.averageOf(1)]).toEqual([null, 0.3])
    expect(p.slice(quiet).filter((e) => e.level)).toHaveLength(10)
  })
  it("starts with the outputs off and the counter stopped (Bouffalo SDK, bflb_pwm_v2_deinit)", () => {
    const m = idleChip()
    expect([CONFIG0, CONFIG1, PERIOD, THRESHOLDS + 12].map((o) => reg(m, o))).toEqual([0x38f00000, 0x00ff8888, 0, 3])
    expect(reg(m, MASK) & reg(m, ENABLE) & 0x7ff).toBe(0x7ff)
    set(m, CONFIG1, ACTIVE_HIGH | POSITIVE)
    expect(reg(m, CONFIG1)).toBe(ACTIVE_HIGH | POSITIVE)
  })
})
