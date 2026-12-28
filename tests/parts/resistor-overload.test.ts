import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { failures, reading, start } from "../lib/field-bench"

describe("resistor overload, ¼ W film", () => {
  const across = (source: string, value: string, rint = "0.01 Ω") => {
    const { doc, place, wire } = builder(GRID)
    const bat = place(source === "mains" ? "ac-source" : "dc-source", 0, 0, source === "mains" ? {} : { value: source, rint, imax: "100 A" })
    const r = place("resistor", 6, 0, { value, power: "0.25" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    return { doc, r }
  }

  it("rides out IEC 60115-1's 2.5 × rated voltage for 5 s, and burns open if kept there", () => {
    const { doc, r } = across("12.5 V", "100 Ω")
    const t = start(doc)
    let snap = t.run(5)
    expect.soft(reading(snap, r.id).power, "6.25 × its rated power (W)").toBeNearRel(1.5625, 0.01)
    expect.soft(snap.damage[r.id], "intact after 5 s").toBeFalsy()
    snap = t.run(5)
    expect.soft(snap.damage[r.id]?.fail ?? "fine", "burnt open by 10 s").toBe("open")
  })

  it("takes a 100 ms pulse of 13 × its rating, inside Vishay's single-pulse curve for the 0207 body", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "18 V", rint: "0.01 Ω", imax: "100 A" })
    const sw = place("switch", 6, 0)
    const r = place("resistor", 12, 0, { value: "100 Ω", power: "0.25" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", sw, "1")
    wire(sw, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const t = start(doc)
    t.parts({ [partKey(sw.id, "SW")]: { on: true } })
    t.run(0.1)
    t.parts({ [partKey(sw.id, "SW")]: { on: false } })
    expect.soft(failures(t.run(1)), "nothing burnt").toBe("")
  })

  it("across the mains it is gone in milliseconds", () => {
    const { doc, r } = across("mains", "100 Ω")
    const snap = start(doc).run(0.1)
    expect.soft(snap.damage[r.id]?.fail ?? "fine", "burnt open").toBe("open")
  })
})
