/**
 * Adaptive timing (`src/sim/timing.ts`): the solver lands on every edge at its own time and sizes
 * the steps between by its error estimate, against the fixed 20 µs step.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { cubeDemo, lab1Board, lab1RunningLight, lcdDemo, nucleoAdc, nucleoBlink, nucleoI2c, nucleoPwm, nucleoSerial, nucleoSquare, touchDemo, type Example } from "@/schematic/examples"
import { nucleoMelody } from "@/schematic/buzzers"
import { nucleoShiftRegister } from "@/schematic/timers"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PartState, type Schematic } from "@/schematic/types"
import { SimLoop, type Probe } from "@/sim/loop"
import { PRECISIONS, type TimingSettings } from "@/sim/timing"
import { lowSide, sound } from "../lib/buzzer-bench"
import { exampleBase64 } from "../lib/firmware"
import { runLoop } from "../../scripts/lib/compare"
import { crossings, type Crossing } from "../../scripts/lib/curves"

const ADAPTIVE: TimingSettings = { mode: "adaptive", precision: 1 }
const FIXED: TimingSettings = { mode: "fixed", precision: 1 }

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

/** Advance by wall-clock milliseconds of 1 ms until the bench has simulated `seconds`; the steps taken. */
function runFor(loop: SimLoop, seconds: number) {
  let clock = 0
  let steps = 0
  while (loop.snapshot()!.time < seconds && clock < seconds * 1e5) steps += loop.advance(++clock)
  return steps
}

/** A pulse source into R and C: the RC's voltage over time. */
function rcBench(freq: string, r: string, c: string) {
  const { doc, place, wire } = builder(GRID)
  const src = place("pulse-source", 0, 0, { high: "3.3 V", low: "0 V", freq, duty: "50", rint: "1 Ω" })
  const res = place("resistor", 10, 0, { value: r, power: "0.25" })
  const cap = place("capacitor", 20, 0, { value: c, vmax: "16 V" })
  const g = place("ground", 0, 20)
  wire(src, "+", res, "1")
  wire(res, "2", cap, "1")
  wire(cap, "2", g, "GND")
  wire(src, "-", g, "GND")
  return { doc, cap }
}

/** The RC's periodic steady state under a 50 % square of `period` between 0 and `high`, at time `t`. */
function rcSteady(t: number, period: number, tau: number, high: number) {
  const half = period / 2
  const k = Math.exp(-half / tau)
  // Top of the charge: v1 = high − (high − v0)·k, bottom: v0 = v1·k.
  const v1 = high / (1 + k)
  const v0 = v1 * k
  const phase = t - Math.floor(t / period) * period
  return phase < half ? high - (high - v0) * Math.exp(-phase / tau) : v1 * Math.exp(-(phase - half) / tau)
}

