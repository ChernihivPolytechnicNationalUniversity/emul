import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { reading, start } from "../lib/field-bench"

describe("diode ratings", () => {
  it("fails short past its current and keeps conducting", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V", imax: "10 A" })
    const d = place("diode", 6, 0, { value: "1N4148", vf: "0.7", imax: "300 mA", vrev: "100 V" })
    const r = place("resistor", 12, 0, { value: "2 Ω", power: "25" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", d, "1")
    wire(d, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(0.3).damage[d.id], "1.6 A, five times its average rating: it takes a while").toBeFalsy()
    const snap = t.run(0.7)
    expect.soft(snap.damage[d.id], "the diode burnt").toBeTruthy()
    expect.soft(snap.damage[d.id]?.fail ?? "?", "as a short").toBe("short")
    expect.soft(Math.abs(reading(snap, r.id).current) * 1e3, "current after: 5 / (2 + 0.5 + 0.01) (mA)").toBeNear(1992, 10)
  })

  it("a 1N4148 holds its 1 A surge for about a second (onsemi 1N914/D)", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "10 V", imax: "10 A" })
    const d = place("diode", 6, 0)
    const r = place("resistor", 12, 0, { value: "9.1 Ω", power: "100" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", d, "1")
    wire(d, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    expect.soft(t.run(0.8).damage[d.id], "alive at 0.8 s").toBeFalsy()
    expect.soft(t.run(0.5).damage[d.id], "dead by 1.3 s").toBeTruthy()
  })
})
