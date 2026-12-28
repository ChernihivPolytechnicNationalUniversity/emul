/**
 * The graph's runs (`src/sim/transient.ts`): a bench of its own from power-on, its curves against
 * exact ones, what the firmware and the logic chips on it do, and what it says of ratings.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { EXACT_PROP } from "@/net/air-props"
import { builder } from "@/schematic/builder"
import { circuitOf } from "@/schematic/circuit"
import { nucleoSquare, type Example } from "@/schematic/examples"
import { espKnob } from "@/schematic/examples/esp8266"
import { ttlCounter } from "@/schematic/examples/ttl"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, type PlacedObject } from "@/schematic/types"
import { Esp8266Core } from "@/sim/esp8266-core"
import { amps, graphRun, jumpsOf, valueAt, volts, type Curve } from "../lib/graph-run"
import { exampleBase64, FIRMWARE } from "../lib/firmware"

/** The largest difference between a curve and `exact`, between its points as well as at them. */
function worst(curve: Curve, exact: (t: number) => number, end: number) {
  let most = 0
  for (let k = 0; k <= 20_000; k++) {
    const t = (end * k) / 20_011
    most = Math.max(most, Math.abs(valueAt(curve, t) - exact(t)))
  }
  return most
}

/** A pulse source through 1 Ω and `parts` in series to ground. */
function driven(source: Record<string, string>, ...parts: [def: string, props: Record<string, string>][]) {
  const { doc, place, wire } = builder(GRID)
  const src = place("pulse-source", 0, 0, { high: "5 V", low: "0 V", duty: "50", rint: "1 Ω", ...source })
  const ground = place("ground", 0, 20)
  wire(src, "-", ground, "GND")
  const placed = parts.map(([def, props], i) => place(def, 10 * (i + 1), 0, props))
  placed.forEach((p, i) => wire(i ? placed[i - 1] : src, i ? "2" : "+", p, "1"))
  wire(placed[placed.length - 1], "2", ground, "GND")
  return { doc, src, placed }
}

/** A 12 V coil and its 120 Ω, switched by an NPN's collector with nothing to catch the kick. */
function kick(transistor: Record<string, string> = {}) {
  const { doc, place, wire } = builder(GRID)
  const src = place("pulse-source", 0, 0, { high: "5 V", low: "0 V", freq: "100 Hz", duty: "50", rint: "1 Ω" })
  const base = place("resistor", 10, 0, { value: "1 kΩ", power: "0.25" })
  const q = place("npn", 20, 0, transistor)
  const coil = place("inductor", 30, 0, { value: "10 mH", imax: "1 A" })
  const r = place("resistor", 40, 0, { value: "120 Ω", power: "3" })
  const rail = place("dc-source", 50, 0, { value: "12 V" })
  const ground = place("ground", 0, 20)
  wire(src, "+", base, "1")
  wire(base, "2", q, "B")
  wire(q, "E", ground, "GND")
  wire(q, "C", coil, "2")
  wire(coil, "1", r, "2")
  wire(r, "1", rail, "+")
  wire(rail, "-", ground, "GND")
  wire(src, "-", ground, "GND")
  return { doc, q, coil }
}