/** Run the loop on wall-clock ticks of `tickMs`, reading the capacitor at each tick's end; the worst difference against `exact` past `settle`. */
function sampled(timing: TimingSettings, bench: ReturnType<typeof rcBench>, seconds: number, tickMs: number, settle: number, exact: (t: number) => number) {
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(bench.doc)
  loop.setParts(bench.doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  let worst = 0
  let steps = 0
  let samples = 0
  while (clock < seconds * 1000) {
    clock += tickMs
    steps += loop.advance(clock)
    const snap = loop.snapshot()!
    if (snap.time < settle) continue
    const v = snap.pinVoltage[pinKey(bench.cap.id, "1")]
    worst = Math.max(worst, Math.abs(v - exact(snap.time)))
    samples++
  }
  loop.dispose()
  return { worst, steps, samples }
}

describe("adaptive timing", () => {
  it("follows an RC under a square whose edges miss the 20 µs grid to within the precision", () => {
    // 7 kHz: edges every 71.4 µs, never on a 20 µs step. τ = 10 kΩ · 10 nF = 100 µs.
    const tau = 10_001 * 10e-9
    const period = 1 / 7000
    const exact = (t: number) => rcSteady(t, period, tau, 3.3)
    // The fixed step is off by up to a third of a volt here: each edge lands up to 20 µs late.
    const adaptive = sampled(ADAPTIVE, rcBench("7 kHz", "10 kΩ", "10 nF"), 0.02, 0.37, 0.002, exact)
    expect(adaptive.samples).toBeGreaterThan(40)
    expect(adaptive.worst).toBeLessThan(1e-3)
  })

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

  it("holds the RC to each precision's volts (and its share of 3.3 V), closer the finer", () => {
    const tau = 10_001 * 10e-9
    const period = 1 / 7000
    const exact = (t: number) => rcSteady(t, period, tau, 3.3)
    const runs = PRECISIONS.map((p, precision) => ({ p, ...sampled({ mode: "adaptive", precision }, rcBench("7 kHz", "10 kΩ", "10 nF"), 0.01, 0.37, 0.002, exact) }))
    for (const { p, worst } of runs) expect(worst, p.label).toBeLessThan(p.volts + p.relative * 3.3)
    for (let k = 1; k < runs.length; k++) {
      expect(runs[k].worst, runs[k].p.label).toBeLessThan(runs[k - 1].worst)
      expect(runs[k].steps, runs[k].p.label).toBeGreaterThan(runs[k - 1].steps)
    }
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
    runFor(loop, 0.15)
    const snap = loop.snapshot()!
    const state = (loop as unknown as { engine: { v: Float64Array } }).engine.v
    loop.dispose()
    expect(snap.time).toBeGreaterThanOrEqual(0.15)
    const mcu = Object.values(snap.mcus)[0]
    expect(mcu.instructions).toBeGreaterThan(0)
    expect(mcu.halted).toBeNull()
    expect([...state].every(Number.isFinite)).toBe(true)
  })
})

/** A schematic on the bench at `timing`; `run` advances it by simulated seconds, `set` flips a part. */
function benchLoop(doc: Schematic, timing: TimingSettings, probes: Probe[] = []) {
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(doc)
  let parts: Record<string, PartState> = { ...doc.parts }
  loop.setParts(parts)
  loop.setProbes(probes)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  return {
    loop,
    run(seconds: number, each?: () => void) {
      const end = loop.snapshot()!.time + seconds
      while (loop.snapshot()!.time < end - 1e-9) {
        loop.advance((clock += 1))
        each?.()
      }
      return loop.snapshot()!
    },
    set(key: string, state: PartState) {
      parts = { ...parts, [key]: state }
      loop.setParts(parts)
    },
  }
}

describe("adaptive timing and what the fixed step smoothed over", () => {
  it("lets a coil go into an open switch and the gap strikes, as at the fixed step: the first step after the change counts the coil's L·G", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "12 V", imax: "5 A" })
    const sw = place("switch", 6, 0)
    const l = place("inductor", 12, 0, { value: "100 mH", imax: "1 A" })
    const r = place("resistor", 18, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", sw, "1")
    wire(sw, "2", l, "1")
    wire(l, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    doc.parts[partKey(sw.id, "SW")] = { on: true }
    const b = benchLoop(doc, ADAPTIVE, [{ id: "gap", a: pinKey(sw.id, "1"), b: pinKey(sw.id, "2") }])
    b.run(0.02)
    b.set(partKey(sw.id, "SW"), { on: false })
    const snap = b.run(0.0002)
    b.loop.dispose()
    expect(snap.probes.gap.max, "the gap saw its strike voltage").toBeGreaterThanOrEqual(300)
    expect(snap.readings.find((x) => x.object === sw.id)?.extra?.state).toBe("arcing")
  })

  it.each([0, 1])("drives a buzzer's coil along its exponential behind a low-side MOSFET: CEM-1203(42)'s rated 35 mA and 95 dB(A) at precision %i", (precision) => {
    const bench = lowSide({ model: "cem-1203-42", supply: "3.5 V", hz: "2048 Hz" })
    const b = benchLoop(bench.doc, { mode: "adaptive", precision })
    b.run(0.05)
    let sum = 0
    let n = 0
    const snap = b.run(0.2, () => {
      sum += Math.abs(b.loop.snapshot()!.wireCurrent[bench.source.id] ?? 0)
      n++
    })
    b.loop.dispose()
    expect((sum / n) * 1e3, "mean supply current (mA)").toBeNear(35, 1.05)
    expect(sound(snap, bench.bz).level ?? 0, "sound pressure at 10 cm, dB(A)").toBeNear(95, 0.5)
  })

  it("rides a 3 A supply through the microseconds of inrush into a rail's 47 µF, and still burns it on a short", () => {
    const supply = (load: string) => {
      const { doc, place, wire } = builder(GRID)
      const src = place("dc-source", 0, 0, { value: "9 V", rint: "0.1 Ω", imax: "3 A" })
      const cap = place("capacitor", 10, 0, { value: "47 µF", vmax: "25 V" })
      const r = place("resistor", 20, 0, { value: load, power: "1000" })
      const gnd = place("ground", 5, 10)
      wire(src, "+", cap, "1")
      wire(cap, "1", r, "1")
      wire(cap, "2", gnd, "GND")
      wire(r, "2", gnd, "GND")
      wire(src, "-", gnd, "GND")
      const b = benchLoop(doc, ADAPTIVE)
      const snap = b.run(0.01)
      b.loop.dispose()
      return snap.damage[src.id]?.reason ?? ""
    }
    expect(supply("1 kΩ"), "90 A for a few microseconds: nothing").toBe("")
    expect(supply("0.05 Ω"), "60 A held").toMatch(/^current .* exceeds the 3(\.0+)? A rating$/)
  })

  it("trips an UNO's F1 up its hot branch under 2.5 A on its 5V pin, not back down to a cold part that happens to dissipate its 0.8 W", { tags: ["slow"] }, () => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 10, 10, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
    doc.parts[partKey(uno.id, "USB")] = { on: true }
    const r = place("resistor", 30, 60, { value: "2 Ω", power: "100" })
    wire(uno, "POWER-5", r, "1")
    wire(r, "2", uno, "POWER-7")
    const b = benchLoop(doc, ADAPTIVE)
    const snap = b.run(3.1)
    b.loop.dispose()
    const f1 = snap.readings.find((x) => x.object === uno.id && x.element === arduinoUno.model!.findIndex((e) => e.label === "F1 MF-MSMF050-2"))
    expect(f1?.extra?.state, "F1").toBe("tripped")
    expect(snap.pinVoltage[pinKey(uno.id, "POWER-5")], "+5V collapses").toBeLessThan(1)
    expect(snap.damage[uno.id], "nothing on the board damaged").toBeUndefined()
  })
})

