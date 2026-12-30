/**
 * The AC analysis (`src/sim/ac.ts`) against the formulas of textbook circuits, in complex numbers;
 * the points it chooses; what of the bench it holds; what it says of a circuit it has no response
 * for; and that a small sine in a run over time shows the same.
 */
import { describe, expect, it } from "vitest"
import { circuitOf } from "@/schematic/circuit"
import { allDefs, getDef } from "@/schematic/registry"
import { pinKey, type PlacedObject } from "@/schematic/types"
import { chemistryById } from "@/sim/battery"
import { solveComplex } from "@/sim/complex-solve"
import type { CurveSource } from "@/sim/graph-curve"
import { NOMINAL, thermalVolts } from "@/sim/devices"
import { saturationCurrent } from "@/sim/junction"
import type { GpioState } from "@/sim/netlist"
import { acInputs } from "@/sim/sweeps"
import { response } from "../lib/ac-run"
import { atRest, bench } from "../lib/dc-run"
import { amps, graphRun, valueAt, volts } from "../lib/graph-run"

type Complex = readonly [re: number, im: number]
type Term = number | Complex

const complex = (x: Term): Complex => (typeof x === "number" ? [x, 0] : x)
const plus = (...terms: Term[]): Complex => terms.map(complex).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0])
const times = (...terms: Term[]): Complex => terms.map(complex).reduce((a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], [1, 0])
const over = (x: Term, y: Term): Complex => {
  const [re, im] = complex(y)
  return times(x, [re / (re * re + im * im), -im / (re * re + im * im)])
}
const parallel = (...ohms: Term[]) => over(1, plus(...ohms.map((z) => over(1, z))))
const decibels = (x: Term) => 20 * Math.log10(Math.hypot(...complex(x)))
const degrees = (x: Term) => (Math.atan2(complex(x)[1], complex(x)[0]) * 180) / Math.PI
/** Between two angles, the short way round. */
const turn = (a: number, b: number) => Math.abs(((((b - a) % 360) + 540) % 360) - 180)

/** Figures of a transistor and a diode that hold no charge: as quick as the live bench's. */
const QUICK_TRANSISTOR = { ft: "0 Hz", ccb: "0 F", ceb: "0 F", ts: "0 s" }
const QUICK_DIODE = { cj: "0 F", trr: "0 s" }

type Response = ReturnType<typeof response>

/** A curve against its formula in s = jω, at each of its points and half way between any two, where it is drawn as a straight line. */
function expectFollows(answer: Response, id: string, formula: (s: Complex) => Term, within = 1e-4) {
  const { gain, phase } = answer.curve(id)
  const want = (hz: number) => formula([0, 2 * Math.PI * hz])
  const worst = { dB: 0, degrees: 0, "dB between": 0, "degrees between": 0 }
  const miss = (key: keyof typeof worst, by: number) => (worst[key] = Math.max(worst[key], by))
  answer.f.forEach((f, k) => {
    miss("dB", Math.abs(gain[k] - decibels(want(f))))
    miss("degrees", turn(phase[k], degrees(want(f))))
    if (!k) return
    const half = want(Math.sqrt(f * answer.f[k - 1]))
    miss("dB between", Math.abs((gain[k] + gain[k - 1]) / 2 - decibels(half)))
    miss("degrees between", turn((phase[k] + phase[k - 1]) / 2, degrees(half)))
  })
  for (const [key, most] of [["dB", within], ["degrees", 10 * within], ["dB between", 0.02], ["degrees between", 0.2]] as const) expect.soft(worst[key], `${id}, ${key}`).toBeLessThan(most)
}

/** A drawing with a sine source, "+" of which `signal` is; its ohms are too few to matter but for the sharpest of circuits. */
function driven(props: Record<string, string> = {}) {
  const b = bench()
  const signal = b.add("ac-source", { value: "1 V", freq: "1 kHz", rint: "1 mΩ", imax: "100 A", ...props })
  b.ground(signal, "-")
  /** The parts one after the other from the signal to ground. */
  const chain = (...parts: PlacedObject[]) => {
    b.wire(signal, "+", parts[0], "1")
    parts.slice(1).forEach((part, i) => b.wire(parts[i], "2", part, "1"))
    b.ground(parts[parts.length - 1], "2")
  }
  return { ...b, signal, chain }
}

