/**
 * The graph's diodes, transistors and MOSFETs (`src/sim/semiconductor.ts`) in circuits: when one out
 * of a pasted card switches, against LTspice on the same circuit and card (the cards are made up);
 * what the parts do in the tests of their own datasheets with nothing pasted; where they break down
 * and how they drift with temperature; and that the live bench has none of it.
 */
import { describe, expect, it } from "vitest"
import { schottky1n5819 } from "@/schematic/components/schottky-1n5819"
import type { PlacedObject } from "@/schematic/types"
import { diodeAt, diodeLaw } from "@/sim/devices"
import { SimLoop } from "@/sim/loop"
import { diodeModel } from "@/sim/semiconductor"
import { response } from "../lib/ac-run"
import { atRest, bench, swept } from "../lib/dc-run"
import { amps, graphRun, valueAt, volts, type Curve } from "../lib/graph-run"

/** When a curve passes `level` upward (1) or downward (-1), first after `from`. */
function passes({ t, v }: Curve, level: number, way: 1 | -1, from = 0): number {
  for (let i = 1; i < t.length; i++) if (t[i] > from && way * (v[i - 1] - level) < 0 && way * (v[i] - level) >= 0) return t[i - 1] + ((level - v[i - 1]) / (v[i] - v[i - 1])) * (t[i] - t[i - 1])
  return NaN
}

const square = (high: string, low: string, freq: string, rint = "1 Ω") => ({ high, low, freq, duty: "50", rint })

const DIODE_CARD = ".model DX D(Is=3n N=1.8 Rs=0.6 Cjo=4p Vj=0.65 M=0.4 TT=12n Ikf=50m BV=110 IBV=100u)"
const NPN_CARD = `.model QX NPN(Is=8f Bf=290 Nf=1.0 Vaf=70 Ikf=80m Ise=20f Ne=1.6 Br=5 Nr=1 Var=20 Ikr=100m Isc=50f Nc=1.5
+ Rb=60 Rbm=8 Irb=0.4m Re=0.6 Rc=1.2 Cje=13p Vje=0.7 Mje=0.35 Cjc=4.5p Vjc=0.55 Mjc=0.33 Xcjc=0.6
+ Tf=0.45n Xtf=8 Vtf=5 Itf=0.2 Tr=60n Xtb=1.4 Eg=1.11 Xti=3 BVcbo=90)`
const NMOS_CARD = `.model MX VDMOS(Vto=1.9 Kp=60 Lambda=5m mtriode=1.1 ksubthres=0.08 Theta=0.01 Rd=8m Rs=5m Rg=3 Rds=10Meg
+ Cgs=1.4n Cgdmin=90p Cgdmax=1.6n A=0.6 Cjo=1.1n Vj=0.8 M=0.45 TT=60n Is=5p N=1.05 Rb=6m BV=62 IBV=250u)`
const PMOS_CARD = ".model MP VDMOS(pchan Vto=-3 Kp=10 Lambda=10m Rd=40m Rs=20m Rg=4 Cgs=1n Cgdmin=80p Cgdmax=2.4n A=0.4 Cjo=0.8n TT=120n Is=20p Rb=20m BV=110)"

/** A load to a rail, switched by a transistor whose gate or base a square wave drives through a resistor. */
function switched(def: "npn" | "pnp" | "nmos" | "pmos", props: Record<string, string>, { rail, load, drive, through, from = "0 V" }: { rail: string; load: string; drive: Record<string, string>; through: string; from?: string }) {
  const b = bench()
  const [g, r, rl, v, q] = [b.add("pulse-source", drive), b.resistor(through, "50"), b.resistor(load, "5000"), b.source(rail, { rint: "10 mΩ" }), b.add(def, props)]
  const [control, out, common] = def === "npn" || def === "pnp" ? ["B", "C", "E"] : ["G", "D", "S"]
  b.wire(g, "+", r, "1")
  b.wire(r, "2", q, control)
  b.wire(v, "+", rl, "1")
  b.wire(rl, "2", q, out)
  if (from === "0 V") b.ground(q, common)
  else b.wire(q, common, b.source(from, { rint: "10 mΩ" }), "+")
  b.ground(g, "-")
  return { doc: b.doc, q, out: volts(q, out), control: volts(q, control), into: amps(q, control) }
}

