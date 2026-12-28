import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { parsePad } from "@/mcu/stm32f429"
import { WiredCore, type Edge } from "../lib/wired-core"

const US = 1e-6
/** The benches run from the 16 MHz HSI, timers undivided. */
const TICK = 1 / 16e6

describe("STM32F746 timer kernel clocks", () => {
  const risingAfterStart = (edges: { time: number; level: boolean }[]) => edges.filter((e) => e.level).map((e) => e.time).slice(1)
  const meanPeriod = (times: number[]) => (times[times.length - 1] - times[0]) / (times.length - 1)
  it("run at twice PCLK when the APB prescaler is not 1: 108 and 216 MHz at a 216 MHz SYSCLK", () => {
    const core = new WiredCore("lab2-variants.elf", { watch: ["PD12"] })
    core.until(() => core.word("lab2", 1) === 1, 0.05)
    expect(core.mcu.clocks).toMatchObject({ sysclk: 216e6, hclk: 216e6, pclk1: 54e6, timclk1: 108e6, pclk2: 108e6, timclk2: 216e6, source: "PLL" })
    core.run(0.05)
    expect(meanPeriod(risingAfterStart(core.edges("PD12"))), "TIM4: (17 + 1) × (59 999 + 1) / 108 MHz").toBeNearRel(0.01, 1e-9)
  })

  it("run at PCLK when it is 1: 50 MHz everywhere puts TIM4 at 49.95 Hz", () => {
    const core = new WiredCore("lab2-f746.elf", { watch: ["PD12"] })
    core.run(0.15)
    expect(core.mcu.clocks).toMatchObject({ sysclk: 50e6, hclk: 50e6, pclk1: 50e6, timclk1: 50e6, pclk2: 50e6, timclk2: 50e6, source: "PLL" })
    expect(meanPeriod(risingAfterStart(core.edges("PD12"))), "(999 + 1) × (1000 + 1) / 50 MHz").toBeNearRel((1000 * 1001) / 50e6, 1e-9)
  })
})

