/**
 * A pad, a switch or a source changes at the default 20 µs step: what each capacitor carries over
 * from the step before (`restartStiffCapacitors`). The θ-method takes a capacitor's last current
 * into the next step. One that settled under a stiff drive must not bring it along: let go, its node
 * would be thrown past the supply. One that is still charging must, or every change anywhere on the
 * bench costs it half a step's charge. In parallel with another, behind a closed switch or behind
 * its own ESR it looks as quick as the first kind for as long as its neighbours are taken as
 * standing still, so each is drawn that way here.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { buildNetlist, type GpioState } from "@/sim/netlist"
import { DT } from "@/sim/speeds"

type End = [PlacedObject, string]

/** 5 V, ground and a square wave into a 1 kΩ of its own: nothing else on the bench is wired to it but ground. */
function bench(khz: number) {
  const { doc, place, wire } = builder(GRID)
  const rail = place("dc-source", 0, 0, { value: "5 V", rint: "1 mΩ", imax: "10 A" })
  const gnd = place("ground", 0, 20)
  wire(rail, "-", gnd, "GND")
  const square = place("pulse-source", 0, 200, { high: "5 V", low: "0 V", freq: `${khz} kHz`, duty: "50", rint: "1 Ω" })
  const load = place("resistor", 14, 200, { value: "1 kΩ" })
  wire(square, "+", load, "1")
  for (const [o, p] of [[load, "2"], [square, "-"]] as const) wire(o, p, gnd, "GND")
  let row = 0
  /** A capacitor from `from` to ground: whole, in two halves, or whole behind a closed switch or 50 mΩ. */
  const store = (from: End, how: (typeof DRAWN)[number], value: string, half: string) => {
    const y = 40 + 10 * row++
    let end = from
    if (how === "behind a closed switch") {
      const s = place("switch", 40, y)
      doc.parts[partKey(s.id, "SW")] = { on: true }
      wire(...end, s, "1")
      end = [s, "2"]
    } else if (how === "behind its ESR") {
      const r = place("resistor", 40, y, { value: "50 mΩ" })
      wire(...end, r, "1")
      end = [r, "2"]
    }
    for (const [k, c] of (how === "in two halves" ? [half, half] : [value]).entries()) {
      const cap = place("capacitor", 54 + 14 * k, y, { value: c, vmax: "50 V" })
      wire(...end, cap, "1")
      wire(cap, "2", gnd, "GND")
    }
  }
  const run = (steps: number, each: (t: number, volts: (of: End) => number) => void) => {
    const e = new Engine(buildNetlist(doc))
    const volts = ([o, p]: End) => e.v[e.net.pinNet.get(pinKey(o.id, p))!]
    for (let k = 1; k <= steps; k++) {
      e.step(DT, (key) => doc.parts[key] ?? {})
      each(k * DT, volts)
    }
  }
  return { doc, place, wire, rail, gnd, store, run }
}
const DRAWN = ["whole", "in two halves", "behind a closed switch", "behind its ESR"] as const

describe("a change on the bench at the default step", () => {
  it.each([1, 5, 25])("charges 1 µF through 10 kΩ on its exact curve beside a %d kHz square wave, however it is drawn", (khz) => {
    const { place, wire, rail, store, run } = bench(khz)
    const nodes = DRAWN.map((how, k): End => {
      const r = place("resistor", 14, 40 + 10 * k, { value: "10 kΩ" })
      wire(rail, "+", r, "1")
      store([r, "2"], how, "1 µF", "500 nF")
      return [r, "2"]
    })
    const worst = DRAWN.map(() => 0)
    run(1500, (t, volts) => nodes.forEach((node, k) => (worst[k] = Math.max(worst[k], Math.abs(volts(node) - 5 * -Math.expm1(-t / 10e-3))))))
    // The step's own error is half the first step's charge: 5 mV.
    DRAWN.forEach((how, k) => expect.soft(worst[k], `${how}: worst error over 30 ms (V)`).toBeLessThan(6e-3))
  })

  it("swings a tank of 10 mH and 10 µF as one, its capacitor whole or in two halves, beside a 25 kHz square wave", () => {
    const { place, wire, rail, store, run } = bench(25)
    const [whole, halves] = (["whole", "in two halves"] as const).map((how, k): End => {
      const r = place("resistor", 14, 40 + 10 * k, { value: "5 Ω", power: "10" })
      const l = place("inductor", 26, 40 + 10 * k, { value: "10 mH", imax: "10 A" })
      wire(rail, "+", r, "1")
      wire(r, "2", l, "1")
      store([l, "2"], how, "10 µF", "5 µF")
      return [l, "2"]
    })
    let peak = 0
    let apart = 0
    run(1000, (_, volts) => {
      peak = Math.max(peak, volts(whole))
      apart = Math.max(apart, Math.abs(volts(halves) - volts(whole)))
    })
    expect.soft(peak, "it rings: the first peak nears twice the 5 V step").toBeGreaterThan(8)
    expect.soft(apart, "the two apart by (V)").toBeLessThan(1e-3)
  })

  it.each([
    ["4.7 nF", ["4.7 nF"], 0],
    ["4.7 nF in two halves", ["2.35 nF", "2.35 nF"], 0],
    ["4.7 nF behind 1 Ω", ["4.7 nF"], 1],
    ["100 nF", ["100 nF"], 0],
  ] as const)("throws %s no further when the pad that charged it lets go", (_, values, ohms) => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 0, 0, { voltage: "5 V", imax: "3 A" })
    const gnd = place("ground", 0, 20)
    const u = place("atmega328p", 20, 0)
    for (const p of ["VCC", "AVCC"]) wire(rail, "V", u, p)
    for (const [o, p] of [[rail, "GND"], [u, "GND"]] as const) wire(o, p, gnd, "GND")
    let end: End = [u, "PB1"]
    if (ohms) {
      const r = place("resistor", 60, 0, { value: `${ohms} Ω` })
      wire(...end, r, "1")
      end = [r, "2"]
    }
    for (const [k, value] of values.entries()) {
      const c = place("capacitor", 74 + 14 * k, 0, { value })
      wire(...end, c, "1")
      wire(c, "2", gnd, "GND")
    }
    const e = new Engine(buildNetlist(doc))
    e.leafPath = false
    let state: GpioState = "low"
    const step = () => {
      e.step(DT, () => ({}), (_, object, node) => (object === u.id && node === "PB1" ? state : null))
      return e.v[e.net.pinNet.get(pinKey(u.id, "PB1"))!]
    }
    // Driven for one step, two and so on: let go as it still charges, and once it has settled.
    for (let held = 1; held <= 12; held++) {
      for (const [drive, level] of [["high", 5], ["low", 0]] as const) {
        // Past the rail it goes to, driven (the step itself overshoots 100 nF by half a volt) and let go.
        const past = (steps: number) => Math.max(0, ...Array.from({ length: steps }, step).map((v) => (level ? v - level : level - v)))
        state = drive
        const driven = past(held)
        state = null
        expect.soft(past(5) - driven, `${drive} for ${held} steps, then let go: further past the rail by (V)`).toBeLessThan(0.05)
      }
    }
  })
})