describe("out of a pasted card, a part switches when LTspice's does", () => {
  /** Of a delay, 0.1 %: without its rule for charges the graph's step control is 0.2 to 0.3 % out on a diode's. */
  const within = (delay: number) => 0.001 * delay

  it.each([
    [27, 5628.25e-9, 1519.62e-9],
    [125, 5698.29e-9, 1481.42e-9],
  ])("a MOSFET behind 1 kΩ, at %d °C", (celsius, off, on) => {
    const { doc, out } = switched("nmos", { model: NMOS_CARD }, { rail: "28 V", load: "10 Ω", drive: square("5 V", "0 V", "10 kHz"), through: "1 kΩ" })
    const { d } = graphRun(doc, { d: out }, 110e-6, { celsius }).curves
    expect.soft(passes(d, 14, 1, 50e-6) - 50e-6, "off").toBeNear(off, within(off))
    expect.soft(passes(d, 14, -1, 100e-6) - 100e-6, "on").toBeNear(on, within(on))
  })

  it("a P-channel MOSFET on the high side", () => {
    const b = bench()
    const [g, r, rl, v, q] = [b.add("pulse-source", square("12 V", "2 V", "20 kHz")), b.resistor("220 Ω"), b.resistor("12 Ω", "50"), b.source("12 V", { rint: "10 mΩ" }), b.add("pmos", { model: PMOS_CARD })]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", q, "G")
    b.wire(v, "+", q, "S")
    b.wire(q, "D", rl, "1")
    b.ground(rl, "2")
    b.ground(g, "-")
    const { d } = graphRun(b.doc, { d: volts(q, "D") }, 60e-6).curves
    expect.soft(passes(d, 6, 1, 20e-6) - 25e-6, "on").toBeNear(215.57e-9, within(215.57e-9))
    expect.soft(passes(d, 6, -1, 50e-6) - 50e-6, "off").toBeNear(1445.26e-9, within(1445.26e-9))
  })

  it.each([
    [27, 209.11e-9, 50.388e-9, 0.77017],
    [85, 273.72e-9, 49.477e-9, 0.68474],
  ])("a transistor out of saturation, at %d °C", (celsius, off, on, held) => {
    const { doc, out, control } = switched("npn", { model: NPN_CARD }, { rail: "10 V", load: "990 Ω", drive: square("5 V", "-3.6 V", "250 kHz"), through: "4.3 kΩ" })
    const { c, b } = graphRun(doc, { c: out, b: control }, 9e-6, { celsius }).curves
    expect.soft(valueAt(b, 5.9e-6), "with 1 mA into it, of its 60 Ω some 30 are left: 30 mV").toBeNear(held, 1e-3)
    expect.soft(passes(c, 5, 1, 5.9e-6) - 6e-6, "off").toBeNear(off, within(off))
    expect.soft(passes(c, 5, -1, 7.9e-6) - 8e-6, "on").toBeNear(on, within(on))
  })

  it("a MOSFET's body diode that has to recover, with the drain to charge after it", () => {
    const b = bench()
    const [g, r, q] = [b.add("pulse-source", square("10 V", "-10 V", "200 kHz")), b.resistor("100 Ω", "5"), b.add("nmos", { model: NMOS_CARD })]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", q, "D")
    b.ground(q, "G", "S")
    b.ground(g, "-")
    const { d } = graphRun(b.doc, { d: volts(q, "D") }, 9e-6).curves
    expect.soft(passes(d, 5, 1, 4.9e-6) - 5e-6, "up").toBeNear(128.71e-9, within(128.71e-9))
    expect.soft(passes(d, 5, -1, 7.4e-6) - 7.5e-6, "down").toBeNear(17.623e-9, within(17.623e-9))
  })

  // Near saturation, with a transit time that goes by the collector's voltage: then the base's charge does too, 40 times what the junction has.
  it("a small signal through a transistor, as LTspice has it", () => {
    const b = bench()
    const card = ".model QT NPN(Is=8f Bf=290 Vaf=70 Ikf=80m Rb=20 Re=0.3 Rc=1 Cje=13p Vje=0.7 Mje=0.35 Cjc=4.5p Vjc=0.55 Mjc=0.33 Tf=0.45n Xtf=40 Vtf=1 Itf=20m Tr=60n)"
    const [s, v, ci, rb, rc, q] = [b.add("ac-source", { value: "10 mV", freq: "1 kHz", rint: "50 Ω" }), b.source("5 V", { rint: "10 mΩ" }), b.add("capacitor", { value: "1 µF" }), b.resistor("15 kΩ"), b.resistor("56 Ω", "1"), b.add("npn", { model: card })]
    b.wire(s, "+", ci, "1")
    b.wire(ci, "2", q, "B")
    b.wire(v, "+", rb, "1")
    b.wire(rb, "2", q, "B")
    b.wire(v, "+", rc, "1")
    b.wire(rc, "2", q, "C")
    b.ground(q, "E")
    b.ground(s, "-")
    const gain = response(b.doc, s, { c: volts(q, "C") }, [1e4, 1e9])
    for (const [hz, db, degrees] of [[1e6, 16.961, 101.653], [1e7, -2.8597, 90.722], [1e8, -22.8392, 85.485]]) {
      const [got, turned] = gain.at("c", hz)
      expect.soft(got, `dB at ${hz / 1e6} MHz`).toBeNear(db, 0.01)
      expect.soft(turned + 360, `degrees at ${hz / 1e6} MHz`).toBeNear(degrees, 0.1)
    }
  })

  it("its PNP mirror image, at the same instants", () => {
    const { doc, out } = switched("pnp", { model: NPN_CARD.replace("QX NPN", "QX PNP") }, { rail: "-10 V", load: "990 Ω", drive: square("3.6 V", "-5 V", "250 kHz"), through: "4.3 kΩ" })
    const { c } = graphRun(doc, { c: out }, 9e-6).curves
    expect.soft(passes(c, -5, -1, 7.9e-6) - 8e-6, "off").toBeNear(209.11e-9, within(209.11e-9))
    expect.soft(passes(c, -5, 1, 5.9e-6) - 6e-6, "on").toBeNear(50.388e-9, within(50.388e-9))
  })

  it.each([
    [27, 9.429e-9],
    [-40, 9.247e-9],
  ])("a diode that has to recover, at %d °C", (celsius, off) => {
    const b = bench()
    const [g, r, d] = [b.add("pulse-source", square("10 V", "-10 V", "500 kHz")), b.resistor("1 kΩ"), b.add("diode", { model: DIODE_CARD })]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", d, "1")
    b.ground(d, "2")
    b.ground(g, "-")
    const { v } = graphRun(b.doc, { v: volts(d, "1") }, 3.5e-6, { celsius }).curves
    expect(passes(v, -5, -1, 2.9e-6) - 3e-6).toBeNear(off, within(off))
  })
})

