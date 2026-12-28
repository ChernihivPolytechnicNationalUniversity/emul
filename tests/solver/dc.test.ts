/**
 * The DC analysis (`src/sim/dc.ts`): where a circuit stays, against each part's own law; what of the
 * bench on the field it holds; what it says of a circuit that never rests; and its sweeps.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { circuitOf } from "@/schematic/circuit"
import { nucleoBlink } from "@/schematic/examples"
import { ttlCounter } from "@/schematic/examples/ttl"
import { GRID } from "@/schematic/geometry"
import { allDefs, getDef } from "@/schematic/registry"
import { partKey, pinKey } from "@/schematic/types"
import { cellOcv, chemistryById, packResistance } from "@/sim/battery"
import { NOMINAL, thermalVolts } from "@/sim/devices"
import { saturationCurrent } from "@/sim/junction"
import { SimLoop } from "@/sim/loop"
import { fieldText, sweepOptions } from "@/sim/sweeps"
import { FIRMWARE } from "../lib/firmware"
import { amps, volts } from "../lib/graph-run"
import { atRest, bench, swept } from "../lib/dc-run"

describe("the operating point", () => {
  it("leaves capacitors open and coils a wire", () => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [src, r1, r2, c, l] = [source("12 V", { rint: "1 Ω" }), resistor("1 kΩ"), resistor("2 kΩ"), add("capacitor", { value: "10 µF" }), add("inductor", { value: "10 mH" })]
    wire(src, "+", r1, "1")
    wire(r1, "2", c, "1")
    wire(r1, "2", l, "1")
    wire(l, "2", r2, "1")
    ground(c, "2")
    ground(r2, "2")
    const rest = atRest(doc)
    const i = 12 / 3001
    expect([rest.state, rest.busy, rest.warnings, rest.stilled]).toEqual(["rest", [], [], []])
    // Every node leaks to ground through 10 GΩ.
    expect.soft(rest.amps(r1, "1")).toBeNearRel(i, 1e-6)
    expect.soft(rest.volts(c, "1")).toBeNear(2000 * i, 2e-6)
    expect.soft([rest.reading(c, "C").current, rest.reading(c, "C").voltage]).toEqual([0, rest.volts(c, "1")])
    expect.soft(rest.reading(l, "L").current).toBeNearRel(i, 1e-6)
    expect.soft(rest.reading(l, "L").voltage).toBeNear(0, 1e-8)
  })

  it("has a sine source at its offset and a pulse source at its low level", () => {
    const { doc, add, ground, resistor, wire } = bench()
    const [sine, pulse] = [add("ac-source", { ref: "G1", value: "5 V", offset: "2 V", phase: "90" }), add("pulse-source", { ref: "G2", high: "5 V", low: "1 V" })]
    ground(sine, "-")
    ground(pulse, "-")
    const loads = [sine, pulse].map((s) => {
      const r = resistor("1 MΩ")
      wire(s, "+", r, "1")
      ground(r, "2")
      return r
    })
    const rest = atRest(doc)
    expect(rest.volts(loads[0], "1")).toBeNear(2, 2e-6)
    expect(rest.volts(loads[1], "1")).toBeNear(1, 2e-6)
    expect(rest.stilled).toEqual(["G1", "G2"])
  })

  it("says which pins are on the drawing's ground, and that there is none when it has none", () => {
    const { doc, gnd, source, ground, resistor, wire } = bench()
    const [src, r] = [source("5 V"), resistor("1 kΩ")]
    wire(src, "+", r, "1")
    ground(r, "2")
    expect(atRest(doc).ground.sort()).toEqual([pinKey(gnd.id, "GND"), pinKey(src.id, "-"), pinKey(r.id, "2")].sort())
    const bare = builder(GRID)
    const [cell, load] = [bare.place("dc-source", 0, 0, { value: "5 V" }), bare.place("resistor", 8, 0, { value: "1 kΩ" })]
    bare.wire(cell, "+", load, "1")
    bare.wire(cell, "-", load, "2")
    const rest = atRest(bare.doc)
    expect(rest.ground).toEqual([])
    expect(rest.volts(cell, "-"), "the source's minus is the reference then").toBeNear(0, 1e-9)
    expect(rest.volts(cell, "+")).toBeNear(5, 0.01)
  })

  it("solves the junctions: an LED's current and light, a transistor's gain and base", () => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [rail, rl, led, q, rb, rc] = [source("5 V"), resistor("330 Ω"), add("led", { value: "red" }), add("npn", { rc: "0 Ω" }), resistor("100 kΩ"), resistor("100 Ω")]
    for (const r of [rl, rb, rc]) wire(rail, "+", r, "1")
    wire(rl, "2", led, "1")
    ground(led, "2")
    wire(rb, "2", q, "B")
    wire(rc, "2", q, "C")
    ground(q, "E")
    const rest = atRest(doc)
    const d = rest.reading(led, "D")
    const vt = thermalVolts(NOMINAL)
    const { vf } = getDef("led")!.model!.find((m) => m.kind === "D") as { vf: (p: Record<string, string>) => number }
    expect.soft(d.current).toBeNearRel(saturationCurrent(vf({ value: "red" }), 1.8, vt) * (Math.exp(d.voltage / (1.8 * vt)) - 1), 1e-4)
    expect.soft(330 * d.current + d.voltage).toBeNear(5, 1e-4)
    expect.soft(rest.reads.parts[partKey(led.id, "LED")]).toMatchObject({ on: true, amps: d.current })
    const [ib, ic, vbe] = [rest.amps(q, "B"), rest.amps(q, "C"), rest.volts(q, "B")]
    expect.soft(ic / ib).toBeNearRel(Number(getDef("npn")!.defaults!.beta ?? 200), 1e-4)
    expect.soft(vbe).toBeNear(vt * Math.log(ic / 1e-14), 1e-6)
    expect.soft(1e5 * ib + vbe).toBeNear(5, 1e-4)
  })

  it("lets no direct current through a transformer: the primary is its copper, and burns", () => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [src, t, load] = [source("12 V"), add("transformer", { value: "230 V", sec: "12 V", rp: "20 Ω" }), resistor("100 Ω")]
    wire(src, "+", t, "P1")
    ground(t, "P2", "S2")
    wire(t, "S1", load, "1")
    ground(load, "2")
    const rest = atRest(doc)
    expect(rest.amps(t, "P1")).toBeNearRel(12 / 20.001, 1e-4)
    expect(rest.amps(load, "1")).toBeNear(0, 1e-8)
    expect(rest.warnings.map((w) => w.object)).toEqual([t.id])
  })

  it("gives a battery its voltage under the load for good, and its charge to keep", () => {
    const chem = chemistryById("li-ion")
    const loaded = (soc: string, ohms: string) => {
      const { doc, add, resistor, ground, wire } = bench()
      const [bat, r] = [add("battery", { chem: "li-ion", cells: "2", capacity: "2 Ah", soc, rint: "200 mΩ" }), resistor(ohms)]
      wire(bat, "+", r, "1")
      ground(bat, "-")
      ground(r, "2")
      return { rest: atRest(doc), bat }
    }
    for (const soc of [0.2, 0.9]) {
      const [idle, busy] = [loaded(String(100 * soc), "1 GΩ"), loaded(String(100 * soc), "10 Ω")]
      const ocv = 2 * cellOcv(chem, soc)
      expect.soft(idle.rest.volts(idle.bat, "+"), `${soc} idle`).toBeNear(ocv, 1e-6)
      const { r1, r2 } = chem.polarization
      const load = busy.rest.volts(busy.bat, "+") / 10
      // The engine keeps a cell's resistance in steps of 1 %.
      expect.soft(ocv - busy.rest.volts(busy.bat, "+"), `${soc} loaded`).toBeNearRel(load * 2 * packResistance(chem, 0.1, soc) * (1 + r1 + r2), 0.01)
      expect.soft(busy.rest.reading(busy.bat, "BAT").charge).toBe(soc)
    }
  })

  it("has a resettable fuse tripped where its load would trip it, held to what keeps it hot", () => {
    const through = (ohms: string) => {
      const { doc, add, source, ground, resistor, wire } = bench()
      const [src, fuse, r] = [source("5 V"), add("polyfuse", { model: "MF-MSMF010" }), resistor(ohms)]
      wire(src, "+", fuse, "1")
      wire(fuse, "2", r, "1")
      ground(r, "2")
      return { rest: atRest(doc), fuse }
    }
    // Holds 0.1 A and trips at 0.3 A.
    const [held, tripped] = [through("60 Ω"), through("1 Ω")]
    expect(held.rest.amps(held.fuse, "1")).toBeNearRel(5 / 60.701, 1e-4)
    const { state, reading } = tripped.rest
    expect(state).toBe("rest")
    expect(reading(tripped.fuse, "R").extra).toMatchObject({ state: "tripped" })
    expect(reading(tripped.fuse, "R").power).toBeNearRel(0.8, 2e-3)
  })

  it("solves an op amp's loop, and leaves it at a rail without one", () => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [rail, vin, u, rf, rg, open] = [source("12 V"), source("500 mV"), add("opamp-generic"), resistor("100 kΩ"), resistor("10 kΩ"), add("opamp-generic")]
    for (const a of [u, open]) {
      wire(rail, "+", a, "V+")
      ground(a, "V-")
      wire(vin, "+", a, "IN+")
    }
    wire(u, "OUT", rf, "1")
    wire(rf, "2", u, "IN-")
    wire(rg, "1", u, "IN-")
    ground(rg, "2")
    ground(open, "IN-")
    const rest = atRest(doc)
    expect(rest.volts(u, "OUT")).toBeNearRel(11 * 0.5, 2e-4)
    expect(rest.volts(open, "OUT")).toBeGreaterThan(10)
  })

  it("takes a rating as passed for good, and says nothing of a load it can stand", () => {
    const { doc, source, ground, resistor, wire } = bench()
    const [src, hot, cool] = [source("5 V"), resistor("50 Ω", "0.25"), resistor("150 Ω", "0.25")]
    for (const r of [hot, cool]) {
      wire(src, "+", r, "1")
      ground(r, "2")
    }
    const rest = atRest(doc)
    expect(rest.warnings).toEqual([{ object: hot.id, ref: "R1", reason: "power 499.97 mW exceeds the 250.00 mW rating" }])
    expect(rest.amps(hot, "1"), "and the part works on").toBeNearRel(0.1, 1e-4)
  })
})

describe("logic at rest", () => {
  const nand = (a: string, b: string) => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [vcc, u, load] = [source("5 V"), add("74ls00"), resistor("10 kΩ")]
    wire(u, "2Y", load, "1")
    ground(load, "2")
    wire(vcc, "+", u, "VCC")
    ground(u, "GND")
    for (const [pin, level] of [["1A", a], ["1B", b]]) if (level === "1") wire(vcc, "+", u, pin)
    else ground(u, pin)
    // The second gate inverts the first.
    wire(u, "1Y", u, "2A")
    wire(vcc, "+", u, "2B")
    const rest = atRest(doc)
    return [rest.state, rest.volts(u, "1Y") > 2.4 ? 1 : 0, rest.volts(u, "2Y") > 2.4 ? 1 : 0]
  }
  it("a chain of gates answers from its inputs", () => {
    expect([nand("0", "0"), nand("0", "1"), nand("1", "0"), nand("1", "1")]).toEqual([["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 0, 1]])
  })

  it("a ring of three inverters never rests, and only what it moves is unknown", () => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [vcc, u, load] = [source("5 V"), add("74ls04"), resistor("10 kΩ")]
    wire(u, "5Y", load, "1")
    ground(load, "2")
    wire(vcc, "+", u, "VCC")
    ground(u, "GND", "5A")
    for (const [y, a] of [["1Y", "2A"], ["2Y", "3A"], ["3Y", "1A"]]) wire(u, y, u, a)
    const rest = atRest(doc)
    expect([rest.state, rest.busy]).toEqual(["restless", ["U1"]])
    expect([rest.volts(u, "1Y"), rest.volts(u, "2Y"), rest.volts(u, "3Y")]).toEqual([NaN, NaN, NaN])
    expect(rest.volts(u, "VCC")).toBeNear(5, 1e-3)
    expect(rest.volts(u, "5Y")).toBeGreaterThan(2.4)
    expect(rest.warnings, "a circuit on the move is held to no rating").toEqual([])
  })

  /** A 555 on 9 V as an astable, its RESET pin where told. */
  function astable(reset: "VCC" | "GND") {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [vcc, u, ra, rb, c] = [source("9 V"), add("ne555"), resistor("10 kΩ"), resistor("10 kΩ"), add("capacitor", { value: "10 nF" })]
    wire(vcc, "+", u, "VCC")
    ground(u, "GND")
    if (reset === "VCC") wire(vcc, "+", u, "RESET")
    else ground(u, "RESET")
    wire(vcc, "+", ra, "1")
    wire(ra, "2", u, "DIS")
    wire(ra, "2", rb, "1")
    wire(rb, "2", u, "THRES")
    wire(u, "THRES", u, "TRIG")
    wire(u, "TRIG", c, "1")
    ground(c, "2")
    return { rest: atRest(doc), u, c }
  }
  it("a 555 left to run never rests; held in reset it does, its capacitor empty", () => {
    const [free, held] = [astable("VCC"), astable("GND")]
    expect([free.rest.state, free.rest.busy, free.rest.volts(free.u, "OUT")]).toEqual(["restless", ["U1"], NaN])
    expect([held.rest.state, held.rest.busy]).toEqual(["rest", []])
    expect(held.rest.volts(held.u, "OUT")).toBeLessThan(0.2)
    expect(held.rest.volts(held.c, "1"), "DISCH holds it at its saturation voltage").toBeLessThan(0.1)
  })
})

