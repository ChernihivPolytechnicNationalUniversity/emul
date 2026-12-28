/** Adaptive timing (`src/sim/timing.ts`) with a core on the bench: its edges, and the chips on its pins. */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { nucleoMelody } from "@/schematic/buzzers"
import { cubeDemo, lab1Board, lab1RunningLight, lcdDemo, nucleoAdc, nucleoBlink, nucleoI2c, nucleoPwm, nucleoSerial, nucleoSquare, touchDemo, type Example } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { nucleoShiftRegister } from "@/schematic/timers"
import { pinKey, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { PRECISIONS, type TimingSettings } from "@/sim/timing"
import { exampleBase64 } from "../lib/firmware"
import { crossings, runLoop, type Crossing } from "../lib/loop-trace"
import { ADAPTIVE, benchLoop, FIXED, runFor } from "../lib/timed-loop"

/** The examples whose firmware is committed (firmware/examples), with it loaded. */
const BOARDS: [Example, string][] = [
  [nucleoBlink, "nucleo-blink.elf"],
  [nucleoSquare, "nucleo-square.elf"],
  [nucleoPwm, "nucleo-pwm.elf"],
  [nucleoSerial, "nucleo-uart.elf"],
  [nucleoI2c, "nucleo-i2c.elf"],
  [nucleoAdc, "nucleo-adc.elf"],
  [nucleoMelody, "nucleo-melody.elf"],
  [lab1Board, "lab1-f746.elf"],
  [lab1RunningLight, "lab1-running-light.elf"],
  [lcdDemo, "open746-lcd.elf"],
  [touchDemo, "open746-touch.elf"],
  [cubeDemo, "open746-cube.elf"],
]

function boardLoop(ex: Example, firmware: string, timing: TimingSettings) {
  const doc = ex.build(GRID)
  const u = doc.objects.find((o) => o.props?.ref === "U1")!
  u.props = { ...u.props, firmware, firmwareData: exampleBase64(firmware) }
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  return loop
}

describe("adaptive timing with a core", () => {
  it("switches a pad's net in the microsecond the core wrote the pin", () => {
    const run = (timing: TimingSettings) => {
      const doc = nucleoSquare.build(GRID)
      const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
      u.props = { ...u.props, firmware: "nucleo-square.elf", firmwareData: exampleBase64("nucleo-square.elf") }
      const loop = new SimLoop()
      loop.setTiming(timing)
      loop.setDoc(doc)
      loop.setParts(doc.parts)
      loop.setProbes([{ id: "D13", a: pinKey(u.id, "CN7-10"), b: null }])
      loop.setLogic(true)
      loop.setTraceBucket(1e-6)
      loop.setRunning(true)
      const edges: { time: number; level: boolean }[] = []
      const buckets: { start: number; min: number; max: number }[] = []
      let clock = 0
      let steps = 0
      loop.advance(clock)
      while (clock < 12) {
        clock += 1
        steps += loop.advance(clock)
        const snap = loop.snapshot()!
        const logic = snap.logic!
        for (let k = 0; k < logic.count; k++) edges.push({ time: logic.times[k], level: (logic.codes[k] & 1) === 1 })
        const tr = snap.trace
        for (let k = 0; k < tr.count; k++) buckets.push({ start: tr.start + k * tr.bucket, min: tr.data[2 * k], max: tr.data[2 * k + 1] })
      }
      loop.dispose()
      // For every edge: how far from it the trace crosses mid-rail (in buckets of 1 µs).
      const misses: number[] = []
      for (const e of edges) {
        const at = buckets.findIndex((b) => b.start + 1e-6 > e.time)
        if (at < 2 || at + 2 >= buckets.length) continue
        let cross = at
        const crossed = (b: { min: number; max: number }) => (e.level ? b.max > 1.65 : b.min < 1.65)
        while (cross < buckets.length - 1 && !crossed(buckets[cross])) cross++
        misses.push(cross - at)
      }
      return { edges: edges.length, misses, steps }
    }
    // The fixed step crosses mid-rail up to a bucket late: it puts the edge at the step's end.
    const adaptive = run(ADAPTIVE)
    expect(adaptive.edges).toBeGreaterThan(10)
    expect(Math.max(...adaptive.misses)).toBe(0)
  })

  it("holds a quiet board to the steps its edges need", () => {
    // The blink firmware toggles LD1..LD3 every few hundred ms: between, nothing moves.
    const loop = boardLoop(nucleoBlink, "nucleo-blink.elf", ADAPTIVE)
    runFor(loop, 0.2)
    const t0 = loop.snapshot()!.time
    const steps = runFor(loop, 1.2)
    const seconds = loop.snapshot()!.time - t0
    loop.dispose()
    expect(seconds).toBeGreaterThan(0.9)
    // The fixed step takes 50 000 a second.
    expect(steps / seconds).toBeLessThan(5000)
  })

  it("switches between fixed and adaptive steps mid-run, the core and the clock carrying on", () => {
    const loop = boardLoop(nucleoSerial, "nucleo-uart.elf", FIXED)
    runFor(loop, 0.1)
    const cycles = (s: ReturnType<SimLoop["snapshot"]>) => Object.values(s!.mcus)[0].instructions
    const before = loop.snapshot()!
    loop.setTiming(ADAPTIVE)
    runFor(loop, 0.2)
    const middle = loop.snapshot()!
    loop.setTiming(FIXED)
    runFor(loop, 0.3)
    const after = loop.snapshot()!
    loop.dispose()
    expect(middle.time).toBeGreaterThan(before.time + 0.09)
    expect(after.time).toBeGreaterThan(middle.time + 0.09)
    expect(cycles(middle)).toBeGreaterThan(cycles(before))
    expect(cycles(after)).toBeGreaterThan(cycles(middle))
    expect(after.terminals[Object.keys(after.terminals)[0]].text.length).toBeGreaterThan(before.terminals[Object.keys(before.terminals)[0]].text.length)
  })

  it("prints the same text on a serial terminal as the fixed step", () => {
    const text = (timing: TimingSettings) => {
      const loop = boardLoop(nucleoSerial, "nucleo-uart.elf", timing)
      runFor(loop, 0.5)
      const snap = loop.snapshot()!
      loop.dispose()
      const term = Object.values(snap.terminals)[0]
      return { text: term.text, errors: term.framingErrors }
    }
    const fixed = text(FIXED)
    const adaptive = text(ADAPTIVE)
    expect(fixed.text.length).toBeGreaterThan(10)
    expect(adaptive.errors).toBe(0)
    // The two may part by the last character, cut off mid-frame at the run's end.
    expect(adaptive.text.slice(0, fixed.text.length - 1)).toBe(fixed.text.slice(0, fixed.text.length - 1))
  })

  it.each(BOARDS.map(([ex, firmware]) => ({ id: ex.id, ex, firmware })))("runs $id in adaptive steps", ({ ex, firmware }) => {
    const loop = boardLoop(ex, firmware, ADAPTIVE)
    runFor(loop, 0.05)
    const snap = loop.snapshot()!
    loop.dispose()
    expect(snap.time).toBeGreaterThanOrEqual(0.05)
    const mcu = Object.values(snap.mcus)[0]
    expect(mcu.instructions).toBeGreaterThan(0)
    expect(mcu.halted).toBeNull()
    const solved = [...Object.values(snap.pinVoltage), ...snap.readings.flatMap((r) => [r.voltage, r.current])]
    expect(solved.length).toBeGreaterThan(0)
    expect(solved.filter((x) => !Number.isFinite(x))).toEqual([])
  })
})

/** D6's PWM is high for 2700 of 9000 counts at 180 MHz (TIM1, firmware/hal/Src/pwm.c). */
describe("a logic chip on a core's pins", () => {
  const D6_HIGH_US = 2700 / 180
  const D6_LOW_US = (9000 - 2700) / 180

  function chipBehindD6(chip: "74ls04" | "hc595") {
    const { doc, place, wire } = builder(GRID)
    const n = place("nucleo-f429zi", 0, 0, { firmware: "nucleo-pwm.elf", firmwareData: exampleBase64("nucleo-pwm.elf") })
    const u = place(chip, 80, 20)
    const rail = place("supply", 80, 0, { value: "+5V", voltage: "5 V" })
    const gnd = place("ground", 80, 60)
    const load = place("resistor", 110, 10, { value: "10 kΩ", power: "0.25" })
    wire(rail, "V", u, "VCC")
    wire(u, "GND", gnd, "GND")
    wire(n, "CN10-5", gnd, "GND")
    wire(load, "2", gnd, "GND")
    if (chip === "74ls04") {
      wire(n, "CN10-4", u, "1A")
      wire(u, "1Y", load, "1")
      wire(u, "1Y", u, "2A")
    } else {
      const clock = place("pulse-source", 60, 60, { high: "5 V", low: "0 V", freq: "1 kHz", rint: "25 Ω" })
      wire(clock, "-", gnd, "GND")
      wire(clock, "+", u, "SRCLK")
      wire(clock, "+", u, "RCLK")
      wire(u, "SER", u, "VCC")
      wire(u, "SRCLR", u, "VCC")
      wire(n, "CN10-4", u, "OE")
      wire(u, "QA", load, "1")
    }
    return { doc, out: pinKey(u.id, chip === "74ls04" ? "1Y" : "QA"), inverse: pinKey(u.id, "2Y") }
  }

  function recorded(doc: Schematic, pin: string, timing: TimingSettings, bucket: number, from: number, to: number) {
    const b = benchLoop(doc, timing, [{ id: "pin", a: pin, b: null }])
    b.loop.setLogic(true)
    b.loop.setTraceBucket(bucket)
    const x: number[] = []
    const y: number[] = []
    const logged: Crossing[] = []
    b.run(to, () => {
      const { trace, logic } = b.loop.snapshot()!
      for (let k = 0; k < trace.count; k++) {
        const t = trace.start + (k + 1) * trace.bucket
        if (t <= from || t > to) continue
        x.push(t)
        y.push(trace.samples![k])
      }
      for (let k = 0; k < (logic?.count ?? 0); k++) if (logic!.times[k] > from && logic!.times[k] <= to) logged.push({ t: logic!.times[k], rising: (logic!.codes[k] & 1) === 1 })
    })
    b.loop.dispose()
    return { high: y.filter((v) => v > 1.5).length / y.length, scope: crossings({ x, y }, 1.5), logged }
  }

  it.each(PRECISIONS.map((p, precision) => ({ id: p.id, precision })))("lands every edge of an inverter's output on a load at $id precision", ({ precision }) => {
    const { doc, out } = chipBehindD6("74ls04")
    const { scope } = recorded(doc, out, { mode: "adaptive", precision }, 1e-6, 0.01, 0.02)
    const phases = scope.slice(1).map((e, i) => ({ high: scope[i].rising, us: (e.t - scope[i].t) * 1e6 }))
    expect(phases.length, "phases in 10 ms of 20 kHz").toBeGreaterThanOrEqual(398)
    for (const high of [true, false]) {
      const lengths = phases.filter((p) => p.high === high).map((p) => p.us)
      const expected = high ? D6_LOW_US : D6_HIGH_US
      expect.soft(Math.min(...lengths), `shortest ${high ? "high" : "low"} (µs)`).toBeNear(expected, 1.01)
      expect.soft(Math.max(...lengths), `longest ${high ? "high" : "low"} (µs)`).toBeNear(expected, 1.01)
    }
  })

  it.each(["74ls04", "hc595"] as const)("shows a %s's output on for its share of the time in 20 µs steps", async (chip) => {
    const { doc, out } = chipBehindD6(chip)
    const { x, ys } = await runLoop(doc, [out], 0.03, FIXED)
    const steps = Array.from(x.keys()).filter((k) => x[k] > 0.01)
    expect(steps.filter((k) => ys[0][k] > 1.5).length / steps.length).toBeNear(D6_LOW_US / 50, 0.01)
  })

  it("shows two inverters in a row as each other's inverse in every 20 µs step", async () => {
    const { doc, out, inverse } = chipBehindD6("74ls04")
    const { x, ys } = await runLoop(doc, [out, inverse], 0.03, FIXED)
    const steps = Array.from(x.keys()).filter((k) => x[k] > 0.01)
    expect(steps.length).toBeGreaterThan(900)
    expect(steps.filter((k) => ys[0][k] > 1.5 === ys[1][k] > 1.5)).toEqual([])
  })

  it("logs a three-state output's every edge once in the analyser, enabled by the PWM", () => {
    const { doc, out } = chipBehindD6("hc595")
    const { high, logged } = recorded(doc, out, { mode: "adaptive", precision: 0 }, 1e-6, 0.01, 0.03)
    expect.soft(high, "share of the time QA is on").toBeNear(D6_LOW_US / 50, 0.01)
    expect.soft(logged.length, "edges in 20 ms of 20 kHz").toBeNear(800, 2)
  })

  it("shows a shared pin at most a lead before its edge, however long the bench had rested", () => {
    const doc = nucleoShiftRegister.build(GRID)
    const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
    u.props = { ...u.props, firmware: "nucleo-shift.elf", firmwareData: exampleBase64("nucleo-shift.elf") }
    const chip = doc.objects.find((o) => o.def === "hc595")!
    const { scope, logged } = recorded(doc, pinKey(chip.id, "RCLK"), { mode: "adaptive", precision: 3 }, 1e-6, 0.02, 0.4)
    expect(logged.length, "RCLK edges in 380 ms").toBeGreaterThanOrEqual(4)
    const early = logged.map((e) => scope.filter((s) => s.rising === e.rising).reduce((b, s) => (Math.abs(e.t - s.t) < Math.abs(b) ? e.t - s.t : b), Infinity) * 1e6)
    const lead = PRECISIONS[3].lead * 1e6
    expect.soft(Math.max(...early), "earliest on the scope (µs before the edge)").toBeLessThanOrEqual(lead + 1)
    expect.soft(Math.min(...early), "latest on the scope").toBeGreaterThanOrEqual(-1)
  })
})