describe("with nothing pasted, a part does in its datasheet's tests what the datasheet says", () => {
  /** What a pin takes of a small signal on a bias, as the farads it amounts to at 1 MHz; the other pin of the two is at ground, and the rest are open. */
  function farads(def: string, props: Record<string, string>, hot: string, cold: string, bias: string) {
    const b = bench()
    const [s, part] = [b.add("ac-source", { value: "1 V", freq: "1 kHz", rint: "1 mΩ", offset: bias }), b.add(def, props)]
    b.wire(s, "+", part, hot)
    b.ground(part, cold)
    b.ground(s, "-")
    return 10 ** (response(b.doc, s, { i: amps(part, hot) }, [1e5, 1e6]).at("i", 1e6)[0] / 20) / (2 * Math.PI * 1e6)
  }

  it.each<[string, string, Record<string, string>, string, string, string, number]>([
    ["1N4148 (Vishay 81857), 4 pF", "diode", {}, "1", "2", "0 V", 4e-12],
    ["TLHR540. (Vishay 83012), 50 pF", "led", {}, "1", "2", "0 V", 50e-12],
    ["BZX55C10 (Vishay 85604, Fig. 5), 40 pF at 2 V", "zener", { value: "10 V" }, "2", "1", "2 V", 40e-12],
    ["BC547 (onsemi BC546/D), Cobo 1.7 pF at 10 V", "npn", {}, "C", "B", "10 V", 1.7e-12],
    ["BC547, Cibo 10 pF at 0.5 V", "npn", {}, "E", "B", "0.5 V", 10e-12],
    ["BC557 (onsemi BC556/D), Cob 3 pF at 10 V", "pnp", {}, "C", "B", "-10 V", 3e-12],
    ["a figure of the part's own", "diode", { cj: "15 pF" }, "1", "2", "0 V", 15e-12],
  ])("%s", (_, def, props, hot, cold, bias, want) => {
    expect(farads(def, props, hot, cold, bias)).toBeNearRel(want, 0.01)
  })

  const RECTIFIER = { value: "1N4007", vf: "0.7", imax: "1 A", vrev: "1000 V" }
  const SCHOTTKY = { value: "1N5819", vf: "0.3", imax: "1 A", vrev: "40 V" }
  // Curves that no junction's law goes through, a guard ring's among them: within a fifth.
  it.each<[string, Record<string, string>, number, number]>([
    ["1N4007 (Vishay 1N4001GP, p. 2)", RECTIFIER, 4, 8e-12],
    ["1N5819 (onsemi 1N5817/D, Fig. 10)", SCHOTTKY, 1, 110e-12],
    ["1N5819 (Fig. 10)", SCHOTTKY, 4, 80e-12],
    ["1N5819 (Fig. 10)", SCHOTTKY, 10, 50e-12],
    ["1N5819 (Fig. 10)", SCHOTTKY, 20, 30e-12],
    ["a Schottky for three times the current", { ...SCHOTTKY, imax: "3 A" }, 4, 240e-12],
  ])("a diode set up as %s, at %d V in reverse", (_, props, reverse, want) => {
    expect(farads("diode", props, "2", "1", `${reverse} V`)).toBeNearRel(want, 0.2)
  })

  it("a 1N4007's recovery: 2 µs from 0.5 A until, of the 1 A the other way, a quarter is left (Vishay 1N4001GP, p. 2)", () => {
    const b = bench()
    const [g, r, d] = [b.add("pulse-source", square("26.3 V", "-50.25 V", "10 kHz")), b.resistor("50 Ω", "50"), b.add("diode", RECTIFIER)]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", d, "1")
    b.ground(d, "2")
    b.ground(g, "-")
    const { i } = graphRun(b.doc, { i: amps(d, "1") }, 60e-6).curves
    expect.soft(valueAt(i, 49.9e-6)).toBeNearRel(0.5, 0.02)
    expect.soft(valueAt(i, 50.5e-6)).toBeNearRel(-1, 0.02)
    expect.soft(passes(i, -0.25, 1, 50.1e-6) - 50e-6).toBeNearRel(2e-6, 0.03)
  })

  it.each([
    ["IRLZ44N", "nmos", {}, "", 1700e-12, 400e-12, 150e-12],
    ["IRF9540N", "pmos", {}, "-", 1300e-12, 400e-12, 240e-12],
    // At the same voltage half the resistance is twice the chip, and twice the capacitance.
    ["a MOSFET of 11 mΩ", "nmos", { rdson: "11 mΩ" }, "", 3400e-12, 800e-12, 300e-12],
  ] as const)("%s: Ciss, Coss and Crss at 25 V", (_, def, props, sign, ciss, coss, crss) => {
    const b = bench()
    const [s, v, q] = [b.add("ac-source", { value: "1 V", freq: "1 kHz", rint: "1 mΩ" }), b.source(`${sign}25 V`), b.add(def, props)]
    b.wire(s, "+", q, "G")
    b.wire(v, "+", q, "D")
    b.ground(q, "S")
    b.ground(s, "-")
    const into = response(b.doc, s, { g: amps(q, "G"), d: amps(q, "D") }, [1e5, 1e6])
    const at = (id: string) => 10 ** (into.at(id, 1e6)[0] / 20) / (2 * Math.PI * 1e6)
    expect.soft(at("g"), "Ciss").toBeNearRel(ciss, 0.01)
    expect.soft(at("d"), "Crss").toBeNearRel(crss, 0.01)
    const shut = bench()
    const [signal, m] = [shut.add("ac-source", { value: "1 V", freq: "1 kHz", rint: "1 mΩ", offset: `${sign}25 V` }), shut.add(def, props)]
    shut.wire(signal, "+", m, "D")
    shut.ground(m, "G", "S")
    shut.ground(signal, "-")
    expect.soft(10 ** (response(shut.doc, signal, { d: amps(m, "D") }, [1e5, 1e6]).at("d", 1e6)[0] / 20) / (2 * Math.PI * 1e6), "Coss").toBeNearRel(coss, 0.01)
  })

  // Fig. 6 of either, to the nearest nC or so.
  it.each([
    ["IRLZ44N", "nmos", 28, 25, 10, 57e-9],
    ["IRLZ44N", "nmos", 44, 25, 10, 60e-9],
    ["IRF9540N", "pmos", -20, 11, -15, 81e-9],
    ["IRF9540N", "pmos", -80, 11, -15, 90e-9],
  ] as const)("%s (%s): the gate's charge from %d V, with %d A, to %d V", (_, def, rail, load, end, charge) => {
    const sign = Math.sign(rail)
    const { doc, into, control } = switched(def, { idmax: "100 A" }, { rail: `${rail} V`, load: `${Math.abs(rail) / load} Ω`, drive: sign > 0 ? square("100 V", "0 V", "500 Hz") : square("0 V", "-100 V", "500 Hz"), through: "10 kΩ" })
    // The second time the drive comes on, with the gate at 0 V and the drain at the rail until then.
    const from = sign > 0 ? 2e-3 : 1e-3
    const { i, g } = graphRun(doc, { i: into, g: control }, from + 15e-6).curves
    const until = passes(g, end, sign as 1 | -1, from)
    let sum = 0
    const h = 1e-9
    for (let t = from + h / 2; t < until; t += h) sum += Math.abs(valueAt(i, t)) * h
    expect(sum).toBeNearRel(charge, 0.06)
  })

  it.each([
    ["BC547", "npn", "", 300e6],
    ["BC557", "pnp", "-", 320e6],
  ] as const)("%s: the frequency its gain is down to 1 at, with 10 mA and 5 V", (_, def, sign, ft) => {
    const b = bench()
    const [rail, bias, s, rb, c, q] = [b.source(`${sign}5 V`), b.source(`${sign}2 V`), b.add("ac-source", { value: "1 mV", freq: "1 kHz", rint: "1 Ω" }), b.resistor("25.7 kΩ"), b.add("capacitor", { value: "1 µF" }), b.add(def)]
    b.wire(bias, "+", rb, "1")
    b.wire(rb, "2", q, "B")
    b.wire(s, "+", c, "1")
    b.wire(c, "2", q, "B")
    b.wire(rail, "+", q, "C")
    b.ground(q, "E")
    b.ground(s, "-")
    expect(Math.abs(atRest(b.doc).amps(q, "C"))).toBeNearRel(10e-3, 0.01)
    const gain = response(b.doc, s, { c: amps(q, "C"), b: amps(q, "B") }, [1e6, 1e9])
    // Measured where it falls with the frequency, as the datasheet does at 100 MHz.
    expect(10 ** ((gain.at("c", 1e8)[0] - gain.at("b", 1e8)[0]) / 20) * 1e8).toBeNearRel(ft, 0.02)
  })

  it.each([
    ["npn", "10 V", square("5 V", "-3.6 V", "100 kHz")],
    ["pnp", "-10 V", square("3.6 V", "-5 V", "100 kHz")],
  ] as const)("%s: 400 ns of storage, from 1 mA into the base to 1 mA out of it with 10 mA of load (Zetex BCX70)", (def, rail, drive) => {
    const sign = def === "npn" ? 1 : -1
    const { doc, out } = switched(def, {}, { rail, load: "990 Ω", drive, through: "4.3 kΩ" })
    const { c } = graphRun(doc, { c: out }, 12e-6).curves
    const off = def === "npn" ? 5e-6 : 10e-6
    expect(passes(c, sign, sign as 1 | -1, off) - off, "until a tenth of the load's current is gone").toBeNearRel(400e-9, 0.05)
  })

  it("1N4148: 8 ns of recovery from 10 mA to 10 mA, and what the test's 100 Ω takes to swing the junction", () => {
    const b = bench()
    const [g, r, d] = [b.add("pulse-source", square("1.72 V", "-0.28 V", "1 MHz", "50 Ω")), b.resistor("50 Ω"), b.add("diode")]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", d, "1")
    b.ground(d, "2")
    b.ground(g, "-")
    const { i } = graphRun(b.doc, { i: amps(d, "1") }, 0.7e-6).curves
    expect(valueAt(i, 0.49e-6)).toBeNearRel(10e-3, 0.03)
    const recovered = passes(i, -1e-3, 1, 0.501e-6) - 0.5e-6
    expect(recovered).toBeGreaterThan(8e-9)
    // 1 V across 4 pF and the 100 Ω: 2.3 time constants to a tenth, the capacitance somewhat over that at 0 V when forward.
    expect(recovered).toBeLessThan(8e-9 + 2.3 * 100 * 8e-12)
  })
})