describe("curves against exact ones", () => {
  it("an RC behind a square wave: the voltage bends, the current jumps, both within 0.03 % of their swing", () => {
    const tau = 10_001 * 10e-9
    const half = 0.5e-3
    const end = 3e-3
    const bench = driven({ freq: "1 kHz" }, ["resistor", { value: "10 kΩ", power: "0.25" }], ["capacitor", { value: "10 nF", vmax: "16 V" }])
    const [r, c] = bench.placed
    const run = graphRun(bench.doc, { source: volts(bench.src, "+"), out: volts(c, "1"), across: volts(r, "1", [r, "2"]), i: amps(r, "1") }, end)
    expect([run.state, run.time, run.unsettled, run.warnings, run.missing]).toEqual(["done", end, null, [], []])
    const out = (t: number) => {
      let v = 0
      let from = 0
      let high = 5
      for (; t >= from + half; from += half, high = 5 - high) v = high + (v - high) * Math.exp(-half / tau)
      return { v: high + (v - high) * Math.exp(-(t - from) / tau), high }
    }
    const i = (t: number) => (out(t).high - out(t).v) / 10_001
    expect.soft(worst(run.curves.out, (t) => out(t).v, end) / 5, "the capacitor").toBeLessThan(3e-4)
    expect.soft(worst(run.curves.i, i, end) / 0.5e-3, "the current").toBeLessThan(3e-4)
    expect.soft(worst(run.curves.across, (t) => 10_000 * i(t), end) / 5, "between two pins").toBeLessThan(3e-4)
    // The edges stand upright, each at its own time; what a capacitor holds has none.
    for (const [name, curve] of Object.entries({ source: run.curves.source, i: run.curves.i, across: run.curves.across }))
      expect.soft(jumpsOf(curve).map((j) => Math.round(j.t * 1e12)), name).toEqual([0.5e9, 1e9, 1.5e9, 2e9, 2.5e9])
    expect.soft(jumpsOf(run.curves.out)).toEqual([])
    expect(run.curves.source.t.length, "a source at rest between its edges needs few points").toBeLessThan(120)
  })

  it("a ringing LC: 10 mH, 100 nF and 100 Ω within 0.03 % of the exact decay", () => {
    const end = 4e-3
    const bench = driven({ freq: "100 Hz" }, ["resistor", { value: "99 Ω", power: "1" }], ["inductor", { value: "10 mH", imax: "1 A" }], ["capacitor", { value: "100 nF", vmax: "50 V" }])
    const [, l, c] = bench.placed
    const run = graphRun(bench.doc, { out: volts(c, "1"), i: amps(l, "1"), coil: volts(l, "1", [l, "2"]) }, end)
    const a = 100 / 2 / 10e-3
    const w = Math.sqrt(1 / (10e-3 * 100e-9) - a * a)
    const v = (t: number) => 5 * (1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t)))
    const i = (t: number) => (5 / (w * 10e-3)) * Math.exp(-a * t) * Math.sin(w * t)
    expect.soft(worst(run.curves.out, v, end) / 5, "the capacitor").toBeLessThan(3.5e-4)
    expect.soft(worst(run.curves.i, i, end) / (5 / (w * 10e-3)), "the coil's current").toBeLessThan(3.5e-4)
    expect.soft(worst(run.curves.coil, (t) => 5 - 100 * i(t) - v(t), end) / 5, "the coil's voltage").toBeLessThan(3.5e-4)
  })

  it("a sine of 0.1 mV behind an amplifier, as round as a large one", () => {
    const { doc, place, wire } = builder(GRID)
    const src = place("ac-source", 0, 0, { value: "100 µV", freq: "1 kHz", rint: "1 mΩ" })
    const [vcc, vee] = ["12 V", "-12 V"].map((value, i) => place("dc-source", 40 + 10 * i, 0, { value }))
    const u = place("opamp-generic", 20, 0)
    const [rg, rf] = ["1 kΩ", "99 kΩ"].map((value, i) => place("resistor", 14 + 10 * i, 20, { value }))
    const ground = place("ground", 0, 40)
    for (const [part, pin] of [[src, "-"], [vcc, "-"], [vee, "-"], [rg, "1"]] as const) wire(part, pin, ground, "GND")
    wire(vcc, "+", u, "V+")
    wire(vee, "+", u, "V-")
    wire(src, "+", u, "IN+")
    wire(rg, "2", u, "IN-")
    wire(rf, "1", u, "IN-")
    wire(rf, "2", u, "OUT")
    const end = 3e-3
    const run = graphRun(doc, { out: volts(u, "OUT") }, end)
    // A hundred times as much, behind by the time its 10 MHz leave such a gain, from rest.
    const [w, tau, peak] = [2 * Math.PI * 1e3, 100 / (2 * Math.PI * 10e6), 100 * 100e-6 * Math.SQRT2]
    const behind = Math.atan(w * tau)
    const out = (t: number) => peak * Math.cos(behind) * (Math.sin(w * t - behind) + Math.sin(behind) * Math.exp(-t / tau))
    // Forty steps to a period: the lines between them leave a sine by 1 − cos(π / 40), 0.31 %.
    expect(worst(run.curves.out, out, end) / peak).toBeLessThan(4e-3)
  })

  it("a 555 turns where its thresholds are, and its output's edges stand upright", () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("dc-source", 0, 0, { value: "9 V" })
    const u = place("ne555", 20, 0)
    const ra = place("resistor", 10, 0, { value: "10 kΩ", power: "0.25" })
    const rb = place("resistor", 10, 10, { value: "10 kΩ", power: "0.25" })
    const c = place("capacitor", 10, 20, { value: "10 nF", vmax: "16 V" })
    const ground = place("ground", 0, 40)
    for (const pin of ["VCC", "RESET"]) wire(u, pin, rail, "+")
    for (const [part, pin] of [[rail, "-"], [u, "GND"], [c, "2"]] as const) wire(part, pin, ground, "GND")
    wire(rail, "+", ra, "1")
    wire(ra, "2", rb, "1")
    wire(u, "DIS", ra, "2")
    wire(rb, "2", c, "1")
    for (const pin of ["TRIG", "THRES"]) wire(u, pin, c, "1")
    const run = graphRun(doc, { out: volts(u, "OUT"), cap: volts(c, "1") }, 3e-3)
    const { cap, out } = run.curves
    const flips = jumpsOf(out).filter((j) => Math.abs(j.to - j.from) > 5)
    expect(flips.length).toBeGreaterThan(20)
    // Between flips it never slopes from one level to the other.
    for (let k = 1; k < out.t.length; k++) if (out.t[k] > out.t[k - 1] && out.t[k] > 1e-6) expect(Math.abs(out.v[k] - out.v[k - 1])).toBeLessThan(0.5)
    for (const { t, from } of flips.slice(1)) expect.soft(valueAt(cap, t), `the capacitor at ${t * 1e6} µs`).toBeNearRel(from > 4 ? 6 : 3, 2e-3)
    const rise = flips.filter((j) => j.to > j.from).map((j) => j.t)
    const period = (rise[rise.length - 1] - rise[1]) / (rise.length - 2)
    expect(period, "0.693 · (RA + 2·RB) · C").toBeNearRel(Math.log(2) * 30e3 * 10e-9, 0.02)
  })

  it("a wire's current is the current of the pin it ends on", () => {
    const bench = driven({ freq: "1 kHz" }, ["resistor", { value: "1 kΩ", power: "0.25" }], ["capacitor", { value: "100 nF", vmax: "16 V" }])
    const [r, c] = bench.placed
    const between = circuitOf(bench.doc).flow.runs.find((run) => [run.a, run.b].every((end) => end.includes(r.id) || end.includes(c.id)))!
    const run = graphRun(bench.doc, { wire: { kind: "wire", wire: between.id }, into: amps(c, "1") }, 2e-3)
    const sign = between.b.includes(c.id) ? 1 : -1
    expect(Math.max(...run.curves.into.v)).toBeNearRel(5e-3, 0.01)
    expect(worst(run.curves.wire, (t) => sign * valueAt(run.curves.into, t), 2e-3)).toBeLessThan(1e-6)
  })
})

