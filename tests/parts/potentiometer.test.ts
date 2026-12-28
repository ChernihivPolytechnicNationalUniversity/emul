import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { reading, start } from "../lib/field-bench"

describe("potentiometer", () => {
  it("burns at one end of its track and keeps working at the other", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V", imax: "10 A" })
    const pot = place("potentiometer", 6, 0, { value: "100 Ω", pos: "0.02", power: "0.25" })
    const r = place("resistor", 12, 0, { value: "100 Ω", power: "5" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", pot, "1")
    wire(pot, "W", gnd, "GND")
    wire(pot, "2", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.2)
    expect.soft(snap.damage[pot.id], "the 2 Ω end of the track burnt").toBeTruthy()
    expect.soft(snap.damage[pot.id]?.fatal, "but not the whole part").toBeFalsy()
    expect.soft(reading(snap, pot.id, 1), "the other half still reads").toBeTruthy()
  })

  // Bourns: the wiper current is limited to √(P / R) wherever the wiper sits.
  const rheostat = (pos: string, series: string) => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const pot = place("potentiometer", 6, 0, { value: "10 kΩ", pos, power: "0.25" })
    const r = place("resistor", 12, 0, { value: series, power: "1" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", pot, "1")
    wire(pot, "W", r, "1")
    wire(r, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    return { doc, pot }
  }

  it("carries 4 mA through 1 % of a 10 kΩ ¼ W track, inside its √(P / R) of 5 mA (Bourns)", () => {
    const { doc, pot } = rheostat("0.01", "1.1 kΩ")
    const snap = start(doc).run(2)
    expect.soft(Math.abs(reading(snap, pot.id).current) * 1e3, "wiper current (mA)").toBeNear(4, 0.2)
    expect.soft(snap.damage[pot.id], "intact").toBeFalsy()
  })

  it("burns that end at 10 mA, though it dissipates only 10 mW", () => {
    const { doc, pot } = rheostat("0.01", "390 Ω")
    const snap = start(doc).run(2)
    expect.soft(snap.damage[pot.id], "the end of the track burnt").toBeTruthy()
    expect.soft(snap.damage[pot.id]?.fatal, "but not the other half").toBeFalsy()
  })
})
