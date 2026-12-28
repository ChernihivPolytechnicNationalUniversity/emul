/**
 * ESR from the Nichicon UVR catalogue (CAT.8100L, "Tangent of loss angle", 120 Hz, 20 °C):
 * tan δ max 0.28 / 0.24 / 0.20 / 0.16 / 0.14 / 0.12 / 0.10 / 0.08 at 6.3 / 10 / 16 / 25 / 35 /
 * 50 / 63 / 100 V, 0.20 at 160–315 V, 0.25 at 350–450 V, plus 0.02 for every 1000 µF over
 * 1000 µF; ESR = tan δ / (2π · 120 Hz · C).
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { buildNetlist } from "@/sim/netlist"
import { reading, start } from "../lib/field-bench"

const W = 2 * Math.PI * 120

function esrOf(props: Record<string, string>) {
  const { doc, place } = builder(GRID)
  const c = place("capacitor-polarized", 0, 0, props)
  const r = buildNetlist(doc).elements.filter((e) => e.object === c.id && e.kind === "R")
  expect(r).toHaveLength(1)
  return (r[0] as { value: number }).value
}

describe("electrolytic capacitor ESR (Nichicon UVR tan δ table)", () => {
  it("is tan δ / (2π · 120 Hz · C), a rating between rows taking the lower row's", () => {
    for (const [value, vmax, want] of [
      ["100 µF", "16 V", 0.2 / (W * 100e-6)],
      ["10 µF", "16 V", 0.2 / (W * 10e-6)],
      ["100 µF", "6.3 V", 0.28 / (W * 100e-6)],
      ["470 µF", "10 V", 0.24 / (W * 470e-6)],
      ["1000 µF", "25 V", 0.16 / (W * 1000e-6)],
      ["2200 µF", "35 V", (0.14 + 0.02) / (W * 2200e-6)],
      ["4700 µF", "16 V", (0.2 + 0.06) / (W * 4700e-6)],
      ["22 µF", "50 V", 0.12 / (W * 22e-6)],
      ["1 µF", "63 V", 0.1 / (W * 1e-6)],
      ["47 µF", "100 V", 0.08 / (W * 47e-6)],
      ["10 µF", "250 V", 0.2 / (W * 10e-6)],
      ["4.7 µF", "400 V", 0.25 / (W * 4.7e-6)],
      // Between rows the lower row's (larger) tan δ: a 20 V part is no better than a 16 V one.
      ["100 µF", "20 V", 0.2 / (W * 100e-6)],
    ] as const) expect.soft(esrOf({ value, vmax }), `${value} ${vmax}`).toBeNearRel(want, 1e-9)
  })

  it("the default part (10 µF 16 V) is 26.5 Ω at 120 Hz", () => {
    expect(esrOf({})).toBeNear(26.53, 0.01)
  })

  it("an ESR typed in the inspector wins", () => {
    expect(esrOf({ value: "100 µF", vmax: "16 V", esr: "80 mΩ" })).toBeNearRel(0.08, 1e-9)
  })
})

describe("electrolytic capacitor polarity", () => {
  it("the wrong way round breaks down short", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const c = place("capacitor-polarized", 6, 0, { value: "100 µF", vmax: "16 V" })
    const r = place("resistor", 12, 0, { value: "1 kΩ" })
    const gnd = place("ground", 3, 6)
    // Anode (pin 1) to ground, cathode to +5 V.
    wire(bat, "+", r, "1")
    wire(r, "2", c, "2")
    wire(c, "1", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.5)
    expect.soft(snap.damage[c.id], "it broke down").toBeTruthy()
    expect.soft(snap.damage[c.id]?.reason, "by reverse voltage").toMatch(/^reverse voltage/)
    expect.soft(Math.abs(reading(snap, r.id).current) * 1e3, "as a short: the resistor now carries 5 V / 1 kΩ (mA)").toBeNear(5, 0.1)
  })

  it("the right way round charges", () => {
    const { doc, place, wire } = builder(GRID)
    const bat = place("dc-source", 0, 0, { value: "5 V" })
    const c = place("capacitor-polarized", 6, 0, { value: "100 µF", vmax: "16 V" })
    const r = place("resistor", 12, 0, { value: "1 kΩ" })
    const gnd = place("ground", 3, 6)
    wire(bat, "+", r, "1")
    wire(r, "2", c, "1")
    wire(c, "2", gnd, "GND")
    wire(bat, "-", gnd, "GND")
    const snap = start(doc).run(0.5)
    expect.soft(snap.damage[c.id], "intact").toBeFalsy()
    expect.soft(reading(snap, c.id).voltage, "charged to the supply (V)").toBeNear(5, 0.05)
  })
})