describe("STM32F746 TIM1 dead time and break", () => {
  const PERIOD = 1600 * TICK
  const HIGH = 400 * TICK
  const DEAD_TIME = 32 * TICK
  const BREAK_FILTER = 8 * TICK
  const MOE = 1 << 15
  let core: WiredCore
  const bdtr = () => core.timer("TIM1").read("BDTR")
  const breaks = () => core.word("advanced_bench", 1)
  const after = (edges: Edge[], t: number, level: boolean) => edges.find((e) => e.time > t && e.level === level)!.time
  let firstUpdate = 0
  const nextUpdate = (from: number) => firstUpdate + Math.ceil((from - firstUpdate) / PERIOD) * PERIOD

  beforeEach(() => {
    core = new WiredCore("timers-advanced.elf", { watch: ["PE9", "PE8", "PE11"] })
    core.until(() => core.word("advanced_bench") === 1, 0.01)
    core.run(10 * PERIOD)
    firstUpdate = core.edges("PE8").filter((e) => !e.level)[1].time
  })

  it("delays each output's rising edge by the dead time on CH1/CH1N (DTG = 32 → 2 µs at 16 MHz)", () => {
    const p = core.edges("PE9")
    const n = core.edges("PE8")
    const update = n.filter((e) => !e.level)[3].time
    expect(after(p, update, true) - update).toBeNear(DEAD_TIME, TICK / 10)
    expect(after(p, update, false) - update).toBeNear(HIGH, TICK / 10)
    expect(after(n, update + HIGH, true) - update).toBeNear(HIGH + DEAD_TIME, TICK / 10)
    expect(n.filter((e) => !e.level)[4].time - update).toBeNear(PERIOD, TICK / 10)
  })

  it("keeps the dead time locked: DTG written after LOCK level 1 reads back unchanged", () => {
    expect(core.word("advanced_bench", 2)).toBe(32)
    expect(bdtr() & 0xff).toBe(32)
  })

  it("drives CH2N to its inactive level with only CC2E set and OSSR = 1, and CH2 without dead time", () => {
    expect(core.mcu.padDrive(parsePad("PE10")!)).toBe("low")
    const e = core.edges("PE11")
    const rise = e.filter((x) => x.level)[2].time
    expect(after(e, rise, false) - rise).toBeNear(HIGH, TICK / 10)
  })

  it("ignores a BKIN pulse shorter than the filter (BKF: fCK_INT, N = 8)", () => {
    const before = breaks()
    const at = core.time + 10 * US
    core.drive("PE15", true, at)
    core.drive("PE15", false, at + 5 * TICK)
    core.runUntil(at + 10 * US)
    expect(breaks()).toBe(before)
    expect(bdtr() & MOE).toBe(MOE)
  })

  it("puts the outputs at their idle levels on a break, and AOE restores MOE at the next update", () => {
    const before = breaks()
    const at = nextUpdate(core.time + 10 * US) + 50 * US
    core.drive("PE15", true, at)
    core.drive("PE15", false, at + 2 * US)
    core.runUntil(at + 10 * US)
    expect(breaks()).toBe(before + 1)
    const hit = at + BREAK_FILTER
    expect(after(core.edges("PE8"), at, false)).toBeNear(hit, 1.5 * TICK)
    expect(after(core.edges("PE9"), at, true)).toBeNear(hit + DEAD_TIME, 1.5 * TICK)
    expect(bdtr() & MOE, "MOE cleared").toBe(0)
    const resumed = nextUpdate(at)
    core.runUntil(resumed + PERIOD / 2)
    expect(bdtr() & MOE, "set again by AOE").toBe(MOE)
    expect(after(core.edges("PE9"), resumed, false)).toBeNear(resumed + HIGH, TICK)
  })

  it("on BKIN2 holds both outputs at their inactive levels instead of the idle ones", () => {
    const before = breaks()
    const at = nextUpdate(core.time + 10 * US) + 10 * US
    core.drive("PE6", true, at)
    core.runUntil(at + 20 * US)
    expect(breaks()).toBe(before + 1)
    expect(core.mcu.padDrive(parsePad("PE9")!)).toBe("low")
    expect(core.mcu.padDrive(parsePad("PE8")!)).toBe("low")
    core.drive("PE6", false, core.time + 1 * US)
    core.run(2 * PERIOD)
    expect(bdtr() & MOE).toBe(MOE)
  })
})

