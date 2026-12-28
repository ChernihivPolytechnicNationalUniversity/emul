import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { circuit } from "@/schematic/code/circuit"
import { draw } from "@/schematic/code/draw"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import type { TimingMode } from "@/sim/timing"

const LOAD_OHMS = 1000
const SUPPLY_VOLTS = 5
const LINKED_AMPS = SUPPLY_VOLTS / LOAD_OHMS

function run(doc: Schematic, mode: TimingMode = "fixed", seconds = 0.3) {
  const loop = new SimLoop()
  loop.setTiming({ mode, precision: 1 })
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  for (let ms = 0; ms <= seconds * 1000; ms += 30) loop.advance(ms)
  return loop.snapshot()!
}

const readingsAreFinite = (snap: ReturnType<typeof run>) => snap.readings.every((r) => [r.current, r.voltage, r.power].every((n) => Number.isFinite(n)))

function inSeries(def: string, props: Record<string, string>, pins: [string, string] = ["1", "2"], mode: TimingMode = "fixed", state?: { part: string; on: boolean }) {
  const { doc, place, wire } = builder(GRID)
  const source = place("dc-source", 0, 0, { value: `${SUPPLY_VOLTS} V`, rint: "1 mΩ" })
  const link = place(def, 10, 0, props)
  const load = place("resistor", 20, 0, { value: "1 kΩ" })
  const ground = place("ground", 4, 20)
  wire(source, "+", link, pins[0])
  wire(link, pins[1], load, "1")
  wire(load, "2", ground, "GND")
  wire(source, "-", ground, "GND")
  if (state) doc.parts[partKey(link.id, state.part)] = { on: state.on }
  const snap = run(doc, mode)
  const of = (id: string) => snap.readings.find((r) => r.object === id)
  return { snap, load: Math.abs(of(load.id)?.current ?? 0), link: of(link.id) }
}

describe.each(["fixed", "adaptive"] as const)("a value of zero, %s steps", (mode) => {
  it("a resistor in series is a wire link", () => {
    for (const value of ["0 Ω", "0", "0 mΩ", "1e-12 Ω", "0.001 mΩ", "10 mΩ"]) {
      const { snap, load, link } = inSeries("resistor", { value }, undefined, mode)
      expect.soft(load, `${value}: through the load`).toBeNearRel(LINKED_AMPS, 1e-3)
      expect.soft(Math.abs(link!.current), `${value}: through the link, as its card shows`).toBeNearRel(LINKED_AMPS, 1e-3)
      expect.soft(Math.abs(link!.power), `${value}: it warms by nothing, W`).toBeLessThan(1e-6)
      expect.soft(readingsAreFinite(snap), `${value}: no NaN, no Infinity`).toBe(true)
      expect.soft(snap.damage, value).toEqual({})
    }
  })

  it.each(["dc-source", "ac-source", "pulse-source"])("a %s with 0 Ω inside drives its load as one with 1 mΩ does", (def) => {
    const amps = (rint: string) => {
      const { doc, place, wire } = builder(GRID)
      const source = place(def, 0, 0, def === "pulse-source" ? { rint, duty: "100" } : { rint, value: "5 V" })
      const load = place("resistor", 20, 0, { value: "1 kΩ" })
      const ground = place("ground", 4, 20)
      wire(source, "+", load, "1")
      wire(load, "2", ground, "GND")
      wire(source, "-", ground, "GND")
      const snap = run(doc, mode)
      expect.soft(readingsAreFinite(snap)).toBe(true)
      const reading = snap.readings.find((r) => r.object === load.id)!
      return reading.rms?.current ?? Math.abs(reading.current)
    }
    expect.soft(amps("1 mΩ"), "control").toBeNearRel(LINKED_AMPS, 0.02)
    expect.soft(amps("0 Ω"), "0 Ω").toBeNearRel(amps("1 mΩ"), 1e-3)
  })

  it("two 0 Ω sources of one voltage share a load; of two voltages they burn, and nothing reads NaN", () => {
    const pair = (second: string) => {
      const { doc, place, wire } = builder(GRID)
      const a = place("dc-source", 0, 0, { value: "5 V", rint: "0 Ω" })
      const b = place("dc-source", 10, 0, { value: second, rint: "0 Ω" })
      const load = place("resistor", 20, 0, { value: "1 kΩ" })
      const ground = place("ground", 4, 20)
      wire(a, "+", b, "+")
      wire(a, "+", load, "1")
      for (const [part, pin] of [[a, "-"], [b, "-"], [load, "2"]] as const) wire(part, pin, ground, "GND")
      const snap = run(doc, mode)
      expect.soft(readingsAreFinite(snap)).toBe(true)
      return { broken: Object.keys(snap.damage).length, load: Math.abs(snap.readings.find((r) => r.object === load.id)!.current) }
    }
    const same = pair("5 V")
    expect.soft(same.broken).toBe(0)
    expect.soft(same.load).toBeNearRel(LINKED_AMPS, 1e-3)
    expect.soft(pair("3.3 V").broken).toBeGreaterThan(0)
  })

  it("a ring of 0 Ω resistors with no source in it carries nothing", () => {
    const { doc, place, wire } = builder(GRID)
    const [a, b] = [0, 20].map((x) => place("resistor", x, 0, { value: "0 Ω" }))
    wire(a, "1", b, "1")
    wire(a, "2", b, "2")
    const snap = run(doc, mode)
    expect.soft(snap.readings.map((r) => Math.abs(r.current))).toEqual([0, 0])
  })

  it("a 0 H coil is a wire link, and a 0 F capacitor stays an open gap", () => {
    const coil = inSeries("inductor", { value: "0 H" }, undefined, mode)
    expect.soft(coil.load, "0 H").toBeNearRel(LINKED_AMPS, 1e-3)
    expect.soft(Math.abs(coil.link!.current), "0 H, on its card").toBeNearRel(LINKED_AMPS, 1e-3)
    expect.soft(inSeries("inductor", { value: "10 µH" }, undefined, mode).load, "control: 10 µH").toBeNearRel(LINKED_AMPS, 1e-3)
    expect.soft(inSeries("capacitor", { value: "0 F" }, undefined, mode).load, "0 F").toBeLessThan(1e-7)
  })
})