describe("adaptive timing with a digital part on nets no pad drives", () => {
  const LEAD = PRECISIONS[ADAPTIVE.precision].lead
  type Inside = { engine: { time: number; v: Float64Array; net: { pinNet: Map<string, number> } }; stepReasons: Record<string, number>; senseParts: (...args: unknown[]) => void }

  function register(clocked: "source" | "switch" | "strapped") {
    const { doc, place, wire } = builder(GRID)
    const u = place("hc595", 20, 10)
    const rail = place("dc-source", 0, 10, { value: "5 V", rint: "10 mΩ", imax: "5 A" })
    const gnd = place("ground", 0, 40)
    wire(rail, "+", u, "VCC")
    wire(rail, "-", gnd, "GND")
    wire(u, "GND", gnd, "GND")
    wire(u, "SER", u, "VCC")
    wire(u, "SRCLR", u, "VCC")
    wire(u, "OE", gnd, "GND")
    const load = place("resistor", 40, 2, { value: "1 kΩ", power: "0.25" })
    wire(u, "QHS", load, "1")
    wire(load, "2", gnd, "GND")
    let sw: ReturnType<typeof place> | undefined
    if (clocked === "source") {
      const clock = place("pulse-source", 60, 5, { high: "5 V", low: "0 V", freq: "100 Hz", rint: "10 Ω" })
      wire(clock, "-", gnd, "GND")
      wire(clock, "+", u, "SRCLK")
    } else if (clocked === "switch") {
      sw = place("switch", 60, 5)
      const pull = place("resistor", 60, 15, { value: "10 kΩ", power: "0.25" })
      wire(sw, "1", u, "VCC")
      wire(sw, "2", u, "SRCLK")
      wire(pull, "1", u, "SRCLK")
      wire(pull, "2", gnd, "GND")
    } else wire(u, "SRCLK", gnd, "GND")
    wire(u, "RCLK", gnd, "GND")
    const b = benchLoop(doc, ADAPTIVE)
    const inside = b.loop as unknown as Inside
    inside.stepReasons = {}
    const node = (pin: string) => inside.engine.net.pinNet.get(pinKey(u.id, pin))!
    const seen: { from: number; to: number; clock: number; out: number }[] = []
    let from = 0
    const sense = inside.senseParts.bind(inside)
    inside.senseParts = (...args) => {
      seen.push({ from, to: inside.engine.time, clock: inside.engine.v[node("SRCLK")], out: inside.engine.v[node("QHS")] })
      from = inside.engine.time
      sense(...args)
    }
    return { ...b, inside, seen, sw, steps: () => Object.values(inside.stepReasons).reduce((a, n) => a + n, 0) }
  }

  it("crosses a still circuit in long steps, its inputs strapped to the rails", () => {
    const b = register("strapped")
    b.run(0.1)
    b.loop.dispose()
    expect(b.steps(), "steps in 100 ms (20 µs steps are 5000)").toBeLessThan(400)
  })

  it("steps no more than a few times an edge of a slow clock", () => {
    const b = register("source")
    b.run(0.2)
    b.loop.dispose()
    expect(b.steps(), "steps in 200 ms of 100 Hz, 40 edges").toBeLessThan(1000)
  })

  it.each(["source", "switch"] as const)("has the part's answer on the circuit within the lead of a %s's edge", (clocked) => {
    const b = register(clocked)
    b.run(0.0123)
    if (b.sw)
      for (let n = 0; n < 12; n++) {
        b.set(partKey(b.sw.id, "SW"), { on: true })
        b.run(0.0071)
        b.set(partKey(b.sw.id, "SW"), { on: false })
        b.run(0.0071)
      }
    else b.run(0.2)
    b.loop.dispose()
    const lags: number[] = []
    for (let k = 1; k < b.seen.length; k++) {
      if (b.seen[k].out > 2.5 === b.seen[k - 1].out > 2.5 || b.seen[k].from < 1e-3) continue
      let r = k
      while (r > 0 && !(b.seen[r].clock > 2.5 && b.seen[r - 1].clock < 2.5)) r--
      lags.push(b.seen[k].from - b.seen[r].from)
    }
    expect(lags.length, "QH' moved").toBeGreaterThan(0)
    expect(Math.max(...lags) * 1e6, "from the clock's rise to QH' (µs)").toBeLessThanOrEqual(LEAD * 1e6 + 0.1)
  })
})