describe("STM32F746 input capture", () => {
  const ticks = (seconds: number) => Math.round(seconds / TICK)
  const FIELD = { ready: 0, widthPeriod: 1, widthHigh: 2, widthCount: 3, gapPeriod: 4, gapLow: 5, gapCount: 6, filteredCount: 7, filteredAt: 8, prescaledCount: 9, bothEdgesCount: 10, trcCount: 11, trcLast: 12, trcDelta: 13 } as const
  const FILTER_SAMPLES = 8
  let core: WiredCore
  const field = (name: keyof typeof FIELD) => core.word("capture_bench", FIELD[name])

  const square = (pad: string, start: number, period: number, high: number, count: number) => {
    for (let i = 0; i < count; i++) {
      core.drive(pad, true, start + i * period)
      core.drive(pad, false, start + i * period + high)
    }
    return start + count * period
  }

  beforeEach(() => {
    core = new WiredCore("timers-capture.elf")
    core.until(() => field("ready") === 1, 0.01)
  })

  it.each([
    { f: 1000, duty: 0.3 },
    { f: 2500, duty: 0.75 },
    { f: 37, duty: 0.01 },
  ])("measures period and width of $f Hz at $duty duty on one pad in PWM-input mode", ({ f, duty }) => {
    const period = 1 / f
    const before = field("widthCount")
    const end = square("PA15", core.time + 10 * US, period, period * duty, 4)
    core.runUntil(end + period / 2)
    expect(field("widthCount") - before, "a capture at every rising edge").toBe(4)
    expect(field("widthPeriod")).toBeNear(ticks(period), 1)
    expect(field("widthHigh")).toBeNear(ticks(period * duty), 1)
  })

  it("measures the gap with the edges swapped (TIM5 reset on the falling edge)", () => {
    const period = 2e-3
    const low = 1.2e-3
    const start = core.time + 10 * US
    core.drive("PH10", true, start)
    for (let i = 0; i < 4; i++) {
      core.drive("PH10", false, start + 0.8e-3 + i * period)
      core.drive("PH10", true, start + 0.8e-3 + low + i * period)
    }
    core.runUntil(start + 4 * period + 0.5e-3)
    expect(field("gapCount"), "a capture at every falling edge").toBe(4)
    expect(field("gapPeriod")).toBeNear(ticks(period), 1)
    expect(field("gapLow")).toBeNear(ticks(low), 1)
  })

  it("drops a pulse shorter than the input filter and captures a longer one N samples late", () => {
    const before = field("filteredCount")
    const glitch = core.time + 10 * US
    core.drive("PB4", true, glitch)
    core.drive("PB4", false, glitch + (FILTER_SAMPLES - 3) * TICK)
    core.runUntil(glitch + 10 * US)
    expect(field("filteredCount"), "a 5-tick glitch").toBe(before)
    const reference = core.timer("TIM3").read("CNT")
    const referenceAt = core.time
    const pulse = referenceAt + 10 * US
    core.drive("PB4", true, pulse)
    core.drive("PB4", false, pulse + (FILTER_SAMPLES + 2) * TICK)
    core.runUntil(pulse + 10 * US)
    expect(field("filteredCount"), "a 10-tick pulse").toBe(before + 1)
    const atEdge = (reference + (pulse - referenceAt) / TICK) % 65536
    expect(field("filteredAt") - atEdge).toBeGreaterThanOrEqual(FILTER_SAMPLES - 1.5)
    expect(field("filteredAt") - atEdge).toBeLessThanOrEqual(FILTER_SAMPLES + 0.5)
  })

  it("captures every 8th rising edge with IC1PSC = /8 (TIM4)", () => {
    const before = field("prescaledCount")
    const end = square("PD12", core.time + 10 * US, 4 * US, 2 * US, 16)
    core.runUntil(end + 10 * US)
    expect(field("prescaledCount") - before).toBe(2)
  })

  it("captures both edges with CC1P = CC1NP = 1 (TIM9)", () => {
    const before = field("bothEdgesCount")
    const end = square("PE5", core.time + 10 * US, 4 * US, 2 * US, 5)
    core.runUntil(end + 10 * US)
    expect(field("bothEdgesCount") - before).toBe(10)
  })

  it("captures TIM1's update events through TRC (TIM8 CC1S = 11, TS = ITR0): 1000 ticks apart", () => {
    core.run(1e-3)
    expect(field("trcCount")).toBeGreaterThan(10)
    expect(field("trcDelta")).toBe(1000)
  })
})