describe("what of the bench a DC analysis holds", () => {
  it("a board's pins, as its firmware has them", () => {
    const doc = nucleoBlink.build(GRID)
    const board = doc.objects.find((o) => o.props?.ref === "U1")!
    board.props = { ...board.props, firmware: "nucleo-blink.elf", firmwareData: readFileSync(join(FIRMWARE, "prebuilt", "nucleo-blink.U1.elf")).toString("base64") }
    const led = doc.objects.find((o) => o.def === "led")!
    const loop = new SimLoop()
    loop.setDoc(circuitOf(doc))
    loop.setParts(doc.parts)
    expect(loop.heldPins(), "nothing has set a pin before the bench ran").toBeNull()
    expect(atRest(doc).amps(led, "1"), "so the board's pins float").toBeNear(0, 1e-6)
    loop.setRunning(true)
    /** The bench's volts and the rest they are held to, the first time the LED is seen on and off. */
    const seen = new Map<boolean, { live: Record<string, number>; rest: ReturnType<typeof atRest> }>()
    try {
      for (let ms = 20; ms < 3000 && seen.size < 2; ms += 20) {
        loop.advance(ms)
        const { pinVoltage, pinCurrent } = loop.snapshot()!
        const lit = pinCurrent[pinKey(led.id, "1")] > 1e-3
        if (loop.now.time >= 0.1 && !seen.has(lit)) seen.set(lit, { live: { ...pinVoltage }, rest: atRest(doc, { held: loop.heldPins() }) })
      }
    } finally {
      loop.dispose()
    }
    expect(seen.size, "the LED was seen on and off").toBe(2)
    for (const [lit, { live, rest }] of seen) {
      expect(rest.state).toBe("rest")
      for (const [pin, v] of Object.entries(live)) expect.soft(rest.reads.pinVoltage[pin], `${pin} with the LED ${lit ? "on" : "off"}`).toBeNear(v, 1e-3)
    }
  })

  it("a counter's count, while the decoder after it is worked out", () => {
    const doc = ttlCounter.build(GRID)
    const loop = new SimLoop()
    loop.setDoc(circuitOf(doc))
    loop.setParts(doc.parts)
    loop.setRunning(true)
    try {
      for (let ms = 20; ms <= 400; ms += 20) loop.advance(ms)
      const held = loop.heldPins()!
      const ids = (def: RegExp) => doc.objects.filter((o) => def.test(o.def)).map((o) => o.id)
      const holds = new Set(Object.keys(held.pins).map((key) => key.slice(0, key.indexOf(":"))))
      expect(ids(/^74ls90$/).every((id) => holds.has(id))).toBe(true)
      expect(ids(/^74ls47$/).some((id) => holds.has(id))).toBe(false)
      const live = loop.snapshot()!
      const rest = atRest(doc, { held })
      const segments = ids(/^74ls47$/).flatMap((id) => ["a", "b", "c", "d", "e", "f", "g"].map((pin) => pinKey(id, pin)))
      expect(segments.length).toBeGreaterThan(0)
      for (const key of segments) expect.soft(rest.reads.pinVoltage[key], key).toBeNear(live.pinVoltage[key], 5e-3)
      expect([ids(/^74ls47$/).every((id) => id in rest.reads.digital), ids(/^74ls90$/).some((id) => id in rest.reads.digital)], "only what it worked out it speaks for").toEqual([true, false])
    } finally {
      loop.dispose()
    }
  })
})