describe("a frequency response", () => {
  it("is a low-pass's: 3 dB down and 45° behind at 1 / 2πRC, its current the other way round", () => {
    const { doc, signal, chain, add, resistor } = driven()
    const [r, c] = [resistor("1 kΩ"), add("capacitor", { value: "100 nF" })]
    chain(r, c)
    const between = circuitOf(doc).flow.runs.find((run) => [run.a, run.b].every((end) => end.includes(r.id) || end.includes(c.id)))!
    const out = response(doc, signal, { in: volts(signal, "+"), c: volts(c, "1"), r: volts(r, "1", [r, "2"]), into: amps(r, "1"), back: amps(c, "2"), wire: { kind: "wire", wire: between.id } }, [1, 1e6])
    expect([out.state, out.silent, out.missing, out.ideal, out.warnings]).toEqual(["rest", [], [], [], []])
    const [ohms, farads] = [1000.001, 100e-9]
    const h = (s: Complex) => over(1, plus(1, times(s, ohms * farads)))
    expectFollows(out, "c", h)
    expectFollows(out, "into", (s) => times(s, farads, h(s)))
    expectFollows(out, "back", (s) => times(-1, s, farads, h(s)))
    expectFollows(out, "wire", (s) => times(between.b.includes(c.id) ? 1 : -1, s, farads, h(s)))
    expectFollows(out, "r", (s) => times(s, 1000 * farads, h(s)))
    const [gain, phase] = out.at("c", 1 / (2 * Math.PI * ohms * farads))
    expect.soft(gain).toBeNear(-3.0103, 0.01)
    expect.soft(phase).toBeNear(-45, 0.1)
    expect.soft(out.at("in", 1), "the input is 1 V, whatever the source is set to").toEqual([expect.closeTo(0, 5), expect.closeTo(0, 3)])
  })

  it("goes over a resonance and on through its half turn of phase", () => {
    const { doc, signal, chain, add, resistor } = driven({ rint: "1 Ω" })
    const [r, l, c] = [resistor("9 Ω"), add("inductor", { value: "10 mH" }), add("capacitor", { value: "1 µF" })]
    chain(r, l, c)
    const out = response(doc, signal, { c: volts(c, "1"), l: volts(l, "1", [l, "2"]), i: amps(l, "1"), both: volts(l, "1") }, [10, 1e6])
    const below = (s: Complex) => plus(1, times(s, 10e-6), times(s, s, 10e-9))
    expectFollows(out, "c", (s) => over(1, below(s)))
    expectFollows(out, "l", (s) => over(times(s, s, 10e-9), below(s)))
    expectFollows(out, "i", (s) => over(times(s, 1e-6), below(s)))
    const { phase } = out.curve("c")
    expect(phase[phase.length - 1], "it is not wrapped round to +180°").toBeNear(-180, 0.1)
    expect(Math.max(...out.curve("c").gain), "Q = 10").toBeNear(20, 0.02)
    expect(out.at("l", 10)[1], "two integrations behind it starts half a turn ahead").toBeNear(180, 0.1)
    // Of coil and capacitor together nothing is left there, but what the nearest point is off by.
    const { gain } = out.curve("both")
    const off = Array.from(out.f, (f, k) => {
      const s: Complex = [0, 2 * Math.PI * f]
      return Math.abs(gain[k] - decibels(over(plus(1, times(s, s, 10e-9)), below(s))))
    })
    expect(Math.min(...gain)).toBeLessThan(-100)
    expect(Math.max(...off)).toBeLessThan(1e-3)
  })

  it("goes on past a half turn, as three low-passes in a row do", () => {
    const { doc, signal, chain, add, ground, resistor, wire } = driven()
    const [r1, r2, r3, ...caps] = [...Array.from({ length: 3 }, () => resistor("1 kΩ")), ...Array.from({ length: 3 }, () => add("capacitor", { value: "100 nF" }))]
    chain(r1, r2, r3, caps[2])
    for (const [r, c] of [[r1, caps[0]], [r2, caps[1]]]) {
      wire(r, "2", c, "1")
      ground(c, "2")
    }
    const out = response(doc, signal, { v: volts(caps[2], "1") }, [10, 1e6])
    expectFollows(out, "v", (s) => {
      const x = times(s, 1e-4)
      return over(1, plus(1, times(6, x), times(5, x, x), times(x, x, x)))
    })
    const { phase } = out.curve("v")
    expect(phase[phase.length - 1]).toBeNear(-270, 1)
  })

  it("follows a phase that turns where the gain does not, an all-pass's", () => {
    const { doc, signal, chain, add, resistor } = driven()
    const [upper, lower, l, c, r] = [resistor("1 kΩ"), resistor("1 kΩ"), add("inductor", { value: "1 H" }), add("capacitor", { value: "10 nF" }), resistor("1 kΩ")]
    chain(upper, lower)
    chain(l, c, r)
    // Half the signal less what a resonance of Q = 10 passes: half of it at any frequency, turned once round.
    const out = response(doc, signal, { v: volts(lower, "1", [r, "1"]) }, [10, 1e6])
    const passed = (s: Complex) => over(times(s, 1e-5), plus(1, times(s, 1e-5), times(s, s, 1e-8)))
    expectFollows(out, "v", (s) => plus(0.5, times(-1, passed(s))))
    const { gain, phase } = out.curve("v")
    for (const at of gain) expect.soft(at).toBeNear(decibels(0.5), 1e-3)
    expect(phase[phase.length - 1]).toBeNear(-360, 1)
  })

  it("finds a quartz crystal's resonance, a 46,000th of its frequency wide, as a peak and as a notch", () => {
    // A watch crystal by its equivalent circuit, 35 kΩ in all: its reactances of 1.6 GΩ stand no leak.
    const crystal = () => {
      const b = driven()
      return { ...b, l: b.add("inductor", { value: "7.86 kH" }), c: b.add("capacitor", { value: "0.003 pF" }), r: b.resistor("35 kΩ") }
    }
    const ohms = (s: Complex) => plus(35e3, times(s, 7860), over(1, times(s, 3e-15)))
    const through = crystal()
    through.chain(through.l, through.c, through.r)
    const peak = response(through.doc, through.signal, { v: volts(through.r, "1") }, [1, 1e6])
    expectFollows(peak, "v", (s) => over(35e3, plus(1e-3, ohms(s))))
    expect(Math.max(...peak.curve("v").gain)).toBeNear(0, 0.01)
    // Across a signal it lets all of it be but for a notch, between two points that know nothing of it.
    const across = crystal()
    across.chain(across.resistor("100 kΩ"), across.l, across.c, across.r)
    const notch = response(across.doc, across.signal, { v: volts(across.l, "1") }, [1, 1e6])
    expectFollows(notch, "v", (s) => over(ohms(s), plus(100e3 + 1e-3, ohms(s))))
    expect(Math.min(...notch.curve("v").gain)).toBeNear(decibels(35 / 135), 0.01)
  })

  it("is an op amp's within its loop: ten times inverted up to a tenth of its bandwidth", () => {
    const { doc, signal, add, source, ground, resistor, wire } = driven()
    const [vcc, vee, u, rg, rf] = [source("12 V"), source("-12 V"), add("opamp-generic"), resistor("10 kΩ"), resistor("100 kΩ")]
    wire(vcc, "+", u, "V+")
    wire(vee, "+", u, "V-")
    ground(u, "IN+")
    wire(signal, "+", rg, "1")
    wire(rg, "2", u, "IN-")
    wire(rf, "1", u, "IN-")
    wire(rf, "2", u, "OUT")
    const out = response(doc, signal, { v: volts(u, "OUT") }, [1, 1e8])
    const gain = (s: Complex) => over(1, plus(1e-6, over(s, 2 * Math.PI * 10e6)))
    /** The output, and through its 10 Ω the feedback, about the summing point. */
    expectFollows(out, "v", (s) => {
      const summing = over(plus(1 / 100e3, 1 / 10), plus(1 / 100e3, times(-1 / 10, gain(s))))
      return over(100 / 110, plus(summing, -10 / 110))
    })
    expect.soft(out.at("v", 1), "of the two ends of half a turn the upper").toEqual([expect.closeTo(20, 3), expect.closeTo(180, 2)])
    expect.soft(out.at("v", 10e6 / 11)[0]).toBeNear(17, 0.05)
    expect.soft(out.ideal, "it has a bandwidth of its own").toEqual([])
  })

  it("is a transistor's about the current it rests at, and a diode's about its own", () => {
    const { doc, signal, add, source, ground, resistor, wire } = driven({ offset: "2 V" })
    const [rail, rb, q, rc, re, ce, d, rd] = [source("12 V"), resistor("10 kΩ"), add("npn", { rc: "0 Ω", ...QUICK_TRANSISTOR }), resistor("4.7 kΩ"), resistor("1 kΩ"), add("capacitor", { value: "10 µF" }), add("diode", QUICK_DIODE), resistor("2.2 kΩ")]
    wire(signal, "+", rb, "1")
    wire(rb, "2", q, "B")
    wire(rail, "+", rc, "1")
    wire(rc, "2", q, "C")
    wire(q, "E", re, "1")
    wire(q, "E", ce, "1")
    ground(re, "2")
    ground(ce, "2")
    wire(signal, "+", rd, "1")
    wire(rd, "2", d, "1")
    ground(d, "2")
    const rest = atRest(doc)
    const beta = Number(getDef("npn")!.defaults!.beta)
    const vt = thermalVolts(NOMINAL)
    const rpi = (beta * vt) / rest.amps(q, "C")
    const out = response(doc, signal, { c: volts(q, "C"), b: amps(q, "B"), e: amps(q, "E"), d: volts(d, "1") }, [0.1, 1e6])
    const ib = (s: Complex) => over(1, plus(10e3 + rpi, times(beta + 1, parallel(1000, over(1, times(s, 10e-6))))))
    expectFollows(out, "b", ib, 1e-3)
    expectFollows(out, "e", (s) => times(-(beta + 1), ib(s)), 1e-3)
    expectFollows(out, "c", (s) => times(-beta * 4700, ib(s)), 1e-3)
    const slope = (1.8 * vt) / (rest.amps(d, "1") + saturationCurrent(0.7, 1.8, vt))
    expectFollows(out, "d", () => slope / (2200.001 + slope), 1e-3)
    expect(out.ideal, "neither has a frequency limit here").toEqual(["Q1", "D1"])
  })

  it("of a transistor with its junctions' charge falls off where that charge says", () => {
    const { doc, signal, add, source, ground, resistor, wire } = driven({ offset: "0.7 V" })
    const [rail, rb, q, rc] = [source("5 V"), resistor("1 kΩ"), add("npn", { rc: "0 Ω", ft: "0 Hz", ccb: "3 pF", ceb: "0 F", ts: "0 s" }), resistor("1 kΩ")]
    wire(signal, "+", rb, "1")
    wire(rb, "2", q, "B")
    wire(rail, "+", rc, "1")
    wire(rc, "2", q, "C")
    ground(q, "E")
    const rest = atRest(doc)
    const [gm, back] = [rest.amps(q, "C") / thermalVolts(NOMINAL), rest.volts(q, "C") - rest.volts(q, "B")]
    const rpi = Number(getDef("npn")!.defaults!.beta) / gm
    // 3 pF at 10 V, by SPICE's 0.75 V and a third for the junction.
    const farads = 3e-12 * ((0.75 + 10) / (0.75 + back)) ** 0.33
    const out = response(doc, signal, { c: volts(q, "C") }, [1e3, 1e9])
    // Its own two nodes: the base's, with 1 kΩ and rπ, and the collector's, with 1 kΩ, and the farads from one to the other.
    expectFollows(out, "c", (s) => {
      const [y, base, collector] = [times(s, farads), plus(1 / 1000.001, 1 / rpi), 1 / 1000.001]
      return over(times(plus(y, -gm), 1 / 1000.001), plus(times(plus(base, y), plus(collector, y)), times(-1, y, plus(y, -gm))))
    }, 1e-3)
    expect(out.ideal, "it has a limit of its own").toEqual([])
  })

  it("is a transformer's: its ratio between the corner of its core and what its copper takes", () => {
    const { doc, signal, add, ground, resistor, wire } = driven()
    const [t, load] = [add("transformer", { value: "230 V", sec: "12 V", rp: "200 Ω", rs: "1 Ω", lm: "50 H" }), resistor("100 Ω")]
    wire(signal, "+", t, "P1")
    ground(t, "P2", "S2")
    wire(t, "S1", load, "1")
    ground(load, "2")
    const out = response(doc, signal, { v: volts(load, "1") }, [0.01, 1e3])
    const n = 12 / 230
    expectFollows(out, "v", (s) => {
      const across = parallel(times(s, 50), 101 / n ** 2)
      return times(n * (100 / 101), over(across, plus(200, across)))
    }, 1e-3)
  })

  it("has a battery's diffusion in it, which only a slow signal sees", () => {
    const { doc, signal, add, resistor, ground, wire } = driven({ offset: "3.7 V" })
    const [r, bat] = [resistor("1 Ω"), add("battery", { chem: "li-ion", soc: "50", rint: "200 mΩ" })]
    wire(signal, "+", r, "1")
    wire(r, "2", bat, "+")
    ground(bat, "-")
    const out = response(doc, signal, { v: volts(bat, "+") }, [1e-5, 1e3])
    const { r1, tau1, r2, tau2 } = chemistryById("li-ion").polarization
    // The engine keeps a cell's resistance in steps of 1 %: taken from the fast end.
    const share = 10 ** (out.at("v", 1e3)[0] / 20)
    const cell = (1.001 * share) / (1 - share)
    expect(cell).toBeNearRel(0.2, 0.2)
    const ohms = (s: Complex) => times(cell, plus(1, over(r1, plus(1, times(s, tau1))), over(r2, plus(1, times(s, tau2)))))
    expectFollows(out, "v", (s) => over(ohms(s), plus(1.001, ohms(s))), 1e-3)
  })
})