/** The drop of `ma` milliamps from pin `a` to pin `c`. */
function drop(def: string, props: Record<string, string>, ma: number, [a, c]: [string, string], celsius?: number) {
  const b = bench()
  const [v, r, part] = [b.source("1000 V"), b.resistor(`${1000 / ma} kΩ`, "5000"), b.add(def, props)]
  b.wire(v, "+", r, "1")
  b.wire(r, "2", part, a)
  b.ground(part, c)
  return atRest(b.doc, { celsius }).volts(part, a)
}

describe("breakdown", () => {
  it.each<[string, string, [string, string], number, number]>([
    // A rating is what every part of a kind stands; they are made with a fifth to spare.
    ["a diode rated 100 V", "diode", ["2", "1"], 0.1, 120],
    ["a MOSFET rated 55 V, at 250 µA", "nmos", ["D", "S"], 0.25, 66],
    ["a transistor rated 45 V with its base open, at 10 mA: 54 V, and 0.75 V from base to emitter", "npn", ["C", "E"], 10, 54.75],
    ["a red LED, at 10 µA (Vishay 83012: 15 V typical)", "led", ["2", "1"], 0.01, 15],
  ])("%s", (_, def, pins, ma, want) => {
    expect(drop(def, def === "diode" ? { vrev: "100 V" } : {}, ma, pins)).toBeNearRel(want, 0.01)
  })

  it("a MOSFET holds the drain of a coil it lets go at its breakdown, until the coil has no current left", () => {
    const b = bench()
    const [g, r, l, v, q] = [b.add("pulse-source", square("5 V", "0 V", "1 kHz")), b.resistor("100 Ω"), b.add("inductor", { value: "1 mH", imax: "10 A" }), b.source("12 V"), b.add("nmos")]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", q, "G")
    b.wire(v, "+", l, "1")
    b.wire(l, "2", q, "D")
    b.ground(q, "S")
    b.ground(g, "-")
    const run = graphRun(b.doc, { d: volts(q, "D"), i: amps(l, "1") }, 0.7e-3)
    const { d, i } = run.curves
    const from = passes(d, 60, 1, 0.5e-3)
    const [held, current] = [valueAt(d, from + 50e-6), valueAt(i, from)]
    expect(held).toBeNearRel(66, 0.01)
    expect(current, "0.5 ms of 12 V across 1 mH").toBeNearRel(6, 0.03)
    // L·di = (V − 12 V)·dt.
    expect(passes(i, 1e-3, -1, from) - from).toBeNearRel((1e-3 * current) / (held - 12), 0.01)
    expect(run.warnings, "20 mJ, of the 210 mJ it may take").toEqual([])
  })
})