describe("a logic chip on a core's pins: D6's PWM is 2700 of 9000 counts at 180 MHz high (TIM1, firmware/hal/Src/pwm.c)", () => {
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
    const { scope } = recorded(doc, out, { mode: "adaptive", precision }, 1e-6, 0.01, 0.03)
    const phases = scope.slice(1).map((e, i) => ({ high: scope[i].rising, us: (e.t - scope[i].t) * 1e6 }))
    expect(phases.length, "phases in 20 ms of 20 kHz").toBeGreaterThanOrEqual(798)
    for (const high of [true, false]) {
      const lengths = phases.filter((p) => p.high === high).map((p) => p.us)
      const expected = high ? D6_LOW_US : D6_HIGH_US
      expect.soft(Math.min(...lengths), `shortest ${high ? "high" : "low"} (µs)`).toBeNear(expected, 1.01)
      expect.soft(Math.max(...lengths), `longest ${high ? "high" : "low"} (µs)`).toBeNear(expected, 1.01)
    }
  })

  it.each(["74ls04", "hc595"] as const)("shows a %s's output on for its share of the time in 20 µs steps, each output of a pair the other's inverse", async (chip) => {
    const { doc, out, inverse } = chipBehindD6(chip)
    const { x, ys } = await runLoop(doc, chip === "74ls04" ? [out, inverse] : [out], 0.03, FIXED)
    const steps = Array.from(x.keys()).filter((k) => x[k] > 0.01)
    const high = (p: number, k: number) => ys[p][k] > 1.5
    expect.soft(steps.filter((k) => high(0, k)).length / steps.length, "share of the steps the output is high").toBeNear(D6_LOW_US / 50, 0.01)
    if (chip === "74ls04") expect.soft(steps.filter((k) => high(0, k) === high(1, k)).length, "steps with 1Y and 2Y alike").toBe(0)
  })

  it("logs a three-state output's every edge once in the analyser, enabled by the PWM", () => {
    const { doc, out } = chipBehindD6("hc595")
    const { high, logged } = recorded(doc, out, { mode: "adaptive", precision: 0 }, 1e-6, 0.01, 0.03)
    expect.soft(high, "share of the time QA is on").toBeNear(D6_LOW_US / 50, 0.01)
    expect.soft(logged.length, "edges in 20 ms of 20 kHz").toBeNear(800, 2)
  })

  it("shows a pin the core shares with a chip at most a lead before its edge, however long the bench had rested", () => {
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