describe("the input", () => {
  /** Two sources of `defs` into 1 kΩ each, and those into 1 kΩ to ground. */
  const mixed = (...sources: [def: string, props: Record<string, string>][]) => {
    const { doc, add, ground, resistor, wire } = bench()
    const load = resistor("1 kΩ")
    ground(load, "2")
    const placed = sources.map(([def, props]) => {
      const [source, r] = [add(def, props), resistor("1 kΩ")]
      if (def !== "supply") ground(source, "-")
      wire(source, def === "supply" ? "V" : "+", r, "1")
      wire(r, "2", load, "1")
      return source
    })
    return { answer: response(doc, placed[0], { v: volts(load, "1") }, [10, 1e3]), names: acInputs(doc.objects).map((i) => i.name) }
  }
  const ohms = { rint: "1 mΩ" }

  it("is one source, the others standing still", () => {
    for (const other of [["ac-source", { ...ohms, value: "230 V" }], ["pulse-source", { ...ohms, high: "3 V" }], ["dc-source", { ...ohms, value: "9 V" }]] as [string, Record<string, string>][]) {
      const { answer, names } = mixed(["ac-source", { ...ohms, value: "1 V" }], other)
      expect(names).toHaveLength(2)
      expect.soft(answer.at("v", 100)[0], other[0]).toBeNear(decibels(1 / 3), 1e-4)
    }
  })

  it("is all symbols of a supply together", () => {
    const five = ["supply", { value: "+5V", voltage: "5 V", rint: "1 mΩ" }] as [string, Record<string, string>]
    const both = mixed(five, five)
    expect(both.names).toEqual(["+5V"])
    expect(both.answer.at("v", 100)[0]).toBeNear(decibels(2 / 3), 1e-4)
    const apart = mixed(five, ["supply", { value: "+3V3", voltage: "3.3 V", rint: "1 mΩ" }])
    expect(apart.names).toEqual(["+3V3", "+5V"])
    expect(apart.answer.at("v", 100)[0]).toBeNear(decibels(1 / 3), 1e-4)
  })

  it("can be any part that is a source and nothing else, a signal's before a supply's", () => {
    const part = (def: string, ref = ""): PlacedObject => ({ id: `${def}${ref}`, def, x: 0, y: 0, props: ref ? { ref } : {} })
    const names = (parts: PlacedObject[]) => acInputs(parts).map(({ name, kind }) => `${name} ${kind}`)
    expect(names([part("supply"), part("battery", "BT1"), part("resistor", "R1"), part("pulse-source", "G1"), part("nucleo-f429zi", "U1"), part("dc-source", "G2"), part("ac-source", "G10"), part("ac-source", "G3")])).toEqual([
      "G3 AC source", "G10 AC source", "G1 Pulse source", "BT1 Battery", "G2 DC source", "+3V3 Power rail",
    ])
    const inputs = allDefs().filter((def) => names([part(def.id, "X1")]).length)
    expect(inputs.map((def) => def.id).sort()).toEqual(["ac-source", "battery", "dc-source", "pulse-source", "supply"])
  })
})