describe("STM32F746 encoder interface", () => {
  const ENCODERS = { TIM3: ["PB4", "PB5"], TIM4: ["PD12", "PD13"], TIM2: ["PA15", "PB3"], TIM8: ["PC6", "PC7"] } as const
  const FORWARD: [boolean, boolean][] = [
    [true, false],
    [true, true],
    [false, true],
    [false, false],
  ]
  const BACKWARD: [boolean, boolean][] = [
    [false, true],
    [true, true],
    [true, false],
    [false, false],
  ]
  const DIR = 1 << 4
  let core: WiredCore
  const cnt = (tim: string) => core.timer(tim).read("CNT")
  const signed = (value: number, bits: number) => (value >= 2 ** (bits - 1) ? value - 2 ** bits : value)

  const turn = (pads: readonly [string, string], cycles: number, forward: boolean) => {
    let t = core.time + 10 * US
    for (let i = 0; i < cycles; i++)
      for (const [a, b] of forward ? FORWARD : BACKWARD) {
        core.drive(pads[0], a, t)
        core.drive(pads[1], b, t + 0.5 * US)
        t += 2 * US
      }
    core.runUntil(t + 10 * US)
  }

  beforeEach(() => {
    core = new WiredCore("timers-encoder.elf")
    core.until(() => core.word("encoder_bench") === 1, 0.01)
  })

  it.each([
    { tim: "TIM3", mode: "3 (both inputs)", perCycle: 4, bits: 16 },
    { tim: "TIM4", mode: "1 (TI1 edges)", perCycle: 2, bits: 16 },
    { tim: "TIM2", mode: "2 (TI2 edges)", perCycle: 2, bits: 32 },
  ] as const)("$tim in encoder mode $mode counts $perCycle per cycle: 10 forward, 3 back", ({ tim, perCycle, bits }) => {
    turn(ENCODERS[tim], 10, true)
    expect(signed(cnt(tim), bits), "forward").toBe(10 * perCycle)
    expect(core.timer(tim).read("CR1") & DIR, "DIR up").toBe(0)
    turn(ENCODERS[tim], 3, false)
    expect(signed(cnt(tim), bits), "back").toBe(7 * perCycle)
    expect(core.timer(tim).read("CR1") & DIR, "DIR down").toBe(DIR)
  })

  it("wraps TIM8 between 0 and ARR = 99 both ways with an update each time", () => {
    turn(ENCODERS.TIM8, 30, true)
    expect(cnt("TIM8")).toBe(20)
    expect(core.word("encoder_bench", 1), "overflows").toBe(1)
    turn(ENCODERS.TIM8, 10, false)
    expect(cnt("TIM8")).toBe(80)
    expect(core.word("encoder_bench", 1), "and an underflow").toBe(2)
  })

  it("does not count while the shaft stands still", () => {
    const before = cnt("TIM3")
    core.run(1e-3)
    expect(cnt("TIM3")).toBe(before)
  })
})

describe("STM32F746 timers as masters", () => {
  const TICKS_PER_MS = 16000
  const core = new WiredCore("timers-master.elf")
  const cnt = (tim: string) => core.timer(tim).read("CNT")
  const events = new Map<string, number>()
  const tim8 = core.timer("TIM8").tim
  const forward = tim8.onEvent
  tim8.onEvent = (event) => {
    events.set(event, (events.get(event) ?? 0) + 1)
    forward(event)
  }

  const overOneMillisecond = (read: () => number) => {
    const before = read()
    core.run(1e-3)
    return read() - before
  }

  beforeAll(() => {
    core.until(() => core.word("master_bench") === 1, 0.01)
  })

  it("puts each EGR.UG on TRGO (MMS = reset): TIM3 counts TIM2's five software updates through ITR1", () => {
    expect(cnt("TIM3")).toBe(5)
  })

  it("puts each update on TRGO (MMS = update): TIM12 counts TIM4's 100-tick periods through ITR0", () => {
    expect(overOneMillisecond(() => cnt("TIM12"))).toBe(TICKS_PER_MS / 100)
  })

  it("puts a pulse on TRGO at each CC1 compare: TIM1 counts TIM5's 400-tick periods through ITR0", () => {
    expect(overOneMillisecond(() => cnt("TIM1"))).toBe(TICKS_PER_MS / 400)
  })

  it("gates TIM9 with TIM10's OC1REF (ITR2 = TIM10_OC): it counts the 25 % of the time the PWM is high", () => {
    expect(overOneMillisecond(() => cnt("TIM9"))).toBe(TICKS_PER_MS / 4)
  })

  it("gives one TRGO a period from OC2REF and two TRGO2 pulses from OC4REF's edges", () => {
    events.clear()
    core.run(1e-3)
    expect(events.get("TRGO")).toBe(TICKS_PER_MS / 1000)
    expect(events.get("TRGO2")).toBe((2 * TICKS_PER_MS) / 1000)
  })

  it("reports what it does not model in the inspector: DMA burst, OCxM ≥ 8, the TIM2 ITR1 remap", () => {
    expect([...core.mcu.unmodelled.features.keys()]).toEqual(
      expect.arrayContaining(["TIM13 DMA burst (DCR/DMAR)", "TIM13 retriggerable one-pulse, combined or asymmetric PWM (OCxM ≥ 8)", "TIM2 input remap (OR)"]),
    )
  })
})

