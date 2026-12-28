/** The levels the bare power ICs switch at (Top Power TP4056 p. 2, 5, 7; PJSEMI DW03 p. 3, 5; Aerosemi MT3608 p. 1, 3). */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { type PlacedObject } from "@/schematic/types"
import { start } from "../lib/field-bench"

type End = readonly [part: PlacedObject, pin: string]

function bench() {
  const b = builder(GRID)
  const gnd: End = [b.place("ground", 0, 60), "GND"]
  let n = 0
  const join = (a: End, z: End) => b.wire(a[0], a[1], z[0], z[1])
  const source = (volts: number, to: End, rint = "1 mΩ", from = gnd) => {
    const s = b.place("dc-source", -10 * ++n, 0, { value: `${volts} V`, rint, imax: "100 A" })
    join([s, "+"], to)
    join([s, "-"], from)
    return s
  }
  const load = (ohms: number, a: End, z: End) => {
    const r = b.place("resistor", 40, 6 * ++n, { value: `${ohms} Ω`, power: "1000" })
    join([r, "1"], a)
    join([r, "2"], z)
    return r
  }
  const run = (id: string, seconds: number) => {
    const snap = start(b.doc).run(seconds)
    return { chip: snap.readings.find((r) => r.object === id && ["CHG", "PROT", "BOOST"].includes(r.kind))!, damage: snap.damage[id], amps: (r: PlacedObject) => Math.abs(snap.readings.find((x) => x.object === r.id)!.current) }
  }
  return { ...b, gnd, join, source, load, run }
}

describe("TP4056 thresholds", () => {
  const charger = ({ vcc = 5, cell = 3.7, temp }: { vcc?: number; cell?: number; temp?: number }) => {
    const b = bench(), u = b.place("tp4056", 10, 10)
    b.source(vcc, [u, "VCC"])
    b.join([u, "VCC"], [u, "CE"])
    b.join([u, "GND"], b.gnd)
    b.load(1200, [u, "PROG"], b.gnd)
    b.source(cell, [u, "BAT"], "50 mΩ")
    if (temp === undefined) b.join([u, "TEMP"], b.gnd)
    else b.source(temp * vcc, [u, "TEMP"])
    return b.run(u.id, .05)
  }
  it("charges at 1 A through 1.2 kΩ, and at a tenth of it below 2.9 V", () => {
    expect.soft(charger({}).chip.current, "3.7 V, A").toBeNear(1, .03)
    expect.soft(charger({ cell: 2.75 }).chip.current, "2.75 V, A").toBeNear(.1, .01)
  })
  it("starts at 3.8 V on VCC", () => {
    expect.soft(charger({ vcc: 3.7, cell: 3.3 }).chip.current, "3.7 V").toBeLessThan(1e-3)
    expect.soft(charger({ vcc: 3.95, cell: 3.3 }).chip.current, "3.95 V").toBeGreaterThan(.1)
  })
  it("charges with TEMP between 45 and 80 % of VCC only", () => {
    expect([.44, .46, .79, .81].map((temp) => charger({ temp }).chip.current > .5)).toEqual([false, true, true, false])
  })
  it("takes 8 V on VCC and dies past it", () => {
    expect.soft(charger({ vcc: 7.9 }).damage).toBeUndefined()
    expect.soft(charger({ vcc: 8.8 }).damage).toBeDefined()
  })
})

describe("DW03 thresholds", () => {
  /** A cell of `cell` volts behind the chip, `amps` drawn from the pack or pushed into it. */
  const pack = (cell: number, amps: number) => {
    const b = bench(), u = b.place("dw03", 10, 10)
    b.source(cell, [u, "VDD"], "1 mΩ", [u, "GND"])
    b.join([u, "GND"], b.gnd)
    if (amps >= 0) b.load(cell / amps - .045, [u, "VDD"], [u, "VM"])
    else b.source(cell + 1, [u, "VDD"], `${1 / -amps} Ω`, [u, "VM"])
    const { chip, damage } = b.run(u.id, .5)
    return { state: String(chip?.extra?.State), damage }
  }
  it("cuts the charge over 4.3 V", () => {
    expect.soft(pack(4.24, -.5).state).toBe("normal")
    expect.soft(pack(4.36, -.5).state).toMatch(/overcharge/)
  })
  it("cuts the discharge under 2.4 V", () => {
    expect.soft(pack(2.51, .2).state).toBe("normal")
    expect.soft(pack(2.29, .2).state).toMatch(/over-discharge/)
  })
  it("carries 2.7 A and trips at 4.4 A", () => {
    expect.soft(pack(3.6, 2.7).state).toBe("normal")
    expect.soft(pack(3.6, 4.4).state).toMatch(/overcurrent|short/)
  })
  it("takes 6 V on VDD and dies past it", () => {
    expect.soft(pack(5.9, .1).damage).toBeUndefined()
    expect.soft(pack(6.6, .1).damage).toBeDefined()
  })
})

describe("MT3608 thresholds", () => {
  const boost = ({ vin = 5, en = 5, upper = 75e3 }: { vin?: number; en?: number; upper?: number }) => {
    const b = bench(), u = b.place("mt3608", 10, 10)
    const coil = b.place("inductor", 20, 0, { value: "22 µH", imax: "10 A" }), diode = b.place("diode", 30, 0, { value: "SS34", vf: "0.3", imax: "3 A", vrev: "100 V" })
    b.source(vin, [u, "IN"])
    b.join([u, "IN"], [coil, "1"])
    b.join([coil, "2"], [u, "SW"])
    b.join([u, "SW"], [diode, "1"])
    b.source(en, [u, "EN"])
    b.join([u, "GND"], b.gnd)
    b.load(upper, [diode, "2"], [u, "FB"])
    b.load(10e3, [u, "FB"], b.gnd)
    b.load(1000, [diode, "2"], b.gnd)
    const { chip, damage } = b.run(u.id, .05)
    return { regulates: chip?.extra?.mode === "regulating", damage }
  }
  it("runs from 2 V", () => {
    expect([1.95, 2.4].map((vin) => boost({ vin }).regulates)).toEqual([false, true])
  })
  it("runs with EN over 1.5 V and not under 0.4 V", () => {
    expect([.3, 1.6].map((en) => boost({ en }).regulates)).toEqual([false, true])
  })
  it("makes 27 V and breaks when it is set past 28 V", () => {
    expect.soft(boost({ vin: 12, upper: 440e3 }).damage).toBeUndefined()
    expect.soft(boost({ vin: 12, upper: 540e3 }).damage).toBeDefined()
  })
})
