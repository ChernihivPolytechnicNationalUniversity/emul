/**
 * Power-on inrush: a bulk electrolytic straight across a power rail. A real one charges through
 * its ESR and the supply's output resistance in a fraction of a millisecond and nothing trips;
 * a dead short across the same rail still takes it down.
 *
 * Rail output resistance: Fairchild LM78XX (© 2006), LM7805, "Output Resistance f = 1 kHz: 15 mΩ".
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import type { PlacedObject } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { buildNetlist } from "@/sim/netlist"
import { DT } from "@/sim/speeds"
import { reading, start } from "../lib/field-bench"

const W = 2 * Math.PI * 120

/** 5 V 3 A rail, 100 µF + 100 nF across it, an NE555 astable driving a buzzer through an emitter follower. */
function siren() {
  const b = builder(GRID)
  const bz = b.place("buzzer-cem-1203-42", 0, 0, { ref: "BZ1" })
  const u = b.place("ne555", 10, 0, { ref: "U1" })
  const s = b.place("supply", 20, 0, { voltage: "5 V", imax: "3 A", value: "+5V" })
  const g = b.place("ground", 30, 0)
  const c1 = b.place("capacitor-polarized", 40, 0, { ref: "C1", value: "100 µF" })
  const c2 = b.place("capacitor", 50, 0, { ref: "C2" })
  const r1 = b.place("resistor", 60, 0, { ref: "R1" })
  const r2 = b.place("resistor", 70, 0, { ref: "R2", value: "2 kΩ" })
  const c3 = b.place("capacitor", 80, 0, { ref: "C3" })
  const c4 = b.place("capacitor", 90, 0, { ref: "C4", value: "10 nF" })
  const q = b.place("npn", 100, 0, { ref: "Q1", value: "BC337", beta: "250", rc: "1 Ω", icmax: "800 mA", pmax: "625 mW" })
  const rv = b.place("potentiometer", 110, 0, { ref: "RV1" })
  const d = b.place("diode", 120, 0, { ref: "D1" })
  const V: [PlacedObject, string] = [s, "V"]
  const G: [PlacedObject, string] = [g, "GND"]
  const w = (a: [PlacedObject, string], c: [PlacedObject, string]) => b.wire(a[0], a[1], c[0], c[1])
  w([c1, "1"], V)
  w([c1, "2"], G)
  w([c2, "1"], V)
  w([c2, "2"], G)
  w([r1, "1"], V)
  w([u, "RESET"], V)
  w([u, "VCC"], V)
  w([q, "C"], V)
  w([r2, "1"], [u, "DIS"])
  w([r2, "2"], [u, "THRES"])
  w([u, "TRIG"], [u, "THRES"])
  w([c3, "1"], [u, "THRES"])
  w([c3, "2"], G)
  w([u, "GND"], G)
  w([c4, "2"], G)
  w([rv, "2"], G)
  w([rv, "W"], [q, "B"])
  w([rv, "1"], [u, "OUT"])
  w([bz, "2"], G)
  w([d, "1"], G)
  w([q, "E"], [bz, "1"])
  w([d, "2"], [q, "E"])
  return { ...b, s, c1, g }
}