describe("STM32F746 timers as slaves", () => {
  const ONE_SHOT = { delay: 160 * TICK, end: 800 * TICK }
  let core: WiredCore
  const cnt = (tim: string) => core.timer(tim).read("CNT")
  beforeEach(() => {
    core = new WiredCore("timers-slave.elf", { watch: ["PH9"] })
    core.until(() => core.word("slave_bench") === 1, 0.01)
  })

  it("chains TIM3 into TIM4 through ITR2: one 32-bit counter from two 16-bit ones", () => {
    const total = () => cnt("TIM4") * 65536 + cnt("TIM3")
    const before = total()
    core.run(0.01)
    const after = total()
    expect(after - before).toBeNear(0.01 / TICK, 2)
    expect(cnt("TIM4"), "TIM4 counts TIM3's wraps, not the clock").toBe(Math.floor(after / 65536))
    expect(cnt("TIM4")).toBeGreaterThanOrEqual(2)
  })

  it("starts TIM5 in trigger mode on TIM2's counter enable (TRGO = CNT_EN, ITR0): both count in step", () => {
    expect(core.timer("TIM5").read("CR1") & 1, "CEN set by the trigger").toBe(1)
    expect(cnt("TIM5")).toBe(cnt("TIM2"))
  })

  it("counts TIM1 only while PE9 (TI1FP1) is high in gated mode, flagging TIF at every start and stop", () => {
    const start = cnt("TIM1")
    const at = core.time + 100 * US
    core.drive("PE9", true, at)
    core.drive("PE9", false, at + 1000 * US)
    core.drive("PE9", true, at + 2000 * US)
    core.drive("PE9", false, at + 2250 * US)
    core.runUntil(at + 3000 * US)
    expect(cnt("TIM1") - start).toBeNear(1250 * US / TICK, 1)
    expect(core.word("slave_bench", 1), "trigger interrupts").toBe(4)
  })

  it("counts TIM8 on ETR (PI3) falling edges, divided by 4 (external clock mode 2, ETP, ETPS)", () => {
    const at = core.time + 10 * US
    core.drive("PI3", true, at)
    for (let i = 0; i < 400; i++) {
      core.drive("PI3", false, at + 20 * US + i * 2 * US)
      core.drive("PI3", true, at + 21 * US + i * 2 * US)
    }
    core.runUntil(at + 900 * US)
    expect(cnt("TIM8")).toBe(100)
  })

  it("counts TIM9 on TI2FP2 falling edges (PE6, CC2P) in external clock mode 1", () => {
    const at = core.time + 10 * US
    core.drive("PE6", true, at)
    for (let i = 0; i < 37; i++) {
      core.drive("PE6", false, at + 10 * US + i * 4 * US)
      core.drive("PE6", true, at + 12 * US + i * 4 * US)
    }
    core.runUntil(at + 200 * US)
    expect(cnt("TIM9")).toBe(37)
  })

  it("restarts TIM12's one-pulse on every PH6 rising edge in combined reset and trigger mode", () => {
    const edges = core.edges("PH9")
    edges.length = 0
    const first = core.time + 20 * US
    core.drive("PH6", true, first)
    core.drive("PH6", false, first + 5 * US)
    const second = first + 100 * US
    core.drive("PH6", true, second)
    core.drive("PH6", false, second + 5 * US)
    const third = second + 30 * US
    core.drive("PH6", true, third)
    core.drive("PH6", false, third + 5 * US)
    core.runUntil(third + 200 * US)
    const want = [
      { time: first + ONE_SHOT.delay, level: true },
      { time: first + ONE_SHOT.end, level: false },
      { time: second + ONE_SHOT.delay, level: true },
      { time: third, level: false },
      { time: third + ONE_SHOT.delay, level: true },
      { time: third + ONE_SHOT.end, level: false },
    ]
    expect(edges.map((e) => e.level)).toEqual(want.map((e) => e.level))
    edges.forEach((e, i) => expect.soft(e.time, `edge ${i}`).toBeNear(want[i].time, TICK))
    expect(core.timer("TIM12").read("CR1") & 1, "stopped by OPM after the pulse").toBe(0)
  })
})