describe("what breaks on the bench works on here", () => {
  it("names an overloaded resistor once, when it would have burnt out, and lets it conduct on", () => {
    const { doc, place, wire } = builder(GRID)
    const src = place("dc-source", 0, 0, { value: "5 V" })
    const r = place("resistor", 10, 0, { value: "10 Ω", power: "0.25" })
    const ground = place("ground", 0, 20)
    wire(src, "+", r, "1")
    wire(r, "2", ground, "GND")
    wire(src, "-", ground, "GND")
    const run = graphRun(doc, { i: amps(r, "1") }, 20)
    expect(run.warnings).toHaveLength(1)
    expect(run.warnings[0]).toMatchObject({ object: r.id, ref: "R1", reason: "power 2.27 W exceeds the 250.00 mW rating" })
    // 2.27 W warms it toward 9.07 times its rating with a time constant of 40 s.
    expect(run.warnings[0].at).toBeNear(-40 * Math.log(1 - 1 / 9.07), 0.01)
    expect(valueAt(run.curves.i, 20)).toBeNearRel(0.476, 1e-3)
  })

  it("a coil a transistor lets go: the transistor breaks down, which is named, until the coil has no current left", () => {
    const { doc, q, coil } = kick()
    const run = graphRun(doc, { c: volts(q, "C"), i: amps(coil, "1") }, 9e-3)
    const { c, i } = run.curves
    expect(run.warnings).toHaveLength(1)
    expect(run.warnings[0].reason).toMatch(/^voltage .* exceeds the 45\.00 V rating$/)
    expect(run.warnings[0].at, "once the base has let go").toBeNear(5.001e-3, 1e-6)
    expect(valueAt(i, 4.99e-3), "on: 12 V over the 120 Ω, the saturated transistor in series").toBeNear(95e-3, 1e-3)
    // With its base open it breaks down at a fifth over its rating, 54 V, and at 92 V with none of the avalanche in its base.
    const held = c.v.filter((_, k) => c.t[k] > 5.001e-3 && c.t[k] < 5.015e-3)
    expect(Math.min(...held)).toBeGreaterThan(54)
    expect(Math.max(...c.v)).toBeLessThan(93)
    // What the coil gives up is what is across it over time: L·di = −(V − 12 V + R·i)·dt.
    const gone = i.t[i.v.findIndex((amps, k) => i.t[k] > 5.001e-3 && amps < 1e-3)]
    let flux = 0
    for (let t = 5.001e-3; t < gone; t += 1e-8) flux += (valueAt(c, t) - 12 + 120 * valueAt(i, t)) * 1e-8
    expect(gone - 5.001e-3, "95 mA through 10 mH against 50 V").toBeNear(16.5e-6, 1e-6)
    expect(flux).toBeNearRel(10e-3 * (valueAt(i, 5.001e-3) - valueAt(i, gone)), 0.005)
    for (const t of [6e-3, 9e-3]) expect.soft(valueAt(c, t), `the collector at ${t * 1e3} ms`).toBeNear(12, 0.05)
  })

  it("a coil that a switch with neither charge nor breakdown lets go: its current ends there", () => {
    const { doc, q, coil } = kick({ ft: "0 Hz", ccb: "0 F", ceb: "0 F", ts: "0 s", vcemax: "100 MV" })
    const { c, i } = graphRun(doc, { c: volts(q, "C"), i: amps(coil, "1") }, 9e-3).curves
    expect(Math.max(...c.v), "off: 95 mA with nowhere to go").toBeGreaterThan(200)
    // The next step used to carry half the kick on: −185 mA through the coil and the collector at −48 V.
    expect(Math.min(...i.v), "it never runs backward").toBeGreaterThan(-1e-6)
    expect(Math.min(...c.v)).toBeGreaterThan(0)
    for (const t of [5.01e-3, 6e-3, 9e-3]) expect.soft(valueAt(c, t), `the collector at ${t * 1e3} ms`).toBeNear(12, 0.05)
  })
})