describe.each(["fixed", "adaptive"] as const)("next to nothing inside a part, %s steps", (mode) => {
  it("is a wire link: a capacitor's ESR, a coil's winding, a transistor's collector", () => {
    const parts = (ohms: string) => {
      const { doc, place, wire } = builder(GRID)
      const source = place("dc-source", 0, 0, { value: `${SUPPLY_VOLTS} V`, rint: "1 mΩ" })
      const ground = place("ground", 4, 40)
      const behind = (x: number, def: string, props: Record<string, string>, top: string, bottom: string) => {
        const load = place("resistor", x, 0, { value: "1 kΩ" })
        const part = place(def, x, 20, props)
        wire(source, "+", load, "1")
        wire(load, "2", part, top)
        wire(part, bottom, ground, "GND")
        return part
      }
      const capacitor = behind(20, "capacitor", { value: "1 µF", esr: ohms }, "1", "2")
      const coil = behind(40, "inductor", { value: "10 µH", dcr: ohms }, "1", "2")
      const transistor = behind(60, "npn", { rc: ohms }, "C", "E")
      const base = place("resistor", 80, 0, { value: "10 kΩ" })
      wire(source, "+", base, "1")
      wire(base, "2", transistor, "B")
      wire(source, "-", ground, "GND")
      const { pinVoltage } = run(doc, mode)
      return { capacitor: pinVoltage[pinKey(capacitor.id, "1")], coil: pinVoltage[pinKey(coil.id, "1")], collector: pinVoltage[pinKey(transistor.id, "C")] }
    }
    const [none, little] = [parts("0 Ω"), parts("1e-12 Ω")]
    expect.soft(little.capacitor, "charged through 1 kΩ for 300 time constants").toBeNear(SUPPLY_VOLTS, 1e-3)
    expect.soft(little.coil, "across the coil").toBeNear(0, 1e-3)
    expect.soft(little.collector, "saturated, as with 0 Ω").toBeNear(none.collector, 1e-6)
    expect.soft(none.collector, "control: Ebers–Moll with β 200 and 3 at 5 mA and 0.43 mA").toBeNear(0.0440, 1e-3)
  })
})