describe("temperature", () => {
  it.each<[string, string, Record<string, string>, [string, string], number, number, number, number, number]>([
    // By 0.825 V at −40 °C and 0.54 V at 150 °C.
    ["1N4148 at 10 mA (Vishay 81857, Fig. 1)", "diode", {}, ["1", "2"], 10, -40, 150, -1.5e-3, 0.2e-3],
    ["1N4148 at 0.1 mA (Fig. 1)", "diode", {}, ["1", "2"], 0.1, -40, 150, -2.2e-3, 0.2e-3],
    // Fig. 4: over −55 to 125 °C.
    ["BC547 at 1 mA (onsemi BC546/D, Fig. 4)", "npn", {}, ["B", "E"], 1, -55, 125, -2.2e-3, 0.15e-3],
    ["BC557 at 1 mA (onsemi BC556/D, Fig. 4)", "pnp", {}, ["E", "B"], 1, -55, 125, -2.1e-3, 0.15e-3],
    // Fig. 4: 5.5e-4 of its voltage, and about none near 5 V.
    ["BZX55C10 (Vishay 85604)", "zener", { value: "10 V" }, ["2", "1"], 5, 25, 125, 5.5e-3, 0.2e-3],
    ["BZX55C5V1 (Vishay 85604)", "zener", { value: "5.1 V" }, ["2", "1"], 5, 25, 125, 0, 0.5e-3],
    // Around 2 mV/K in both datasheets.
    ["a red LED at 20 mA (Kingbright APT1608SURCK, OSRAM LS Q976)", "led", { value: "red" }, ["1", "2"], 20, 25, 85, -2e-3, 0.2e-3],
  ])("%s, volts per kelvin", (_, def, props, pins, ma, from, to, want, tolerance) => {
    // A transistor's collector is on its base: at one of its gain's hundreds the base's own current is nothing.
    const at = (celsius: number) => {
      if (def !== "npn" && def !== "pnp") return drop(def, props, ma, pins, celsius)
      const b = bench()
      const [v, r, q] = [b.source(def === "npn" ? "1000 V" : "-1000 V"), b.resistor(`${1000 / ma} kΩ`, "5000"), b.add(def, props)]
      b.wire(v, "+", r, "1")
      b.wire(r, "2", q, "B")
      b.wire(q, "B", q, "C")
      b.ground(q, "E")
      return Math.abs(atRest(b.doc, { celsius }).volts(q, "B"))
    }
    expect((at(to) - at(from)) / (to - from)).toBeNear(want, tolerance)
  })

  it("a transistor's gain by that at 25 °C (onsemi 2N3904, Fig. 1: 143, 230 and 378 at 1 mA)", () => {
    const gain = (celsius: number) => {
      const b = bench()
      const [v, r, q] = [b.source("5 V"), b.resistor("1 MΩ"), b.add("npn")]
      b.wire(v, "+", r, "1")
      b.wire(r, "2", q, "B")
      b.wire(v, "+", q, "C")
      b.ground(q, "E")
      const rest = atRest(b.doc, { celsius })
      return rest.amps(q, "C") / rest.amps(q, "B")
    }
    const cool = gain(25)
    expect.soft(gain(-40) / cool).toBeNearRel(143 / 230, 0.08)
    expect.soft(gain(125) / cool).toBeNearRel(378 / 230, 0.08)
  })

  it.each([
    ["nmos", "", [[-40, 0.68], [125, 1.7], [175, 2.22]]],
    ["pmos", "-", [[-40, 0.69], [125, 1.7], [175, 2.13]]],
  ] as const)("%s: the on-resistance by that at 25 °C (Fig. 4 of IRLZ44N and IRF9540N)", (def, sign, figure) => {
    const ohms = (celsius: number) => {
      const b = bench()
      const [v, g, r, q] = [b.source(`${sign}10 V`), b.source(`${sign}10 V`), b.resistor("10 Ω", "50"), b.add(def)]
      b.wire(v, "+", r, "1")
      b.wire(r, "2", q, "D")
      b.wire(g, "+", q, "G")
      b.ground(q, "S")
      const rest = atRest(b.doc, { celsius })
      return rest.volts(q, "D") / rest.amps(q, "D")
    }
    const cool = ohms(25)
    for (const [celsius, share] of figure) expect.soft(ohms(celsius) / cool, `${celsius} °C`).toBeNearRel(share, 0.08)
  })

  // To the nearest tenth or so, read off a logarithmic axis.
  it("what a board's 1N5819 leaks at 4 V (onsemi 1N5817/D, Fig. 9)", () => {
    const law = new Float64Array(4)
    const leaks = (celsius: number) =>
      schottky1n5819("1", "2").reduce((sum, el) => {
        if (el.kind === "R") return sum + 4 / Number(el.value)
        if (el.kind !== "D") return NaN
        diodeLaw(diodeAt(diodeModel(el, {}, { vf: Number(el.vf), n: Number(el.emission), rs: 0 }), celsius), -4, law)
        return sum - law[0]
      }, 0)
    expect.soft(leaks(25), "25 °C").toBeNearRel(39e-6, 0.1)
    expect.soft(leaks(100), "100 °C").toBeNearRel(1.4e-3, 0.15)
  })

  it("a sweep has it too: the diode's line across 27 and 100 °C", () => {
    const b = bench()
    const [v, r, d] = [b.source("0 V"), b.resistor("1 kΩ"), b.add("diode")]
    b.wire(v, "+", r, "1")
    b.wire(r, "2", d, "1")
    b.ground(d, "2")
    const line = (celsius: number) => swept(b.doc, { v: volts(d, "1") }, [v, "value", 0, 10], { celsius }).curves.v
    const [cool, hot] = [line(27), line(100)]
    expect((valueAt(hot, 10) - valueAt(cool, 10)) / 73, "about 1.6 mV/K at 10 mA").toBeNear(-1.6e-3, 0.2e-3)
  })
})

