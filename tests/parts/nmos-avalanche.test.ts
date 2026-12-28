/** What an inductive load does to a MOSFET (EAS and V(BR)DSS: Infineon IRLZ44NPbF rev. 2.1, p. 1). */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { type Probe } from "@/sim/loop"
import { reading, start } from "../lib/field-bench"

describe("N-channel MOSFET avalanche", () => {
  const switchOffRelay = (withDiode: boolean) => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 12, -6, { value: "+12V", voltage: "12 V", imax: "2 A" })
    const coil = place("inductor", 12, 0, { value: "50 mH", imax: "1 A" }, 90)
    const rcoil = place("resistor", 12, 6, { value: "60 Ω", power: "5" }, 90)
    const q = place("nmos", 12, 12, { value: "IRLZ44N", vth: "2 V", rdson: "22 mΩ", idmax: "47 A", vdsmax: "55 V", pmax: "110 W" })
    const drive = place("logic-state", 4, 14, { vdd: "5 V" })
    const gnd = place("ground", 15, 20)
    wire(rail, "V", coil, "1")
    wire(coil, "2", rcoil, "1")
    wire(rcoil, "2", q, "D")
    wire(q, "S", gnd, "GND")
    wire(drive, "OUT", q, "G")
    if (withDiode) {
      const d = place("diode", 20, 3, { value: "1N4148", vf: "0.7", imax: "300 mA", vrev: "100 V" }, 270)
      wire(d, "1", q, "D")
      wire(d, "2", rail, "V")
    }
    doc.parts[partKey(drive.id, "S")] = { on: true }
    const drain: Probe = { id: "drain", a: pinKey(q.id, "D"), b: null }
    const t = start(doc, [drain])
    let snap = t.run(0.02)
    expect.soft(Math.abs(reading(snap, coil.id).current) * 1e3, "coil current on (mA)").toBeNear(200, 2)
    t.parts({ [partKey(drive.id, "S")]: { on: false } })
    snap = t.run(0.005)
    expect.soft(snap.damage[q.id], "the IRLZ44N lives: ½·50 mH·(0.2 A)² is 1 mJ against its 210 mJ EAS").toBeFalsy()
    return { drain: snap.probes.drain.max, coil: Math.abs(reading(snap, coil.id).current) * 1e3 }
  }

  it("a flyback diode holds the drain at the rail plus its drop", () => {
    expect(switchOffRelay(true).drain).toBeLessThan(13.5)
  })

  it("without one the drain avalanches 20 % past its 55 V rating and survives the coil's 1 mJ", () => {
    const { drain, coil } = switchOffRelay(false)
    expect.soft(drain, "V").toBeNear(66, 4)
    expect.soft(coil, "the body diode took the coil's current (mA)").toBeNear(0, 0.5)
  })

  /** An IRLZ44N lets go of `henries` charged to `amps` from 12 V. */
  const letGo = (henries: number, amps: number) => {
    const { doc, place, wire } = builder(GRID)
    const supply = place("dc-source", 0, 0, { value: "12 V", rint: "1 mΩ", imax: "100 A" })
    const coil = place("inductor", 12, 0, { value: `${henries} H`, imax: "50 A" }, 90)
    const ohms = place("resistor", 12, 6, { value: `${12 / amps - .023} Ω`, power: "1000" }, 90)
    const q = place("nmos", 12, 12)
    const drive = place("logic-state", 4, 14, { vdd: "10 V" })
    const gnd = place("ground", 15, 20)
    wire(supply, "+", coil, "1")
    wire(supply, "-", gnd, "GND")
    wire(coil, "2", ohms, "1")
    wire(ohms, "2", q, "D")
    wire(q, "S", gnd, "GND")
    wire(drive, "OUT", q, "G")
    doc.parts[partKey(drive.id, "S")] = { on: true }
    const t = start(doc)
    expect.soft(Math.abs(reading(t.run(8 * henries * amps / 12), coil.id).current), "coil current, A").toBeNearRel(amps, .01)
    t.parts({ [partKey(drive.id, "S")]: { on: false } })
    return t.run(0.01).damage[q.id]
  }

  // The breakdown at 66 V takes ½ L I² and what the 12 V supply adds meanwhile: 66 / 54 of it.
  it("survives 39 mJ let go at 9.8 A, and 180 mJ at the sheet's 25 A", () => {
    expect.soft(letGo(0.8e-3, 9.8), "0.8 mH at 9.8 A").toBeUndefined()
    expect.soft(letGo(0.47e-3, 25), "0.47 mH at 25 A").toBeUndefined()
  })

  it("dies shorted of 270 mJ and of 0.5 J, past its 210 mJ", () => {
    expect.soft(letGo(0.7e-3, 25)?.fail, "0.7 mH at 25 A").toBe("short")
    expect.soft(letGo(8.3e-3, 10)?.fail, "8.3 mH at 10 A").toBe("short")
  })
})
