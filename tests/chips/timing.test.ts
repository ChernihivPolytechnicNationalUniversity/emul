/**
 * Adaptive timing (`src/sim/timing.ts`): the solver lands on every edge at its own time and sizes
 * the steps between by its error estimate, against the fixed 20 µs step.
 * A core's firmware under it is in timing-boards.test.ts.
 */
import { LogicStore } from "@/components/logic/logic-store"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { examples } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type Schematic } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { SimLoop } from "@/sim/loop"
import { buildNetlist } from "@/sim/netlist"
import { PRECISIONS, type TimingSettings } from "@/sim/timing"
import { lowSide, sound } from "../lib/buzzer-bench"
import { solvingNothingOver } from "../lib/faults"
import { exampleBase64 } from "../lib/firmware"
import { crossings, runLoop, runThrough } from "../lib/loop-trace"
import { ADAPTIVE, benchLoop, runFor } from "../lib/timed-loop"

/** A pulse source into R and C: the RC's voltage over time. */
function rcBench(freq: string, r: string, c: string) {
  const { doc, place, wire } = builder(GRID)
  const src = place("pulse-source", 0, 0, { high: "3.3 V", low: "0 V", freq, duty: "50", rint: "1 Ω" })
  const res = place("resistor", 10, 0, { value: r, power: "0.25" })
  const cap = place("capacitor", 20, 0, { value: c, vmax: "16 V" })
  const g = place("ground", 0, 20)
  wire(src, "+", res, "1")
  const feed = wire(res, "2", cap, "1")
  wire(cap, "2", g, "GND")
  wire(src, "-", g, "GND")
  return { doc, cap, feed }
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

  it("shows a wire the mean current that carried its capacitor's charge, at every precision", () => {
    // Every half period moves C·ΔV through the wire, in and out again: 2·C·ΔV a period.
    const tau = 1001 * 100e-9
    const mean = 2 * 1000 * 100e-9 * 3.3 * Math.tanh(1e-3 / (4 * tau))
    PRECISIONS.forEach((p, precision) => {
      const { doc, feed } = rcBench("1 kHz", "1 kΩ", "100 nF")
      const loop = new SimLoop()
      loop.setTiming({ mode: "adaptive", precision })
      loop.setDoc(doc)
      loop.setRunning(true)
      for (const ms of [0, 5]) loop.advance(ms)
      loop.snapshot()
      loop.advance(15)
      const { wireCurrent, wireCurrentAbs } = loop.snapshot()!
      loop.dispose()
      expect(Math.abs(wireCurrentAbs[feed.id] / mean - 1), p.label).toBeLessThan(0.002)
      expect(Math.abs(wireCurrent[feed.id] / mean), p.label).toBeLessThan(1e-4)
    })
  })

  it("counts what a wire carried on either side of a 555's flip, at every precision", () => {
    // 10 nF between a third and two thirds of 5 V through RB, there and back every ln 2 · (RA + 2RB) · C.
    const mean = (2 * 10e-9 * (5 / 3)) / (Math.LN2 * (10e3 + 2 * 47e3) * 10e-9)
    PRECISIONS.forEach((p, precision) => {
      const { doc, place, wire } = builder(GRID)
      const u = place("ne555", 20, 10)
      const supply = place("dc-source", 0, 10, { value: "5 V", rint: "1 mΩ" })
      const gnd = place("ground", 0, 30)
      const ra = place("resistor", 40, 2, { value: "10 kΩ" })
      const rb = place("resistor", 40, 8, { value: "47 kΩ" })
      const c = place("capacitor", 40, 14, { value: "10 nF" })
      wire(supply, "+", u, "VCC")
      wire(u, "RESET", u, "VCC")
      wire(u, "TRIG", u, "THRES")
      wire(u, "VCC", ra, "1")
      wire(ra, "2", u, "DIS")
      const feed = wire(u, "DIS", rb, "1")
      wire(rb, "2", u, "THRES")
      wire(u, "THRES", c, "1")
      for (const [o, pin] of [[supply, "-"], [u, "GND"], [c, "2"]] as const) wire(o, pin, gnd, "GND")
      const loop = new SimLoop()
      loop.setTiming({ mode: "adaptive", precision })
      loop.setDoc(doc)
      loop.setRunning(true)
      for (const ms of [0, 5]) loop.advance(ms)
      loop.snapshot()
      let charge = 0
      for (let ms = 15; ms <= 55; ms += 10) {
        loop.advance(ms)
        charge += loop.snapshot()!.wireCurrentAbs[feed.id] * 10e-3
      }
      loop.dispose()
      expect.soft(charge / 50e-3 / mean - 1, `${p.label}: off its mean current by`).toBeNear(0, 0.01)
    })
  })

})