describe("supply rail", () => {
  it("has the LM78xx's 15 mΩ output resistance", () => {
    const { doc, place } = builder(GRID)
    const s = place("supply", 0, 0, { voltage: "5 V", imax: "1 A" })
    const r = buildNetlist(doc).elements.filter((e) => e.object === s.id && e.kind === "R")
    expect(r).toHaveLength(1)
    expect((r[0] as { value: number }).value).toBeNearRel(0.015, 1e-9)
  })

  it("a 555 siren runs a second without tripping the rail, C1 charging through its ESR", () => {
    const b = siren()
    const e = new Engine(buildNetlist(b.doc))
    const parts = (k: string) => b.doc.parts[k] ?? {}
    const esr = (e.readings().find((r) => r.object === b.c1.id && r.kind === "R") ?? null)!
    expect(esr, "C1's ESR is a solved element").toBeTruthy()
    let peak = 0
    for (let k = 0; k < Math.round(1 / DT); k++) {
      e.step(DT, parts)
      expect(e.failures, `nothing fails (step ${k})`).toEqual([])
      const r = e.readings().find((x) => x.object === b.c1.id && x.kind === "R")!
      peak = Math.max(peak, Math.abs(r.current))
    }
    // 5 V across 2.65 Ω + 15 mΩ: at most 1.88 A, and the first 20 µs step of a 265 µs RC reads a little under it.
    expect(peak, "C1's inrush peak (A)").toBeLessThan(5 / (0.2 / (W * 100e-6) + 0.015) + 1e-3)
    expect(peak, "C1's inrush peak (A)").toBeGreaterThan(1.6)
    const rail = e.readings().find((r) => r.object === b.s.id && r.kind === "V")!
    expect(rail.limits, "the rail's meter still carries the rating").toBeTruthy()
  })

  it("a 100 µF electrolytic alone on a 1 A 3.3 V rail: no trip", () => {
    const { doc, place, wire } = builder(GRID)
    const s = place("supply", 0, 0, { voltage: "3.3 V", imax: "1 A" })
    const g = place("ground", 0, 10)
    const c = place("capacitor-polarized", 4, 4, { value: "100 µF", vmax: "6.3 V" })
    wire(s, "V", c, "1")
    wire(c, "2", g, "GND")
    const e = new Engine(buildNetlist(doc))
    for (let k = 0; k < Math.round(0.02 / DT); k++) {
      e.step(DT, () => ({}))
      expect(e.failures, `${k}`).toEqual([])
    }
  })

  it("a dead short across the rail still trips it at once", () => {
    const { doc, place, wire } = builder(GRID)
    const s = place("supply", 0, 0, { voltage: "5 V", imax: "3 A" })
    const g = place("ground", 0, 10)
    wire(s, "V", g, "GND")
    const e = new Engine(buildNetlist(doc))
    e.step(DT, () => ({}))
    expect(e.failures.map((f) => f.object)).toEqual([s.id])
    expect(e.failures[0].damage.reason).toMatch(/current .* exceeds the 3\.00 A rating/)
  })

  it("an overload of 2 × rated rides a few ms, then trips; 0.9 × never does", () => {
    const trips = (load: string) => {
      const { doc, place, wire } = builder(GRID)
      const s = place("supply", 0, 0, { voltage: "2 V", imax: "1 A" })
      const r = place("resistor", 4, 4, { value: load, power: "50" })
      const g = place("ground", 4, 8)
      wire(s, "V", r, "1")
      wire(r, "2", g, "GND")
      const e = new Engine(buildNetlist(doc))
      for (let k = 0; k < Math.round(0.2 / DT); k++) {
        e.step(DT, () => ({}))
        if (e.failures.length) return k * DT
      }
      return Infinity
    }
    // Stress follows (I/Imax)² = 4 through τ = 35 ms: crosses 1 at τ·ln(4/3) ≈ 10 ms.
    expect(trips("1 Ω") * 1e3).toBeNear(10, 2)
    expect(trips("2.2 Ω")).toBe(Infinity)
  })

  it("puts out nothing once it has tripped", () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 0, 0, { value: "+2V", voltage: "2 V", imax: "1 A" })
    const r = place("resistor", 4, 4, { value: "1 Ω", power: "5" })
    const gnd = place("ground", 4, 8)
    wire(rail, "V", r, "1")
    wire(r, "2", gnd, "GND")
    const snap = start(doc).run(0.1)
    expect.soft(snap.damage[rail.id], "the rail's supply tripped").toBeTruthy()
    expect.soft(Math.abs(reading(snap, r.id).current), "nothing flows any more (A)").toBeNear(0, 1e-6)
  })
})