describe("the bench a run gets", () => {
  /** An example with firmware on U1. */
  const programmed = (example: Example, firmware: string, firmwareData = exampleBase64(firmware)) => {
    const doc = example.build(GRID)
    const board = doc.objects.find((o) => o.props?.ref === "U1")!
    board.props = { ...board.props, firmware, firmwareData }
    return { doc, board }
  }

  /** A pin by the name printed at it. */
  const printed = (part: PlacedObject, label: string) => volts(part, getDef(part.def)!.pins.find((p) => p.label === label || p.id === label)!.id)

  it("runs the firmware from power-on: the signal generator's 1 kHz and 250 Hz on their pins", () => {
    const { doc, board } = programmed(nucleoSquare, "nucleo-square.elf")
    const run = graphRun(doc, { d13: printed(board, "D13"), d33: printed(board, "D33"), idle: printed(board, "D7") }, 30e-3)
    expect(run.missing, "a pin with nothing on it is there to read as well").toEqual([])
    for (const [curve, hertz] of [[run.curves.d13, 1000], [run.curves.d33, 250]] as const) {
      const rises = jumpsOf(curve).filter((j) => j.to - j.from > 2)
      expect.soft(rises[0].to, "a driven pin's high level").toBeGreaterThan(2.9)
      expect.soft(rises.length).toBeGreaterThan(4)
      expect.soft((rises.length - 1) / (rises[rises.length - 1].t - rises[0].t)).toBeNearRel(hertz, 0.01)
    }
  })

  it("names the pin of a board that is past its rating, 5 V on a NodeMCU's D6", () => {
    const { doc, place, wire } = builder(GRID)
    const board = place("nodemcu-devkit", 0, 0)
    wire(board, "J1-15", board, "J2-9")
    const run = graphRun(doc, { d6: volts(board, "J2-9") }, 20e-3, { parts: { [partKey(board.id, "USB")]: { on: true } } })
    expect(run.warnings.map((w) => w.object)).toEqual([board.id])
    expect(run.warnings[0].reason).toMatch(/^Pin D6: voltage .* exceeds the .* rating$/)
    expect(valueAt(run.curves.d6, 20e-3), "and the board works on").toBeGreaterThan(4.5)
  })

  it("runs an ESP8266 with every edge at its time, as under the scope, and tells that it finds no Wi-Fi", () => {
    const told = vi.spyOn(Esp8266Core.prototype, "configure")
    const { doc } = programmed(espKnob, "esp-knob.elf", readFileSync(join(FIRMWARE, "prebuilt", "esp-knob.U1.elf")).toString("base64"))
    const servo = doc.objects.find((o) => o.def === "servo-sg90")!
    const run = graphRun(doc, { sig: volts(servo, "SIG") }, 0.4)
    expect(told.mock.lastCall![0]).toHaveProperty(EXACT_PROP)
    told.mockRestore()
    expect(run.offline).toEqual(["U1"])
    // The knob stands in the middle: 1.5 ms every 20 ms, from when the sketch attaches the servo.
    const jumps = jumpsOf(run.curves.sig).filter((j) => Math.abs(j.to - j.from) > 2)
    const rises = jumps.filter((j) => j.to > j.from).map((j) => j.t)
    expect(rises.length).toBeGreaterThan(5)
    for (let i = 1; i < rises.length; i++) {
      expect.soft(rises[i] - rises[i - 1]).toBeNear(20e-3, 10e-6)
      expect.soft(jumps.find((j) => j.t > rises[i - 1])!.t - rises[i - 1]).toBeNear(1.5e-3, 20e-6)
    }
  })

  it("does the same thing however often it is asked how far it is", () => {
    const once = (slice: number) => {
      const { doc, board } = programmed(nucleoSquare, "nucleo-square.elf")
      const r = doc.objects.find((o) => o.def === "resistor")!
      return graphRun(doc, { d13: printed(board, "D13"), i: amps(r, "1") }, 8e-3, { slice })
    }
    const [whole, windows] = [once(1e9), once(0)]
    expect(whole.curves.d13.t.length).toBeGreaterThan(20)
    expect(windows).toEqual(whole)
  })

  it("runs the logic chips: a 74LS90 divides its clock by two and by ten", () => {
    const doc = ttlCounter.build(GRID)
    const clock = doc.objects.find((o) => o.def === "pulse-source")!
    clock.props = { ...clock.props, freq: "2 kHz" }
    const counter = doc.objects.find((o) => o.def === "74ls90")!
    const run = graphRun(doc, { clock: volts(clock, "+"), qa: volts(counter, "QA"), qd: volts(counter, "QD") }, 41e-3)
    const falls = (c: Curve) => jumpsOf(c).filter((j) => j.from - j.to > 2)
    expect(falls(run.curves.clock)).toHaveLength(82)
    // It wakes up in any of its sixteen states, those outside the count included: the first of QD's falls may come early.
    for (const [curve, clocks, least] of [[run.curves.qa, 2, 38], [run.curves.qd, 10, 6]] as const) {
      const at = falls(curve).map((j) => j.t).slice(1)
      expect(at.length).toBeGreaterThanOrEqual(least)
      for (let i = 1; i < at.length; i++) expect.soft(at[i] - at[i - 1]).toBeNear(clocks * 0.5e-3, 1e-6)
    }
  })

  it("takes the switches as they stand", () => {
    const { doc, place, wire } = builder(GRID)
    const src = place("dc-source", 0, 0, { value: "5 V" })
    const s = place("switch", 10, 0)
    const r = place("resistor", 20, 0, { value: "1 kΩ", power: "0.25" })
    const ground = place("ground", 0, 20)
    wire(src, "+", s, "1")
    wire(s, "2", r, "1")
    wire(r, "2", ground, "GND")
    wire(src, "-", ground, "GND")
    const at = (on: boolean) => valueAt(graphRun(doc, { v: volts(r, "1") }, 1e-3, { parts: { [partKey(s.id, "SW")]: { on } } }).curves.v, 1e-3)
    expect(at(false)).toBeNear(0, 1e-3)
    expect(at(true)).toBeNear(5, 0.01)
  })

  it("says which curves are not in the circuit and draws the others", () => {
    const bench = driven({ freq: "1 kHz" }, ["resistor", { value: "1 kΩ", power: "0.25" }])
    const run = graphRun(bench.doc, { gone: { kind: "wire", wire: "none" }, nowhere: { kind: "voltage", a: "no:1", b: null }, v: volts(bench.src, "+") }, 1e-3)
    expect(run.missing).toEqual(["gone", "nowhere"])
    expect(valueAt(run.curves.v, 0.2e-3)).toBeNear(5, 0.01)
  })

  it("stops where its curves hold as many points as a run may keep", () => {
    const bench = driven({ freq: "10 kHz" }, ["resistor", { value: "1 kΩ", power: "0.25" }], ["capacitor", { value: "10 nF", vmax: "16 V" }])
    const run = graphRun(bench.doc, { out: volts(bench.placed[1], "1") }, 1, { maxPoints: 5000 })
    expect(run.state).toBe("full")
    expect(run.time).toBeLessThan(0.1)
    expect(run.curves.out.t.length).toBeGreaterThanOrEqual(5000)
    expect(run.curves.out.t.length).toBeLessThan(6000)
    expect(run.curves.out.t[run.curves.out.t.length - 1]).toBe(run.time)
  })
})