describe("adaptive timing and what the fixed step smoothed over", () => {
  it("strikes an arc in a switch opened on a coil's current: the first step counts the coil's L·G", () => {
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

  it.each([0, 1])("gives a CEM-1203(42) behind a MOSFET its rated 35 mA and 95 dB(A) at precision %i", (precision) => {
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

  it("a 3 A supply survives microseconds of inrush into 47 µF and burns on a short", () => {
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

  // The transistor saturates in the middle of a step. Taken to that step's end, the current it began with pulled the collector to -4.8 V.
  it.each([false, true])("empties 100 nF through an NPN 100 times a second, never below ground, a 74LS04 listening: %s", (listening) => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("dc-source", 50, 0, { value: "5 V" })
    const gnd = place("ground", 0, 24)
    const src = place("pulse-source", 0, 0, { high: "5 V", low: "0 V", freq: "100 Hz", duty: "50", rint: "1 Ω" })
    const base = place("resistor", 10, 0, { value: "47 kΩ" })
    const q = place("npn", 20, 0)
    const up = place("resistor", 30, 0, { value: "40 kΩ" })
    const c = place("capacitor", 40, 0, { value: "100 nF" })
    wire(src, "+", base, "1")
    wire(base, "2", q, "B")
    wire(q, "C", up, "2")
    wire(up, "1", rail, "+")
    wire(c, "1", q, "C")
    for (const [part, pin] of [[q, "E"], [c, "2"], [rail, "-"], [src, "-"]] as const) wire(part, pin, gnd, "GND")
    if (listening) {
      const u = place("74ls04", 60, 0)
      wire(u, "VCC", rail, "+")
      wire(u, "GND", gnd, "GND")
      wire(u, "1A", q, "C")
    }
    for (const [precision, { id }] of PRECISIONS.entries()) {
      let lowest = Infinity
      let highest = -Infinity
      const each = (loop: SimLoop) => {
        const v = loop.snapshot()!.pinVoltage[pinKey(q.id, "C")]
        lowest = Math.min(lowest, v)
        highest = Math.max(highest, v)
      }
      runThrough(doc, 0.04, { mode: "adaptive", precision }, { each }).dispose()
      expect(lowest, `lowest at ${id}`).toBeGreaterThan(-1e-3)
      expect(highest, `highest at ${id}`).toBeGreaterThan(1)
    }
  })

  it.each([
    ["oled-ssd1306-i2c", "3.3 V"],
    ["lcd-1602-i2c", "5 V"],
  ])("hears no clock pulse in a bus that its pull-ups raise with the supply: %s", (display, volts) => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("dc-source", 0, 0, { value: volts })
    const gnd = place("ground", 0, 30)
    const d = place(display, 40, 0)
    wire(rail, "-", gnd, "GND")
    wire(rail, "+", d, "VCC")
    wire(d, "GND", gnd, "GND")
    for (const [x, pin] of [[14, "SDA"], [22, "SCL"]] as const) {
      const up = place("resistor", x, 0, { value: "4.7 kΩ" })
      wire(rail, "+", up, "1")
      wire(up, "2", d, pin)
    }
    for (const precision of PRECISIONS.keys()) {
      const loop = runThrough(doc, 0.02, { mode: "adaptive", precision })
      const { warnings } = loop.snapshot()!.digital[d.id] as { warnings: string[] }
      loop.dispose()
      expect(warnings.filter((w) => /^SCL/.test(w)), PRECISIONS[precision].id).toEqual([])
    }
  })

  // The circuit comes to rest within its first 20 µs. The average that the eye takes once began only after so long in steps that move something, here within a flash.
  it.each(PRECISIONS.map(({ id }, i) => [id, i] as const))("starts an LED's brightness from the dark it is switched on in, though the first flash comes soon: %s", (_, precision) => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("dc-source", 0, 0, { value: "5 V" })
    const src = place("pulse-source", 20, 0, { high: "5 V", low: "0 V", freq: "1 kHz", duty: "90", rint: "1 Ω" })
    const r = place("resistor", 10, 0, { value: "1 kΩ" })
    const led = place("led", 14, 0)
    const c = place("capacitor", 30, 0, { value: "100 pF" })
    const gnd = place("ground", 0, 24)
    wire(rail, "+", r, "1")
    wire(r, "2", led, "1")
    wire(led, "1", c, "1")
    wire(led, "2", src, "+")
    for (const [part, pin] of [[rail, "-"], [src, "-"], [c, "2"]] as const) wire(part, pin, gnd, "GND")
    let brightest = 0
    runThrough(doc, 0.003, { mode: "adaptive", precision }, { each: (l) => (brightest = Math.max(brightest, l.snapshot()!.parts[partKey(led.id, "LED")]!.amps!)) }).dispose()
    expect(brightest * 1e3, "mA within 3 ms of power-on, of 3 in a flash").toBeLessThan(0.01)
  })

  it("trips an UNO's F1 up its hot branch under 2.5 A, not back to a cold part with the same 0.8 W", { tags: ["slow"] }, () => {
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

/**
 * What moves together has one time constant, however it is wired: a capacitor split in two, behind
 * its ESR or behind a closed switch follows the same curve in about the same steps as the single
 * one, and so do coils in series. Every solver step is checked against the exact solution.
 */
describe("adaptive timing with capacitors and coils that share a node", () => {
  /** A part between two named nodes. */
  type Part = [kind: "R" | "C" | "L" | "switch", value: string, from: string, to: string]

  /** What each kind is placed as, rated far past what it sees here. */
  const PLACED: Record<Part[0], (value: string) => [type: string, props: Record<string, string>]> = {
    R: (value) => ["resistor", { value, power: "100" }],
    C: (value) => ["capacitor", { value, vmax: "50 V" }],
    L: (value) => ["inductor", { value, imax: "10 A" }],
    switch: (value) => ["switch", { rcontact: value }],
  }

  /** `parts`, and 5 V between the nodes `in` and `0`. */
  function circuit(parts: Part[]) {
    const { doc, place, wire } = builder(GRID)
    const src = place("dc-source", 0, 0, { value: "5 V", rint: "1 mΩ", imax: "100 A" })
    const g = place("ground", 0, 40)
    wire(src, "-", g, "GND")
    const at = new Map<string, [typeof src, string]>([
      ["in", [src, "+"]],
      ["0", [g, "GND"]],
    ])
    for (const [i, [kind, value, from, to]] of parts.entries()) {
      const [type, props] = PLACED[kind](value)
      const o = place(type, 12 * (i + 1), 0, props)
      for (const [node, pin] of [[from, "1"], [to, "2"]] as const) {
        const known = at.get(node)
        if (known) wire(...known, o, pin)
        else at.set(node, [o, pin])
      }
    }
    return { doc, key: (node: string) => pinKey(at.get(node)![0].id, at.get(node)![1]) }
  }

  /** The solver alone from power-on, switches closed, taking every step it proposes: how far `node` is off `exact` at worst, and in how many steps. */
  function off(parts: Part[], node: string, precision: number, seconds: number, exact: (t: number) => number) {
    const { doc, key } = circuit(parts)
    const net = buildNetlist(doc)
    const at = net.pinNet.get(key(node))!
    const e = new Engine(net)
    e.setPrecision(PRECISIONS[precision])
    let worst = 0
    let steps = 0
    for (; e.time < seconds - 1e-12; steps++) {
      e.step(Math.min(seconds - e.time, Math.max(e.proposedStep, 1e-12)), () => ({ on: true }), () => null)
      worst = Math.max(worst, Math.abs(e.v[at] - exact(e.time)))
    }
    return { worst, steps }
  }

  /** What a precision holds 5 V to, twice: the steps' errors add up along a curve. */
  const held = (precision: number) => 2 * (PRECISIONS[precision].volts + PRECISIONS[precision].relative * 5)

  it.each([1, 3])("charges 1 µF along one curve however it is drawn, at precision %i", (precision) => {
    const run = (ohms: number, ...parts: Part[]) => off([["R", "1 kΩ", "in", "a"], ...parts], "c", precision, 8e-3, (t) => 5 * (1 - Math.exp(-t / (ohms * 1e-6))))
    const one = off([["R", "1 kΩ", "in", "c"], ["C", "1 µF", "c", "0"]], "c", precision, 8e-3, (t) => 5 * (1 - Math.exp(-t / 1000.001e-6)))
    expect(one.worst, "a single capacitor").toBeLessThan(held(precision))
    for (const [name, r] of [
      ["500 nF twice behind a closed switch", run(1000.011, ["switch", "10 mΩ", "a", "c"], ["C", "500 nF", "c", "0"], ["C", "500 nF", "c", "0"])],
      ["900 nF and 100 nF behind a closed switch", run(1000.011, ["switch", "10 mΩ", "a", "c"], ["C", "900 nF", "c", "0"], ["C", "100 nF", "c", "0"])],
      ["with 50 mΩ of ESR", run(1000.051, ["R", "50 mΩ", "a", "c"], ["C", "1 µF", "c", "0"])],
    ] as const) {
      expect(r.worst, name).toBeLessThan(1.25 * one.worst)
      expect(r.steps, `${name}: steps`).toBeLessThan(1.25 * one.steps)
    }
  })

  it.each([1, 3])("rings a tank of 1 mH and 1 µF along one curve however it is drawn, at precision %i", (precision) => {
    const run = (ohms: number, ...parts: Part[]) => {
      const a = ohms / 2e-3
      const w = Math.sqrt(1e9 - a * a)
      return off([["R", "10 Ω", "in", "a"], ...parts], "c", precision, 1e-3, (t) => 5 * (1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t))))
    }
    const one = run(10.001, ["L", "1 mH", "a", "c"], ["C", "1 µF", "c", "0"])
    for (const [name, r] of [
      ["two capacitors in parallel", run(10.001, ["L", "1 mH", "a", "c"], ["C", "500 nF", "c", "0"], ["C", "500 nF", "c", "0"])],
      ["50 mΩ of ESR", run(10.051, ["L", "1 mH", "a", "b"], ["R", "50 mΩ", "b", "c"], ["C", "1 µF", "c", "0"])],
      ["two coils in series", run(10.001, ["L", "500 µH", "a", "b"], ["L", "500 µH", "b", "c"], ["C", "1 µF", "c", "0"])],
    ] as const) {
      expect(r.worst, name).toBeLessThan(1.25 * one.worst)
      expect(r.steps, `${name}: steps`).toBeLessThan(1.5 * one.steps)
    }
  })

  /** Node a of two from rest, C v′ = I − G v with `amps` into a and each matrix as [aa, ab, bb]: its two exponentials. */
  function twoNodes(c: number[], g: number[], amps: number) {
    const det = c[0] * c[2] - c[1] * c[1]
    const sum = (c[2] * g[0] - 2 * c[1] * g[1] + c[0] * g[2]) / det
    const root = Math.sqrt(sum * sum - (4 * (g[0] * g[2] - g[1] * g[1])) / det)
    const [fast, slow] = [(sum + root) / 2, (sum - root) / 2]
    const end = (amps * g[2]) / (g[0] * g[2] - g[1] * g[1])
    const a = (slow * end - (amps * c[2]) / det) / (fast - slow)
    return (t: number) => end + a * Math.exp(-fast * t) - (end + a) * Math.exp(-slow * t)
  }

  it.each([1, 3])("sizes the first step on the fastest time constant behind a slower one, no ringing, at precision %i", (precision) => {
    const g = 1 / 1000.001
    for (const [name, r] of [
      // 100 µs feeding 100 ms: at the end of a long step the first capacitor already follows the second.
      ["an RC into a slower one", off([["R", "1 kΩ", "in", "a"], ["C", "100 nF", "a", "0"], ["R", "10 kΩ", "a", "b"], ["C", "10 µF", "b", "0"]], "a", precision, 0.5, twoNodes([1e-7, 0, 1e-5], [g + 1e-4, -1e-4, 1e-4], 5 * g))],
      // 5 µs and 20 ms: the grounded capacitor first moves away from the 0 V it ends at.
      ["a capacitive divider", off([["R", "1 kΩ", "in", "a"], ["C", "10 nF", "a", "b"], ["C", "10 nF", "b", "0"], ["R", "1 MΩ", "b", "0"]], "a", precision, 0.1, twoNodes([1e-8, -1e-8, 2e-8], [g, 0, 1e-6], 5 * g))],
      // 9 µs and 11 ms, a loop of three capacitors.
      ["1 µF coupling 10 nF to 100 pF", off([["R", "1 kΩ", "in", "a"], ["C", "10 nF", "a", "0"], ["C", "1 µF", "a", "b"], ["C", "100 pF", "b", "0"], ["R", "10 kΩ", "b", "0"]], "a", precision, 0.05, twoNodes([1.01e-6, -1e-6, 1.0001e-6], [g, 0, 1e-4], 5 * g))],
    ] as const) {
      expect(r.worst, name).toBeLessThan(held(precision))
      // Two time constants, each in about the steps a single RC takes.
      expect(r.steps, `${name}: steps`).toBeLessThan(precision === 1 ? 90 : 600)
    }
  })

  it("switches a MOSFET with its capacitances drawn as LTspice does: 1.06 µs on, 1.67 µs off at 1 kΩ", () => {
    const { doc, place, wire } = builder(GRID)
    const v = place("dc-source", 40, 0, { value: "5 V", rint: "1 mΩ" })
    const gate = place("pulse-source", 0, 0, { high: "5 V", low: "0 V", freq: "10 kHz", duty: "50", rint: "1 Ω", delay: "10 µs" })
    const rg = place("resistor", 8, 6, { value: "1 kΩ" })
    const rd = place("resistor", 28, 0, { value: "100 Ω", power: "1" })
    const q = place("nmos", 20, 10)
    const g = place("ground", 0, 30)
    wire(gate, "+", rg, "1")
    wire(rg, "2", q, "G")
    wire(v, "+", rd, "2")
    wire(rd, "1", q, "D")
    for (const [o, pin] of [[q, "S"], [gate, "-"], [v, "-"]] as const) wire(o, pin, g, "GND")
    for (const [i, [value, from, to]] of ([["1.55 nF", "G", "S"], ["150 pF", "G", "D"], ["250 pF", "D", "S"]] as const).entries()) {
      const c = place("capacitor", 30 + 10 * i, 20, { value, vmax: "50 V" })
      wire(c, "1", q, from)
      wire(c, "2", q, to)
    }
    const b = benchLoop(doc, ADAPTIVE, [{ id: "drain", a: pinKey(q.id, "D"), b: null }])
    b.loop.setTraceBucket(1e-8)
    const x: number[] = []
    const y: number[] = []
    let steps = 0
    for (let clock = 0.02; clock < 0.085; clock += 0.02) {
      steps += b.loop.advance(clock)
      const { trace } = b.loop.snapshot()!
      for (let k = 0; k < trace.count; k++) {
        x.push(trace.start + (k + 1) * trace.bucket)
        y.push(trace.samples![k])
      }
    }
    b.loop.dispose()
    const edges = crossings({ x, y }, 2.5).filter((c) => c.t > 10e-6)
    // LTspice 26 on this circuit with the same equations: 1058 ns and 1667 ns.
    expect((edges.find((c) => !c.rising)!.t - 10e-6) * 1e9, "on (ns)").toBeNear(1058, 20)
    expect((edges.find((c) => c.rising)!.t - 60e-6) * 1e9, "off (ns)").toBeNear(1667, 20)
    expect(steps).toBeLessThan(500)
  })

  /** When a pin of a free-running circuit falls through `level` between `from` and `to`, in the app's loop, and how high it gets. */
  function falls(doc: Schematic, pin: string, precision: number, level: number, from: number, to: number) {
    const b = benchLoop(doc, { mode: "adaptive", precision }, [{ id: "pin", a: pin, b: null }])
    b.loop.setTraceBucket(2e-6)
    const x: number[] = []
    const y: number[] = []
    b.run(to, () => {
      const { trace } = b.loop.snapshot()!
      for (let k = 0; k < trace.count; k++) {
        const t = trace.start + (k + 1) * trace.bucket
        if (t <= from || t > to) continue
        x.push(t)
        y.push(trace.samples![k])
      }
    })
    b.loop.dispose()
    return { times: crossings({ x, y }, level).filter((c) => !c.rising).map((c) => c.t), high: Math.max(...y) }
  }

  it("keeps an astable's flips at Draft: as many in 40 ms as at Very fine, none that flips straight back", () => {
    const { doc, place, wire } = builder(GRID)
    const v = place("dc-source", 0, 0, { value: "5 V", rint: "10 mΩ" })
    const g = place("ground", 0, 90)
    const q1 = place("npn", 30, 50)
    const q2 = place("npn", 90, 50)
    const c1 = place("capacitor", 45, 30, { value: "10 nF", vmax: "50 V" })
    const c2 = place("capacitor", 75, 30, { value: "12 nF", vmax: "50 V" })
    for (const [x, value, q, pin] of [[30, "1 kΩ", q1, "C"], [90, "1 kΩ", q2, "C"], [50, "100 kΩ", q1, "B"], [70, "100 kΩ", q2, "B"]] as const) {
      const r = place("resistor", x, 0, { value })
      wire(v, "+", r, "1")
      wire(r, "2", q, pin)
    }
    wire(c1, "1", q1, "C")
    wire(c1, "2", q2, "B")
    wire(c2, "1", q2, "C")
    wire(c2, "2", q1, "B")
    for (const [o, pin] of [[q1, "E"], [q2, "E"], [v, "-"]] as const) wire(o, pin, g, "GND")
    const fine = falls(doc, pinKey(q1.id, "C"), 3, 2.5, 0, 0.04).times.length
    expect(fine).toBeNear(25, 1)
    expect(falls(doc, pinKey(q1.id, "C"), 0, 2.5, 0, 0.04).times.length).toBeNear(fine, 2)
  })

  it("starts a Colpitts oscillator of 1 mH, 10 nF and 100 nF, as LTspice does: 52.9 kHz, up to 17.8 V", () => {
    const { doc, place, wire } = builder(GRID)
    const v = place("dc-source", 0, 0, { value: "9 V", rint: "10 mΩ" })
    const g = place("ground", 0, 80)
    const q = place("npn", 60, 30)
    const l = place("inductor", 60, 0, { value: "1 mH", imax: "1 A" })
    wire(v, "-", g, "GND")
    wire(v, "+", l, "1")
    wire(l, "2", q, "C")
    for (const [i, [value, a, aPin, b, bPin]] of ([["47 kΩ", v, "+", q, "B"], ["10 kΩ", q, "B", g, "GND"], ["1 kΩ", q, "E", g, "GND"], ["10 kΩ", v, "+", q, "C"]] as const).entries()) {
      const r = place("resistor", 90 + 12 * i, 0, { value })
      wire(a, aPin, r, "1")
      wire(r, "2", b, bPin)
    }
    for (const [i, [value, a, aPin, b, bPin]] of ([["10 nF", q, "C", q, "E"], ["100 nF", q, "E", g, "GND"], ["1 µF", q, "B", g, "GND"]] as const).entries()) {
      const c = place("capacitor", 90 + 12 * i, 40, { value, vmax: "50 V" })
      wire(a, aPin, c, "1")
      wire(c, "2", b, bPin)
    }
    // It takes 6 ms to build up; the start's own ringing is long gone by then.
    const { times, high } = falls(doc, pinKey(q.id, "C"), 2, 9, 0.007, 0.008)
    expect(times.length, "periods in the last millisecond").toBeNear(53, 1)
    expect((times.length - 1) / (times[times.length - 1] - times[0]) / 1e3, "kHz").toBeNear(52.9, 0.5)
    expect(high).toBeNear(17.8, 0.2)
  })

  // 87 flips, and after each the coil's current over its 39 µs to a quarter of a millivolt: 23 steps, and those of
  // the windows and of the quicker charges beside it. The ringing would take 84,000.
  it("steps a 555's buzzer without ringing on its 10 nF: under 5000 steps for 40 ms", () => {
    const doc = examples.find((e) => e.id === "buzzer-tone-generator")!.build(GRID)
    const loop = new SimLoop()
    loop.setTiming(ADAPTIVE)
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    const steps = runFor(loop, 0.04)
    loop.dispose()
    expect(steps).toBeLessThan(5000)
  })
})

describe("adaptive timing where no step finds a solution", () => {
  // Wired wrongly on purpose: none can be solved at some instant, the first two as their pulse source falls.
  const pulse = (b: ReturnType<typeof builder>) => b.place("pulse-source", 20, 4, { high: "12 V", low: "0 V", freq: "1 kHz", duty: "50", rint: "50 Ω" })
  function sunkenSupply() {
    const b = builder(GRID)
    const gnd = b.place("ground", 0, 40)
    const supply = b.place("dc-source", 0, 0, { value: "2 V", rint: "0.1 Ω", imax: "10 A" })
    const source = pulse(b)
    const amp = b.place("opamp-generic", 80, 31)
    const cap = b.place("capacitor", 60, 9, { value: "10 nF", vmax: "100 V" })
    b.straight(supply, "-", gnd, "GND")
    b.straight(source, "-", gnd, "GND")
    b.straight(supply, "+", amp, "V+")
    for (const pin of ["V-", "IN-", "IN+"]) b.straight(source, "+", amp, pin)
    b.straight(source, "+", cap, "2")
    b.straight(cap, "1", amp, "OUT")
    return b.doc
  }
  function backFedRegulator() {
    const b = builder(GRID)
    const gnd = b.place("ground", 0, 40)
    const supply = b.place("dc-source", 0, 0, { value: "12 V", rint: "0.1 Ω", imax: "10 A" })
    const source = pulse(b)
    const amp = b.place("opamp-lmv358", 50, 9)
    const pnp = b.place("pnp", 80, 1)
    const r = b.place("resistor", 70, 27, { value: "10 kΩ", power: "1" })
    const reg = b.place("lp2985", 110, 12)
    for (const [part, pin] of [[supply, "-"], [source, "-"], [amp, "V-"], [reg, "GND"]] as const) b.straight(part, pin, gnd, "GND")
    for (const [part, pin] of [[amp, "V+"], [amp, "IN+"], [reg, "OUT"]] as const) b.straight(supply, "+", part, pin)
    for (const [part, pin] of [[amp, "IN-"], [pnp, "E"], [r, "2"]] as const) b.straight(source, "+", part, pin)
    b.straight(amp, "OUT", pnp, "B")
    b.straight(amp, "OUT", r, "1")
    for (const pin of ["IN", "EN", "BP"]) b.straight(pnp, "C", reg, pin)
    return b.doc
  }
  function fedByAnother() {
    const b = builder(GRID)
    const gnd = b.place("ground", 0, 40)
    const supply = b.place("dc-source", 0, 0, { value: "3.3 V", rint: "0.1 Ω", imax: "10 A" })
    const [one, two, three] = [b.place("opamp-generic", 50, 9), b.place("opamp-lmv358", 80, 31), b.place("opamp-lmv358", 110, 12)]
    for (const [part, pin] of [[supply, "-"], [one, "V-"], [two, "OUT"], [two, "V-"]] as const) b.straight(part, pin, gnd, "GND")
    for (const [part, pin] of [[one, "V+"], [three, "OUT"]] as const) b.straight(supply, "+", part, pin)
    for (const [part, pin] of [[two, "IN+"], [three, "IN-"]] as const) b.straight(one, "IN+", part, pin)
    for (const [part, pin] of [[two, "V+"], [three, "IN+"], [three, "V+"], [three, "V-"]] as const) b.straight(one, "OUT", part, pin)
    return b.doc
  }
  /** Two op amps' outputs and a source on one net, 1 µF from it to where the second's V- should have a supply. */
  function fighting() {
    const b = builder(GRID)
    const gnd = b.place("ground", 0, 40)
    const supply = b.place("dc-source", 0, 0, { value: "5 V", rint: "0.1 Ω", imax: "10 A" })
    const source = b.place("pulse-source", 20, 4, { high: "5 V", low: "0 V", freq: "1 kHz", duty: "50", rint: "50 Ω" })
    const [one, two] = [b.place("opamp-generic", 50, 9), b.place("opamp-generic", 80, 31)]
    const cap = b.place("capacitor", 110, 12, { value: "1 µF", vmax: "100 V" })
    for (const [part, pin] of [[supply, "-"], [source, "-"], [one, "V-"]] as const) b.straight(part, pin, gnd, "GND")
    for (const part of [one, two]) {
      b.straight(supply, "+", part, "V+")
      b.straight(source, "+", part, "OUT")
    }
    b.straight(source, "+", cap, "2")
    b.straight(cap, "1", two, "V-")
    return b.doc
  }

  it.each([
    ["an op amp whose V- falls from 12 V to ground, its V+ on 2 V", sunkenSupply, 14],
    ["an LP2985 fed at its output, its input behind a PNP that an LMV358 switches", backFedRegulator, 24],
    ["two LMV358s supplied by another op amp's output, that one's input open", fedByAnother, 5],
  ] as const)("goes on all the same, no voltage beyond what the sources add up to: %s", (_, build, sources) => {
    for (const [precision, { id }] of PRECISIONS.entries()) for (const drawn of [false, true]) {
      let most = 0
      const each = (loop: SimLoop) => (most = Math.max(most, ...Object.values(loop.snapshot()!.pinVoltage).map(Math.abs)))
      // Two periods of the pulse source.
      runThrough(build(), 0.002, { mode: "adaptive", precision }, { drawn, each }).dispose()
      expect.soft(most, `${id}, ${drawn ? "in the graph" : "on the bench"}`).toBeLessThan(sources)
    }
  })

  // Newton goes round in circles there at every length, and gets to the solution in smaller moves.
  it("two op amps driving one net against each other are solved in every step", () => {
    for (const [precision, { id }] of PRECISIONS.entries()) {
      let unsolved = 0
      runThrough(fighting(), 0.002, { mode: "adaptive", precision }, { each: (loop) => loop.snapshot()!.converged || unsolved++ }).dispose()
      expect.soft(unsolved, id).toBe(0)
    }
  })
})

describe("adaptive timing and solutions that only look like one", () => {
  /** The highest voltage to ground on a bench's pins until `end`, the steps left unsolved, and the pins at the end. */
  function through(doc: Schematic, end: number, precision: number) {
    let [most, unsolved] = [0, 0]
    const loop = runThrough(doc, end, { mode: "adaptive", precision }, {
      each: (loop) => {
        const { converged, pinVoltage } = loop.snapshot()!
        if (!converged) unsolved++
        most = Math.max(most, ...Object.values(pinVoltage).map(Math.abs))
      },
    })
    const { pinVoltage } = loop.snapshot()!
    loop.dispose()
    return { most, unsolved, pinVoltage }
  }
  function supplied(volts: string) {
    const b = builder(GRID)
    const gnd = b.place("ground", 0, 40)
    const supply = b.place("dc-source", 0, 0, { value: volts, rint: "0.1 Ω", imax: "10 A" })
    const source = b.place("pulse-source", 20, 4, { high: volts, low: "0 V", freq: "5 kHz", duty: "50", rint: "50 Ω" })
    for (const part of [supply, source]) b.straight(part, "-", gnd, "GND")
    return { ...b, gnd, supply, source }
  }

  // Only its body diode ties the drain to anything: an iterate that threw it off once passed for settled at 117 V.
  it("a MOSFET's drain with nothing on it stays between the rails", () => {
    const { doc, place, straight, gnd, supply, source } = supplied("3.3 V")
    const [low, high] = [place("nmos", 50, 9), place("pmos", 80, 31)]
    const cap = place("capacitor", 110, 12, { value: "1 µF", vmax: "100 V" })
    straight(supply, "+", low, "G")
    straight(low, "D", cap, "2")
    straight(cap, "1", gnd, "GND")
    straight(supply, "+", high, "S")
    for (const [part, pin] of [[low, "S"], [high, "G"]] as const) straight(source, "+", part, pin)
    for (const [precision, { id }] of PRECISIONS.entries()) expect.soft(through(doc, 0.001, precision).most, id).toBeLessThan(3.31)
  })

  // An op amp's switching ends the pulse's first step early. What is left of it once began on the
  // trapezoid with the current of the part before, and with no error to size it by: 13 V.
  it("a capacitor's free lead follows its other one up a pulse and down", () => {
    const { doc, place, straight, gnd, supply, source } = supplied("9 V")
    const [amp, reg] = [place("opamp-lm358", 50, 9), place("lp2985", 80, 31)]
    const cap = place("capacitor", 110, 12, { value: "100 nF", vmax: "100 V" })
    for (const [part, pin] of [[amp, "V-"], [reg, "GND"]] as const) straight(part, pin, gnd, "GND")
    for (const pin of ["V+", "OUT"]) straight(supply, "+", amp, pin)
    for (const [part, pin] of [[reg, "IN"], [reg, "EN"], [cap, "1"]] as const) straight(source, "+", part, pin)
    for (const [part, pin] of [[reg, "BP"], [amp, "IN+"]] as const) straight(reg, "OUT", part, pin)
    for (const [precision, { id }] of PRECISIONS.entries()) expect.soft(through(doc, 0.001, precision).most, id).toBeLessThan(9.01)
  })

  // In a picosecond's step 5000 µF are 5·10⁹ S, beside which rounding loses the 10⁻¹⁰ S that hold the
  // whole supply to ground: every step was unsolved, and the bench stood still.
  it("a mains supply that nothing ties to ground charges its 5000 µF and regulates", () => {
    const { doc, place, wire } = builder(GRID)
    const [mains, tr] = [place("ac-source", 0, 0), place("transformer", 5, 0, { value: "230 V", sec: "15 V", va: "50 VA" })]
    const bridge = [0, 4, 8, 12].map((y) => place("diode", 12, y, { value: "1N5408", imax: "3 A", ifsm: "200 A" }))
    const c1 = place("capacitor-polarized", 20, 0, { value: "5000 µF", vmax: "35 V" })
    const [r1, dz] = [place("resistor", 20, 4, { value: "680 Ω" }), place("zener", 20, 8, { value: "12 V" })]
    const [q, c2] = [place("npn", 26, 0), place("capacitor", 32, 0, { value: "10 nF" })]
    wire(mains, "+", tr, "P1")
    wire(mains, "-", tr, "P2")
    for (const [k, half] of (["S1", "S2"] as const).entries()) {
      wire(tr, half, bridge[k], "1")
      wire(bridge[k], "2", c1, "1")
      wire(tr, half, bridge[k + 2], "2")
      wire(bridge[k + 2], "1", c1, "2")
    }
    for (const [part, pin] of [[r1, "1"], [q, "C"]] as const) wire(c1, "1", part, pin)
    for (const [part, pin] of [[dz, "2"], [q, "B"]] as const) wire(r1, "2", part, pin)
    for (const [part, pin] of [[dz, "1"], [c2, "2"]] as const) wire(c1, "2", part, pin)
    wire(q, "E", c2, "1")
    for (const [precision, { id }] of PRECISIONS.entries()) {
      const { most, unsolved, pinVoltage } = through(doc, 0.1, precision)
      expect.soft(unsolved, `${id}: steps without a solution`).toBe(0)
      expect.soft(most, `${id}: no pin past the mains' peak (V)`).toBeLessThan(Math.SQRT2 * 230 + 1)
      expect.soft(pinVoltage[pinKey(q.id, "E")] - pinVoltage[pinKey(c1.id, "2")], `${id}: the Zener's 12 V less one Vbe (V)`).toBeNear(11.4, 0.4)
    }
  })

  // Next to nothing changes in a picosecond, so it may pass where nothing longer does: a bench that
  // tried every length before each of them would stand still.
  it("a bench that solves nothing longer than a picosecond moves on all the same", () => {
    const { doc, place, straight, gnd, source } = supplied("5 V")
    const [r, cap] = [place("resistor", 50, 9, { value: "1 kΩ", power: "1" }), place("capacitor", 80, 31, { value: "10 nF", vmax: "100 V" })]
    straight(source, "+", r, "1")
    straight(r, "2", cap, "1")
    straight(cap, "2", gnd, "GND")
    for (const [precision, { id }] of PRECISIONS.entries()) {
      const attempts = solvingNothingOver(1e-12, () => through(doc, 0.001, precision))
      expect.soft(attempts, `${id}: attempts at 1 ms, of 10⁹ ps`).toBeLessThan(10_000)
    }
  })
})

describe("adaptive timing with a digital part on nets no pad drives", () => {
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
    const b = benchLoop(doc, ADAPTIVE, ["SRCLK", "QHS"].map((pin) => ({ id: pin, a: pinKey(u.id, pin), b: null })))
    b.loop.setLogic(true)
    const store = new LogicStore()
    let steps = 0
    let clock = 0
    return {
      loop: b.loop,
      sw,
      set: b.set,
      steps: () => steps,
      run(seconds: number) {
        const end = b.loop.snapshot()!.time + seconds
        while (b.loop.snapshot()!.time < end - 1e-9) {
          steps += b.loop.advance((clock += 1))
          const { logic, traceProbes } = b.loop.snapshot()!
          if (logic) store.push(logic, traceProbes)
        }
      },
      /** The times a pin turned, up and down or up alone. */
      turns(pin: "SRCLK" | "QHS", rises = false) {
        const { times, levels, count } = store.edges(pin)!
        return Array.from({ length: count }, (_, i) => i).filter((i) => !rises || levels[i] === 1).map((i) => times[i])
      },
    }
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

  it.each(["source", "switch"] as const)("has the part's answer on the circuit its 17 ns after a %s's edge", (clocked) => {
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
    const rises = b.turns("SRCLK", true)
    const lags = b.turns("QHS").filter((t) => t > 1e-3).map((t) => t - rises.findLast((rise) => rise <= t)!)
    expect(lags.length, "QH' moved").toBeGreaterThan(0)
    // SCLS041J: tpd from SRCLK to QH' 17 ns at 4.5 V, a little less at 5 V; the edge itself is placed to the gap.
    for (const lag of lags) expect.soft(lag * 1e9, "from the clock's rise to QH' (ns)").toBeNear(16, 2 + PRECISIONS[ADAPTIVE.precision].gap * 1e9)
  })

  it.each(PRECISIONS.map((p, precision) => ({ id: p.id, precision })))("hands a source's 50 ns pulse on as long as it came, at $id precision", async ({ precision }) => {
    const { doc, place, wire } = builder(GRID)
    const src = place("pulse-source", 0, 0, { high: "3.5 V", low: "0 V", freq: "10 kHz", duty: "0.05", rint: "50 Ω" })
    const rail = place("dc-source", 20, 0, { value: "5 V", rint: "10 mΩ", imax: "5 A" })
    const u = place("74ls04", 60, 0)
    const load = place("resistor", 90, 10, { value: "10 kΩ", power: "0.25" })
    const gnd = place("ground", 0, 60)
    for (const [part, pin] of [[src, "-"], [rail, "-"], [u, "GND"], [load, "2"]] as const) wire(part, pin, gnd, "GND")
    wire(rail, "+", u, "VCC")
    wire(src, "+", u, "1A")
    wire(u, "1Y", load, "1")
    const { x, ys } = await runLoop(doc, [pinKey(u.id, "1A"), pinKey(u.id, "1Y")], 0.25e-3, { mode: "adaptive", precision }, 2e-9)
    const [asked, answered] = [1.05, 1.5].map((level, p) => crossings({ x, y: ys[p] }, level).filter((c) => c.t > 0.05e-3).map((c) => Math.round(c.t * 1e9)))
    expect(asked).toHaveLength(4)
    expect(answered).toHaveLength(4)
    // SDLS029C, typical: low 10 ns after the rise, high 9 ns after the fall.
    for (const [i, at] of answered.entries()) expect.soft(at - asked[i], `edge ${i} (ns)`).toBeNear(i % 2 ? 9 : 10, 4)
  })
})