describe("a capacitor's ESR and a coil's winding resistance", () => {
  /** A step to 1 V at t = 0, 1 Ω of source in it, through a resistor into `def`. */
  function stepped(def: string, props: Record<string, string>, ohms: string) {
    const b = bench()
    const [g, r, part] = [b.add("pulse-source", square("1 V", "0 V", "500 Hz")), b.resistor(ohms), b.add(def, props)]
    b.wire(g, "+", r, "1")
    b.wire(r, "2", part, "1")
    b.ground(part, "2")
    b.ground(g, "-")
    return { doc: b.doc, part }
  }

  it("the voltage across a capacitor steps by its ESR's share, then goes on as an RC of all the ohms", () => {
    const { doc, part } = stepped("capacitor", { value: "1 µF", esr: "10 Ω" }, "89 Ω")
    const { v } = graphRun(doc, { v: volts(part, "1") }, 0.5e-3).curves
    for (const t of [1e-6, 50e-6, 100e-6, 300e-6]) expect.soft(valueAt(v, t), `${t * 1e6} µs`).toBeNear(1 - (90 / 100) * Math.exp(-t / 100e-6), 1e-3)
  })

  it("a coil's current rises to what the resistance leaves, with the time constant of all the ohms", () => {
    const { doc, part } = stepped("inductor", { value: "1 mH", dcr: "10 Ω" }, "9 Ω")
    const { i, v } = graphRun(doc, { i: amps(part, "1"), v: volts(part, "1") }, 0.5e-3).curves
    const current = (t: number) => (1 / 20) * (1 - Math.exp(-t / 50e-6))
    for (const t of [10e-6, 50e-6, 200e-6, 400e-6]) {
      expect.soft(valueAt(i, t), `${t * 1e6} µs`).toBeNearRel(current(t), 1e-3)
      expect.soft(valueAt(v, t), `across its pins, ${t * 1e6} µs`).toBeNear(1 - 10 * current(t), 1e-3)
    }
  })

  it("the live bench has them too", () => {
    const { doc, part } = stepped("inductor", { value: "1 mH", dcr: "10 Ω" }, "9 Ω")
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    loop.advance(0.9)
    const i = loop.snapshot()!.pinCurrent[`${part.id}:1`]
    expect(i, "1 V over 20 Ω, 18 time constants on").toBeNearRel(0.05, 0.01)
  })
})