describe("what an AC analysis says of a circuit", () => {
  it("curves its input does not reach, and those of pins and wires that are gone", () => {
    const { doc, signal, add, chain, source, ground, resistor, wire } = driven()
    const [r, alone, other, loose, afloat, load] = [resistor("1 kΩ"), resistor("1 kΩ"), source("5 V"), add("diode"), add("dc-source"), resistor("1 kΩ")]
    chain(r)
    wire(other, "+", alone, "1")
    ground(alone, "2")
    // Past this one nothing takes a current but the solver's own leak, and nothing ties these two to ground.
    wire(signal, "+", loose, "1")
    wire(afloat, "+", load, "1")
    wire(afloat, "-", load, "2")
    const curves = { v: volts(r, "1"), end: volts(loose, "2"), alone: volts(alone, "1"), still: amps(alone, "1"), leak: amps(loose, "1"), afloat: volts(load, "1") }
    const out = response(doc, signal, { ...curves, pin: volts(r, "9"), wire: { kind: "wire", wire: "cut" }, half: volts(r, "1", [r, "9"]) }, [10, 1e3])
    expect(out.curves.map((c) => c.id)).toEqual(["v", "end"])
    expect([out.silent, out.missing]).toEqual([["alone", "still", "leak", "afloat"], ["pin", "wire", "half"]])
  })

  it("nothing where it never comes to rest, but which part keeps switching", () => {
    const { doc, signal, add, source, ground, resistor, wire } = driven()
    const [vcc, u, ra, rb, c] = [source("9 V"), add("ne555"), resistor("10 kΩ"), resistor("10 kΩ"), add("capacitor", { value: "10 nF" })]
    for (const pin of ["VCC", "RESET"]) wire(vcc, "+", u, pin)
    ground(u, "GND")
    wire(vcc, "+", ra, "1")
    wire(ra, "2", u, "DIS")
    wire(ra, "2", rb, "1")
    wire(rb, "2", u, "THRES")
    wire(u, "THRES", u, "TRIG")
    wire(u, "TRIG", c, "1")
    ground(c, "2")
    const out = response(doc, signal, { v: volts(signal, "+") }, [10, 1e3])
    expect([out.state, out.busy, out.f.length, out.curves, out.silent]).toEqual(["restless", ["U1"], 0, [], []])
  })

  it("which parts would be past a rating at rest, and which the signal goes through have no limit", () => {
    const { doc, signal, source, add, ground, resistor, wire } = driven()
    const [rail, hot, led, rl, r, d] = [source("12 V"), resistor("100 Ω", "0.25"), add("led"), resistor("1 kΩ"), resistor("1 kΩ"), add("diode", QUICK_DIODE)]
    wire(rail, "+", hot, "1")
    ground(hot, "2")
    wire(rail, "+", rl, "1")
    wire(rl, "2", led, "1")
    ground(led, "2")
    wire(signal, "+", r, "1")
    wire(r, "2", d, "1")
    ground(d, "2")
    const out = response(doc, signal, { v: volts(d, "1") }, [10, 1e3])
    expect(out.warnings.map((w) => w.ref)).toEqual(["R1"])
    expect(out.ideal, "the LED on the rail is none of the signal's").toEqual(["D1"])
  })

  it("the ends asked for and every frequency once, rising, whatever the range", () => {
    const { doc, signal, chain, add, resistor } = driven()
    const c = add("capacitor", { value: "100 nF" })
    chain(resistor("1 kΩ"), c)
    for (const [from, to] of [[10, 1e6], [1590, 1592], [1e-3, 1e10]] as [number, number][]) {
      const { f, curves } = response(doc, signal, { v: volts(c, "1") }, [from, to])
      expect.soft([f[0], f[f.length - 1]]).toEqual([expect.closeTo(from, 9), expect.closeTo(to, -1)])
      expect.soft(f.every((x, k) => !k || x > f[k - 1])).toBe(true)
      expect.soft([curves[0].gain.length, curves[0].phase.length]).toEqual([f.length, f.length])
    }
  })
})