describe("a sweep", () => {
  it("follows a source and a resistance exactly, at every point", () => {
    const { doc, source, ground, resistor, wire } = bench()
    const [src, r1, r2] = [source("5 V", { rint: "1 Ω" }), resistor("1 kΩ"), resistor("2 kΩ")]
    wire(src, "+", r1, "1")
    wire(r1, "2", r2, "1")
    ground(r2, "2")
    const curves = { mid: volts(r2, "1"), i: amps(r1, "1"), gone: volts({ ...r1, id: "gone" }, "1") }
    const byVolts = swept(doc, curves, [src, "value", -5, 5], { points: 11 })
    expect([byVolts.missing, byVolts.unsolved, byVolts.restless, byVolts.warnings, byVolts.at]).toEqual([["gone"], null, null, [], 5])
    expect(byVolts.curves.mid.t).toEqual([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5])
    byVolts.curves.mid.t.forEach((v, k) => {
      expect.soft(byVolts.curves.mid.v[k], `${v} V`).toBeNear((2000 / 3001) * v, 1e-6)
      expect.soft(byVolts.curves.i.v[k], `${v} V`).toBeNear(v / 3001, 1e-9)
    })
    const byOhms = swept(doc, curves, [r2, "value", 0, 10_000], { points: 21 })
    byOhms.curves.mid.t.forEach((r, k) => expect.soft(byOhms.curves.mid.v[k], `${r} Ω`).toBeNear((5 * r) / (1001 + r), 1e-6))
  })

  it("takes all symbols of one supply through the range together, and says which sources stand still", () => {
    const { doc, add, ground, resistor, wire } = bench()
    const rails = [add("supply", { value: "+5V", voltage: "5 V" }), add("supply", { value: "+5V", voltage: "5 V" })]
    const other = add("supply", { value: "+9V", voltage: "9 V" })
    const clock = add("pulse-source", { ref: "G1", high: "5 V", low: "0 V" })
    ground(clock, "-")
    const loads = [...rails, other].map((rail) => {
      const r = resistor("10 kΩ")
      wire(rail, "V", r, "1")
      ground(r, "2")
      return r
    })
    const { curves, stilled } = swept(doc, { a: volts(loads[0], "1"), b: volts(loads[1], "1"), c: volts(loads[2], "1") }, [rails[0], "voltage", 0, 4], { points: 5 })
    for (const [k, v] of [0, 1, 2, 3, 4].entries()) expect([curves.a.v[k], curves.b.v[k], curves.c.v[k]], `${v} V`).toEqual([expect.closeTo(v, 4), expect.closeTo(v, 4), expect.closeTo(9, 4)])
    expect(stilled).toEqual(["G1"])
  })

  it("shows a Schmitt trigger's hysteresis, each point starting where the last one left the circuit", () => {
    const { doc, add, source, ground, resistor, wire } = bench()
    const [rail, vin, u, up, down, back] = [source("10 V"), source("0 V"), add("opamp-generic"), resistor("10 kΩ"), resistor("10 kΩ"), resistor("20 kΩ")]
    wire(rail, "+", u, "V+")
    ground(u, "V-")
    wire(vin, "+", u, "IN-")
    wire(rail, "+", up, "1")
    for (const [r, pin] of [[up, "2"], [down, "1"], [back, "1"]] as const) wire(u, "IN+", r, pin)
    ground(down, "2")
    wire(back, "2", u, "OUT")
    const curves = { out: volts(u, "OUT"), ref: volts(u, "IN+") }
    const [rising, falling] = [swept(doc, curves, [vin, "value", 0, 10], { points: 1001 }), swept(doc, curves, [vin, "value", 10, 0], { points: 1001 })]
    expect(falling.curves.out.t).toEqual(rising.curves.out.t)
    expect(falling.at).toBe(0)
    /** The first input past which the output is low. */
    const flips = ({ curves: { out } }: typeof rising) => out.t[out.v.findIndex((v) => v < 5)]
    const [high, low] = [rising.curves.out.v[0], falling.curves.out.v[1000]]
    // The divider's two 10 kΩ make 5 V behind 5 kΩ; the output pulls on it through 20 kΩ.
    const reference = (out: number) => (5 / 5 + out / 20) / (1 / 5 + 1 / 20)
    expect.soft(flips(rising)).toBeNear(reference(high), 0.0101)
    expect.soft(flips(falling)).toBeNear(reference(low), 0.0101)
    expect(flips(rising) - flips(falling)).toBeGreaterThan(1.5)
  })

  it("takes a battery down its discharge curve", () => {
    const { doc, add, resistor, ground, wire } = bench()
    const [bat, r] = [add("battery", { chem: "li-ion", cells: "1", soc: "50" }), resistor("1 GΩ")]
    wire(bat, "+", r, "1")
    ground(bat, "-")
    ground(r, "2")
    const { t, v } = swept(doc, { v: volts(bat, "+") }, [bat, "soc", 100, 0], { points: 51 }).curves.v
    expect([t[0], t[50]]).toEqual([0, 100])
    t.forEach((soc, k) => expect.soft(v[k], `${soc} %`).toBeNear(cellOcv(chemistryById("li-ion"), soc / 100), 1e-6))
  })

  it("has no value where the circuit does not rest, and names what keeps switching and from where", () => {
    // A 555 astable whose RESET is let go on the way.
    const { doc, add, source, ground, resistor, wire } = bench()
    const [vcc, reset, u, ra, rb, c] = [source("9 V"), source("0 V"), add("ne555"), resistor("10 kΩ"), resistor("10 kΩ"), add("capacitor", { value: "10 nF" })]
    wire(vcc, "+", u, "VCC")
    ground(u, "GND")
    wire(reset, "+", u, "RESET")
    wire(vcc, "+", ra, "1")
    wire(ra, "2", u, "DIS")
    wire(ra, "2", rb, "1")
    wire(rb, "2", u, "THRES")
    wire(u, "THRES", u, "TRIG")
    wire(u, "TRIG", c, "1")
    ground(c, "2")
    const run = swept(doc, { out: volts(u, "OUT"), rail: volts(vcc, "+") }, [reset, "value", 0, 2], { points: 21 })
    const { t, v } = run.curves.out
    const first = v.findIndex(Number.isNaN)
    // RESET lets go at 0.7 V (SLFS022K §5.5).
    expect(t[first]).toBeNear(0.7, 0.101)
    expect(v.slice(0, first).every((x) => x < 0.2)).toBe(true)
    expect(v.slice(first).every(Number.isNaN)).toBe(true)
    expect(run.restless).toEqual({ points: 21 - first, first: t[first], busy: ["U1"] })
    expect(run.curves.rail.v.every((x) => Math.abs(x - 9) < 1e-3), "the rail stays known").toBe(true)
  })

  it("names a part past its rating once, with the first value it was past it at, whatever the slices", () => {
    const { doc, source, ground, resistor, wire } = bench()
    const [src, r] = [source("0 V"), resistor("100 Ω", "0.25")]
    wire(src, "+", r, "1")
    ground(r, "2")
    for (const slice of [0, 1e9]) {
      const { warnings } = swept(doc, { v: volts(r, "1") }, [src, "value", 0, 10], { points: 101, slice })
      // 5 V is 0.25 W to the letter, less the source's own milliohm.
      expect(warnings.map((w) => [w.ref, w.at])).toEqual([["R1", 5.1]])
    }
  })
})