describe("where else a zero is typed", () => {
  it("a value that is no number stays an open part", () => {
    expect(inSeries("resistor", { value: "" }).load).toBeLessThan(1e-7)
  })

  it.each([["switch", "on"], ["pushbutton", "pressed"]])("a %s with 0 Ω contacts conducts closed and not open", (def, closed) => {
    const amps = (on: boolean) => {
      const { doc, place, wire } = builder(GRID)
      const source = place("dc-source", 0, 0, { value: "5 V", rint: "0 Ω" })
      const contact = place(def, 10, 0, { rcontact: "0 Ω" })
      const load = place("resistor", 20, 0, { value: "1 kΩ" })
      const ground = place("ground", 4, 20)
      wire(source, "+", contact, "1")
      wire(contact, "2", load, "1")
      wire(load, "2", ground, "GND")
      wire(source, "-", ground, "GND")
      doc.parts[partKey(contact.id, "SW")] = { [closed]: on }
      const snap = run(doc)
      return { load: Math.abs(snap.readings.find((r) => r.object === load.id)!.current), drop: Math.abs(snap.readings.find((r) => r.object === contact.id)?.voltage ?? 0) }
    }
    expect.soft(amps(true).load, "closed").toBeNearRel(LINKED_AMPS, 1e-3)
    expect.soft(amps(true).drop, "closed: volts across the contacts").toBeLessThan(1e-6)
    expect.soft(amps(false).load, "open").toBeLessThan(1e-7)
  })

  it.each([["0", LINKED_AMPS], ["1", SUPPLY_VOLTS / (LOAD_OHMS + 10e3)]])("a 10 kΩ potentiometer at %s", (pos, amps) => {
    expect(inSeries("potentiometer", { value: "10 kΩ", pos }, ["1", "W"]).load).toBeNearRel(amps, 1e-3)
  })

  it("a battery told 0 Ω drops next to nothing, one left blank what its chemistry says", () => {
    const sag = (rint: string) => {
      const { doc, place, wire } = builder(GRID)
      const battery = place("battery", 0, 0, { rint })
      const load = place("resistor", 20, 0, { value: "4 Ω", power: "5" })
      wire(battery, "+", load, "1")
      wire(load, "2", battery, "-")
      const reading = run(doc, "fixed", 0.1).readings.find((r) => r.object === load.id)!
      return Math.abs(reading.voltage)
    }
    expect.soft(sag("0 Ω") - sag(""), "volts gained").toBeGreaterThan(0.01)
    expect.soft(sag("0 Ω") - sag("0.01 mΩ"), "against 10 µΩ").toBeNear(0, 1e-3)
  })

  it("a transformer with 0 Ω windings still transforms", () => {
    const { doc, place, wire } = builder(GRID)
    const mains = place("ac-source", 0, 0, { value: "10 V", rint: "0 Ω" })
    const transformer = place("transformer", 10, 0, { value: "10 V", sec: "5 V", rs: "0 Ω", rp: "0 Ω" })
    const load = place("resistor", 24, 0, { value: "1 kΩ" })
    const ground = place("ground", 4, 20)
    wire(mains, "+", transformer, "P1")
    wire(mains, "-", transformer, "P2")
    wire(mains, "-", ground, "GND")
    wire(transformer, "S1", load, "1")
    wire(transformer, "S2", load, "2")
    wire(load, "2", ground, "GND")
    const reading = run(doc, "fixed", 0.5).readings.find((r) => r.object === load.id)!
    expect(reading.rms!.current).toBeNearRel(LINKED_AMPS, 0.02)
  })

  it("a circuit written in code conducts through its 0 Ω link", () => {
    const doc = draw(circuit("link", (c) => {
      const source = c.part("dc-source", { ref: "G1", at: [0, 2], props: { rint: "0 Ω" } })
      const link = c.part("resistor", { ref: "R1", at: [4, 1], props: { value: "0 Ω" } })
      const load = c.part("resistor", { ref: "R2", at: [12, 1], props: { value: "1 kΩ" } })
      c.wire(source.pin("+"), link.pin("1"))
      c.wire(link.pin("2"), load.pin("1"))
      c.wire(load.pin("2"), c.ground(20, 8), [{ x: 20 }])
      c.wire(source.pin("-"), c.ground(1, 8))
    }), GRID)
    const load = doc.objects.find((o) => o.props?.ref === "R2")!
    expect(Math.abs(run(doc).readings.find((r) => r.object === load.id)!.current)).toBeNearRel(LINKED_AMPS, 1e-3)
  })
})