describe("what the figures and the cards are for", () => {
  /** From the gate's drive going to ground to the drain half way up, after long enough on. */
  const delay = (props: Record<string, string>) => {
    const { doc, out } = switched("nmos", props, { rail: "28 V", load: "10 Ω", drive: square("5 V", "0 V", "2 kHz"), through: "1 kΩ" })
    return passes(graphRun(doc, { d: out }, 300e-6).curves.d, 14, 1, 249e-6) - 250e-6
  }

  it("a card stands for all of a part's figures, and one that cannot be read for none", () => {
    const own = delay({})
    expect(delay({ model: NMOS_CARD, ciss: "50 nF" })).toBeNearRel(5628.25e-9, 0.01)
    expect(delay({ model: ".subckt FET 1 2 3" }), "as with nothing pasted").toBe(own)
    expect(delay({ ciss: "5.1 nF", coss: "1.2 nF", crss: "450 pF" }), "three times the farads").toBeNearRel(3 * own, 0.02)
  })

  it("series resistances of next to nothing on a card are as good as none: off, the drain stands at its rail", () => {
    const { doc, q } = switched("nmos", { model: ".model MX VDMOS(Vto=2 Kp=20 Rd=1e-12 Rs=1e-12 Rg=1e-12 Rb=1e-12 Is=1e-12)" }, { rail: "12 V", load: "10 Ω", drive: square("5 V", "0 V", "2 kHz"), through: "1 kΩ" })
    expect(atRest(doc).volts(q, "D")).toBeNear(12, 1e-6)
  })

  it("a figure of zero is a part with none of it: with all of them the MOSFET is off at once", () => {
    expect(delay({ ciss: "0 F", coss: "0 F", crss: "0 F", trr: "0 s" })).toBeLessThan(1e-9)
  })

  it("the live bench has neither: with them or without, the same volts and amps to the last digit", () => {
    const reads = (props: Record<string, Record<string, string>>) => {
      const b = bench()
      const [v, g] = [b.source("12 V"), b.add("pulse-source", square("5 V", "0 V", "1 kHz"))]
      b.ground(g, "-")
      const parts: PlacedObject[] = []
      for (const [def, [control, out, common]] of [["npn", ["B", "C", "E"]], ["nmos", ["G", "D", "S"]]] as const) {
        const [r, rl, q, d] = [b.resistor("1 kΩ"), b.resistor("470 Ω"), b.add(def, props[def]), b.add("diode", props.diode)]
        b.wire(g, "+", r, "1")
        b.wire(r, "2", q, control)
        b.wire(v, "+", rl, "1")
        b.wire(rl, "2", d, "1")
        b.wire(d, "2", q, out)
        b.ground(q, common)
        parts.push(q, d)
      }
      const loop = new SimLoop()
      loop.setDoc(b.doc)
      loop.setParts(b.doc.parts)
      loop.setRunning(true)
      const out: number[] = []
      for (let ms = 0; ms <= 5; ms += 0.37) {
        loop.advance(ms)
        const snap = loop.snapshot()
        if (snap) for (const p of parts) for (const pin of p.def === "npn" ? ["B", "C", "E"] : p.def === "nmos" ? ["G", "D", "S"] : ["1", "2"]) out.push(snap.pinVoltage[`${p.id}:${pin}`], snap.pinCurrent[`${p.id}:${pin}`])
      }
      return out
    }
    const plain = reads({})
    expect(plain.length).toBeGreaterThan(200)
    expect(reads({ npn: { model: NPN_CARD }, nmos: { model: NMOS_CARD }, diode: { model: DIODE_CARD } })).toEqual(plain)
    expect(reads({ npn: { ft: "1 MHz", ccb: "1 nF", ts: "1 ms" }, nmos: { ciss: "1 µF", rg: "1 kΩ" }, diode: { cj: "1 µF", trr: "1 ms" } })).toEqual(plain)
  })
})