describe("the parts in an AC analysis", () => {
  const D8 = "IOH-1"

  it("draw at each pin what they give at the others", () => {
    /** Each conducts from a signal's 6 V at the first pin; the pins after that are kept low, and the rest high. */
    const parts: Record<string, string[]> = {
      npn: ["B", "E"], pnp: ["E", "B", "C"], nmos: ["D", "S"], pmos: ["S", "G", "D"], "opamp-lm358": ["V+", "V-", "IN-", "OUT"], ncp1117: ["IN", "OUT", "GND"],
      transformer: ["P1", "P2", "S1", "S2"], ne555: ["VCC", "GND", "OUT", "TRIG"], "74ls00": ["VCC", "GND", "1Y", "2Y"], zener: ["2", "1"], potentiometer: ["1", "2"],
    }
    for (const [def, [pin, ...low]] of Object.entries(parts)) {
      const { doc, signal, add, source, ground, resistor, wire } = driven({ offset: "6 V" })
      const [part, rail] = [add(def), source("5 V")]
      const pins = getDef(def)!.pins.map((p) => p.id)
      expect(pins, def).toEqual(expect.arrayContaining([pin, ...low]))
      pins.filter((p) => p !== pin).forEach((p, k) => {
        const r = resistor(`${100 + k} Ω`)
        wire(part, p, r, "1")
        if (low.includes(p)) ground(r, "2")
        else wire(r, "2", rail, "+")
      })
      const rs = resistor("100 Ω")
      wire(signal, "+", rs, "1")
      wire(rs, "2", part, pin)
      const curves = Object.fromEntries(pins.map((p): [string, CurveSource] => [p, amps(part, p)]))
      const out = response(doc, signal, curves, [10, 1e6])
      expect.soft([out.state, out.missing], def).toEqual(["rest", []])
      for (const hz of [10, 1e6]) {
        const into = pins.filter((p) => !out.silent.includes(p)).map((p): Complex => {
          const [gain, phase] = out.at(p, hz)
          const amplitude = 10 ** (gain / 20)
          return [amplitude * Math.cos((phase * Math.PI) / 180), amplitude * Math.sin((phase * Math.PI) / 180)]
        })
        const most = Math.max(...into.map((i) => Math.hypot(...i)))
        expect.soft(most, `${def} takes something of the signal at ${hz} Hz`).toBeGreaterThan(1e-6)
        expect.soft(Math.hypot(...plus(...into)) / most, `${def} at ${hz} Hz`).toBeLessThan(1e-6)
      }
    }
  })

  it("have a board's pins as its firmware left them", () => {
    const at = (state: GpioState) => {
      const { doc, signal, add, ground, resistor, wire } = driven({ offset: "1 V" })
      const [board, r] = [add("arduino-uno"), resistor("100 kΩ")]
      wire(signal, "+", r, "1")
      wire(r, "2", board, D8)
      ground(board, "POWER-6")
      return response(doc, signal, { v: volts(board, D8) }, [1, 10], { held: { time: 1, pins: { [pinKey(board.id, D8)]: state } } }).at("v", 1)[0]
    }
    const pad = getDef("arduino-uno")!.model!.find((el) => el.kind === "GPIO" && el.node === D8) as { drive: { ohms: number }; pull: number }
    expect.soft(at(null), "an input lets the signal be").toBeNear(0, 0.01)
    for (const level of ["low", "high"] as const) expect.soft(at(level), level).toBeNear(decibels(pad.drive.ohms / (1e5 + pad.drive.ohms)), 0.1)
    expect.soft(at("pullup")).toBeNear(decibels(pad.pull / (1e5 + pad.pull)), 0.01)
  })
})

