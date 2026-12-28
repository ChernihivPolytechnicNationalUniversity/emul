/** The rating of a contact is a switching rating: it welds only when the contact spot melts. */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { type Probe } from "@/sim/loop"
import { failures, reading, start } from "../lib/field-bench"

describe("switch and pushbutton contacts", () => {
  it("arc when they break the current of a 100 mH coil, and survive it", () => {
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
    const gap: Probe = { id: "gap", a: pinKey(sw.id, "1"), b: pinKey(sw.id, "2") }
    const t = start(doc, [gap])
    let snap = t.run(0.02)
    expect.soft(Math.abs(reading(snap, l.id).current) * 1e3, "current settles to 12 / (100 + 0.5 + 0.05) (mA)").toBeNear(119.3, 0.5)
    t.parts({ [partKey(sw.id, "SW")]: { on: false } })
    snap = t.run(0.0002)
    expect.soft(snap.probes.gap.max, "the gap struck: probe saw ≥ 300 V across the switch").toBeGreaterThanOrEqual(300)
    expect.soft(reading(snap, sw.id).extra?.state ?? "?", "the switch is arcing").toBe("arcing")
    expect.soft(Math.abs(reading(snap, l.id).current) * 1e3, "the coil's current keeps flowing through the arc (mA)").toBeGreaterThan(60)
    snap = t.run(0.02)
    expect.soft(reading(snap, sw.id).extra?.state ?? "?", "20 ms on, the arc is out").toBe("open")
    expect.soft(Math.abs(reading(snap, l.id).current) * 1e3, "and the current is gone (mA)").toBeNear(0, 0.5)
    expect.soft(failures(snap), "nothing burnt").toBe("")
  })

  const circuit = (def: "pushbutton" | "switch", supply: Record<string, string>, load: Record<string, string>) => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, supply)
    const sw = place(def, 6, 0)
    const r = place("resistor", 12, 0, load)
    const gnd = place("ground", 3, 6)
    wire(bat, "+", sw, "1")
    wire(sw, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    return { doc, sw, r, close: def === "pushbutton" ? { pressed: true } : { on: true }, open: def === "pushbutton" ? { pressed: false } : { on: false } }
  }

  it.each([
    ["pushbutton", "twice its 50 mA from 4.5 V", { value: "4.5 V" }, { value: "45 Ω", power: "1" }, 0.1],
    ["pushbutton", "1 A from 5 V, 20 × its rating", { value: "5 V" }, { value: "4.4 Ω", power: "5" }, 1],
    ["switch", "5 A from 12 V, past its 3 A", { value: "12 V", rint: "0.05 Ω", imax: "10 A" }, { value: "2.3 Ω", power: "100" }, 5],
  ] as const)("a %s carrying %s opens again when let go", (def, _, supply, load, amps) => {
    const { doc, sw, r, close, open } = circuit(def, supply, load)
    const t = start(doc)
    t.run(0.01)
    t.parts({ [partKey(sw.id, "SW")]: close })
    let snap = t.run(2)
    expect.soft(Math.abs(reading(snap, r.id).current), "the load current (A)").toBeNearRel(amps, 0.1)
    expect.soft(reading(snap, sw.id).load ?? 0, "the inspector shows it over its rating").toBeGreaterThan(1)
    t.parts({ [partKey(sw.id, "SW")]: open })
    snap = t.run(0.05)
    expect.soft(failures(snap), "nothing welded").toBe("")
    expect.soft(Math.abs(reading(snap, r.id).current), "released, the current stops (A)").toBeNear(0, 1e-6)
  })

  // 1000 µF 16 V: UVR's tan δ 0.20 puts its ESR at 0.27 Ω, so with the cells' 0.42 Ω the inrush is ~6 A.
  it("a toggle closing three AA cells onto 1000 µF rides out the 6 A inrush", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("battery", 0, 0, { chem: "alkaline", cells: "3", capacity: "2.5 Ah" })
    const sw = place("switch", 6, 0)
    const c = place("capacitor-polarized", 12, 0, { value: "1000 µF", vmax: "16 V" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", sw, "1")
    wire(sw, "2", c, "1")
    wire(c, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    t.run(0.01)
    t.parts({ [partKey(sw.id, "SW")]: { on: true } })
    expect.soft(Math.abs(reading(t.run(3e-5), sw.id).current), "the first step's inrush (A)").toBeGreaterThan(5)
    expect.soft(failures(t.run(0.1)), "nothing welded").toBe("")
    t.parts({ [partKey(sw.id, "SW")]: { on: false } })
    expect.soft(reading(t.run(0.01), sw.id).extra?.state ?? "?", "it opens again").toBe("open")
  })

  it.each([
    ["pushbutton", { value: "5 V", rint: "0.05 Ω", imax: "100 A" }],
    ["switch", { value: "12 V", rint: "0.01 Ω", imax: "500 A" }],
  ] as const)("a %s shorting a stiff supply welds and stays closed", (def, supply) => {
    const { doc, sw, r, close, open } = circuit(def, supply, { value: "0.05 Ω", power: "1000" })
    const t = start(doc)
    t.run(0.01)
    t.parts({ [partKey(sw.id, "SW")]: close })
    let snap = t.run(0.01)
    expect.soft(snap.damage[sw.id]?.fail ?? "fine", "welded").toBe("short")
    expect.soft(snap.damage[sw.id]?.reason ?? "", "past the melting voltage of the contact spot").toMatch(/^contacts welded: .* past the 370(\.\d+)? mV/)
    t.parts({ [partKey(sw.id, "SW")]: open })
    snap = t.run(0.05)
    expect.soft(Math.abs(reading(snap, r.id).current), "released, the current still flows (A)").toBeGreaterThan(1)
  })
})