describe("what can be swept", () => {
  const options = (def: string, props: Record<string, string> = {}) => sweepOptions([{ id: "x", def, x: 0, y: 0, props }]).map((o) => [o.field.key, o.value])
  it("the voltage of a source, a resistance, a slider; nothing that takes time or changes the part", () => {
    expect(options("dc-source", { value: "12 V" })).toEqual([["value", 12], ["rint", 0.5]])
    expect(options("ac-source")).toEqual([["offset", 0], ["rint", 0.5]])
    expect(options("pulse-source")).toEqual([["low", 0], ["rint", 1]])
    expect(options("resistor", { value: "4.7 kΩ" })).toEqual([["value", 4700]])
    expect(options("potentiometer")).toEqual([["value", 10_000], ["pos", 0.5]])
    expect(options("battery")).toEqual([["soc", 100], ["temp", 25]])
    for (const def of ["capacitor", "capacitor-polarized", "inductor", "led", "nmos", "polyfuse", "ground"]) expect.soft(options(def), def).toEqual([])
  })

  it("of every part in the catalogue, a swept setting gives what the part drawn with it gives", () => {
    const checked: string[] = []
    for (const def of allDefs()) {
      // A board shows its supply on its power pins.
      const pins = def.pins.length <= 8 ? def.pins : def.pins.filter((pin) => pin.kind === "power").slice(0, 8)
      for (const { field, value } of sweepOptions([{ id: "x", def: def.id, x: 0, y: 0, props: {} }])) {
        const drawn = (props: Record<string, string>) => {
          const { doc, add, source, ground, resistor, wire } = bench()
          const [part, src] = [add(def.id, props), source("5 V", { rint: "10 Ω" })]
          pins.forEach((pin, k) => {
            const r = resistor(`${1 + k} kΩ`)
            wire(part, pin.id, r, "1")
            if (k % 2) ground(r, "2")
            else wire(r, "2", src, "+")
          })
          return { doc, part, curves: Object.fromEntries(pins.map((pin) => [pin.id, volts(part, pin.id)])) }
        }
        const to = field.type === "range" ? field.min + 0.75 * (field.max - field.min) : value ? 1.5 * value : 2
        const [plain, set] = [drawn({}), drawn({ [field.key]: fieldText(field, to) })]
        const from = field.type === "range" ? field.min + 0.25 * (field.max - field.min) : 0.5 * to
        const run = swept(plain.doc, plain.curves, [plain.part, field.key, from, to], { points: 3 })
        const rest = atRest(set.doc)
        expect.soft(run.missing).toEqual([])
        expect.soft(() => structuredClone(field), `${def.id} ${field.key} goes to the worker`).not.toThrow()
        for (const pin of pins) expect.soft(run.curves[pin.id].v[2], `${def.id} ${field.key}, ${pin.id}`).toBeNear(rest.volts(set.part, pin.id), 1e-5)
        if (pins.some((pin) => Math.abs(run.curves[pin.id].v[2] - run.curves[pin.id].v[0]) > 1e-6)) checked.push(`${def.id} ${field.key}`)
      }
    }
    expect(checked.length).toBeGreaterThan(20)
  })
})