describe("an AC analysis beside a run over time", () => {
  it("shows what a small sine does in a run over time", () => {
    const { doc, signal, add, source, ground, resistor, wire } = driven({ offset: "1.7 V", value: "20 mV", freq: "2 kHz" })
    const [rail, rb, q, rc, c] = [source("5 V"), resistor("100 kΩ"), add("npn"), resistor("1 kΩ"), add("capacitor", { value: "100 nF" })]
    wire(signal, "+", rb, "1")
    wire(rb, "2", q, "B")
    wire(rail, "+", rc, "1")
    wire(rc, "2", q, "C")
    ground(q, "E")
    wire(q, "C", c, "1")
    ground(c, "2")
    const curves = { v: volts(q, "C"), in: volts(signal, "+") }
    const [gain, phase] = response(doc, signal, curves, [100, 1e5]).at("v", 2e3)
    // The last five of ten periods, each curve's share at the signal's frequency.
    const run = graphRun(doc, curves, 5e-3)
    const share = (id: "v" | "in"): Complex => {
      const N = 2000
      const sum = Array.from({ length: N }, (_, k): Complex => {
        const t = 2.5e-3 + (2.5e-3 * (k + 0.5)) / N
        const angle = 2 * Math.PI * 2e3 * t
        return times(valueAt(run.curves[id], t), [Math.cos(angle), -Math.sin(angle)])
      })
      return plus(...sum)
    }
    const seen = over(share("v"), share("in"))
    expect(decibels(seen)).toBeNear(gain, 0.05)
    expect(turn(degrees(seen), phase)).toBeLessThan(0.5)
    expect(gain, "and it is an amplifier").toBeGreaterThan(0)
  })
})

