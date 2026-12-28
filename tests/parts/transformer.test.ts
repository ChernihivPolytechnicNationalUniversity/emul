import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { reading, start } from "../lib/field-bench"

describe("transformer", () => {
  it("on mains draws its magnetising current", () => {
    const { doc, place, wire } = builder(GRID)
    const mains = place("ac-source", 0, 0)
    const tr = place("transformer", 6, 0)
    const load = place("resistor", 14, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 8)
    wire(mains, "+", tr, "P1")
    wire(mains, "-", tr, "P2")
    wire(tr, "S1", load, "1")
    wire(tr, "S2", load, "2")
    wire(tr, "S2", gnd, "GND")
    wire(mains, "-", gnd, "GND")
    const snap = start(doc).run(0.3)
    expect.soft(reading(snap, mains.id).rms!.current * 1e3, "primary current: load 6.3 mA plus ~15 mA magnetising, in quadrature (mA)").toBeNear(16, 3)
    expect.soft(reading(snap, load.id).rms!.voltage, "secondary under load (V RMS)").toBeNear(11.8, 0.3)
    expect.soft(snap.damage[tr.id], "intact").toBeFalsy()
  })

  it("on a battery burns its primary", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "230 V", imax: "10 A" })
    const tr = place("transformer", 6, 0)
    const load = place("resistor", 14, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 8)
    wire(bat, "+", tr, "P1")
    wire(bat, "-", tr, "P2")
    wire(tr, "S1", load, "1")
    wire(tr, "S2", load, "2")
    wire(tr, "S2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(0.5).damage[tr.id], "the magnetising inductance holds the current back at first").toBeFalsy()
    const snap = t.run(2.5)
    expect(snap.damage[tr.id]?.fail ?? "fine", "on DC the primary winding burnt").toBe("open")
  })

  it("with its secondary shorted overheats in seconds, not milliseconds", { tags: ["slow"] }, () => {
    const { doc, place, wire } = builder(GRID)
    const mains = place("ac-source", 0, 0)
    const tr = place("transformer", 6, 0)
    const short = place("resistor", 14, 0, { value: "0.1 Ω", power: "100" })
    const gnd = place("ground", 3, 8)
    wire(mains, "+", tr, "P1")
    wire(mains, "-", tr, "P2")
    wire(tr, "S1", short, "1")
    wire(tr, "S2", short, "2")
    wire(tr, "S2", gnd, "GND")
    wire(mains, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(5).damage[tr.id], "alive at 5 s").toBeFalsy()
    expect.soft(t.run(15).damage[tr.id]?.fail ?? "fine", "the winding burnt open by 20 s").toBe("open")
  })
})