describe("complex equations", () => {
  /** The same numbers every time (Lehmer's generator). */
  const numbers = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1

  type System = { n: number; a: Complex[][]; x: Complex[] }
  /** Mostly zeros, as a circuit's are; none of the diagonal's need be there. */
  const systems = (): System[] => {
    const next = numbers(7)
    return Array.from({ length: 50 }, (_, round) => {
      const n = 1 + (round % 9)
      const x = Array.from({ length: n }, (): Complex => [next(), next()])
      const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, k): Complex => (k === (i + 1) % n || next() > 0.4 ? [next() * 10 ** (3 * next()), next()] : [0, 0])))
      return { n, a, x }
    })
  }
  function solve({ a, x }: System) {
    const b = a.map((row) => plus(...row.map((v, k) => times(v, x[k]))))
    const [re, im] = [0, 1].map((part) => Float64Array.from(a.flat(), (v) => v[part]))
    const [bRe, bIm] = [0, 1].map((part) => Float64Array.from(b, (v) => v[part]))
    const angle = solveComplex(re, im, bRe, bIm)
    return { angle: (angle! * 180) / Math.PI, found: x.map((_, k): Complex => [bRe[k], bIm[k]]) }
  }

  it("are solved whatever the order of their rows", () => {
    for (const system of systems()) {
      const { found } = solve(system)
      system.x.forEach((want, k) => expect.soft(Math.hypot(...plus(found[k], times(-1, want))), `${system.n} equations`).toBeLessThan(1e-6))
    }
  })

  it("come with the angle of their determinant", () => {
    const determinant = (m: Complex[][]): Complex => (m.length ? plus(...m[0].map((v, k) => times(k % 2 ? -1 : 1, v, determinant(m.slice(1).map((row) => row.filter((_, c) => c !== k)))))) : [1, 0])
    // By minors, which takes n! products.
    const small = systems().filter(({ n }) => n < 7)
    expect(small.length).toBeGreaterThan(30)
    for (const system of small) expect.soft(turn(solve(system).angle, degrees(determinant(system.a))), `${system.n} equations`).toBeLessThan(1e-4)
  })

  it("have no solution when one of them says nothing new", () => {
    expect(solveComplex(Float64Array.of(1, 2, 0, 0), Float64Array.of(0, 1, 0, 0), Float64Array.of(1, 1), new Float64Array(2))).toBeNull()
  })
})
