import { describe, expect, it } from "vitest"
import { runtimeProblems, staticProblems } from "@/components/explorer/problems"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { reading, start } from "../lib/field-bench"
import { exampleBase64 } from "../lib/firmware"
import { started } from "../lib/run-bench"

type Supplied = [part: string, pin: string, vcc: string, gnd: string]

function padFedFrom(volts: number, ohms: number, [id, pin, vcc, gnd]: Supplied) {
  const { doc, place, wire } = builder(GRID)
  const part = place(id, 0, 0)
  const supply = place("dc-source", -60, 0, { value: "5 V", imax: "20 A" })
  const drive = place("dc-source", 60, 0, { value: `${volts} V`, imax: "20 A" })
  const series = place("resistor", 40, 0, { value: `${ohms} Ω`, power: "100" })
  const ground = place("ground", -60, 30)
  wire(supply, "+", part, vcc)
  wire(part, gnd, ground, "GND")
  wire(supply, "-", ground, "GND")
  wire(drive, "-", ground, "GND")
  wire(drive, "+", series, "1")
  wire(series, "2", part, pin)
  const { damage, pinVoltage } = start(doc).run(0.1)
  const [pad, rail] = [pin, vcc].map((of) => pinVoltage[pinKey(part.id, of)])
  return { burnt: damage[part.id]?.reason, volts: pad, overSupply: pad - rail }
}

describe("a pad's protection diodes", () => {
  const JUNCTION = 0.7

  it.each<[...Supplied, amps: number]>([
    ["atmega328p", "PB0", "VCC", "GND", 0.04], // DS40002061B p. 308: DC current per I/O pin
    ["atmega328p", "PC0", "AVCC", "GND", 0.04],
    ["pic16f628a", "RB0", "VDD", "VSS", 0.02], // DS40044G p. 135: input clamp current
    ["lcd-1602-i2c", "SDA", "VCC", "GND", 0.02], // SCPS068K p. 4: input clamp current below ground; no burning current is given above VCC
    ["lcd-1602", "E", "VDD", "VSS", 0.1], // JESD78 latch-up test: the HD44780U sheet gives no current
  ])("%s %s: hold it a junction past either rail up to the rated current and burn above it", (...row) => {
    const [part, pin, vcc, gnd, rated] = row
    const through = (amps: number, volts: number) => padFedFrom(volts, (Math.abs(volts) - (volts > 0 ? 5 : 0) - JUNCTION) / amps, [part, pin, vcc, gnd])
    const [above, below] = [through(0.75 * rated, 12), through(0.75 * rated, -7)]
    expect.soft(above.burnt, "above the supply").toBeUndefined()
    expect.soft(above.volts, "above the supply").toBeNear(5 + JUNCTION, 0.1)
    expect.soft(below.burnt, "below ground").toBeUndefined()
    expect.soft(below.volts, "below ground").toBeNear(-JUNCTION, 0.1)
    const [burntAbove, burntBelow] = [through(1.25 * rated, 12), through(1.25 * rated, -7)]
    expect.soft(burntAbove.burnt, "above the supply, past the rating").toMatch(/^current/)
    expect.soft(burntAbove.overSupply, "shorted to the supply").toBeNear(0, 0.01)
    expect.soft(burntBelow.burnt, "below ground, past the rating").toMatch(/^current/)
    expect.soft(burntBelow.volts, "shorted to ground").toBeNear(0, 0.01)
  })

  it.each<Supplied>([
    ["atmega328p", "PC6", "VCC", "GND"],
    ["pic16f628a", "RA4", "VDD", "VSS"],
    ["pic16f628a", "RA5", "VDD", "VSS"],
  ])("%s %s takes a programmer's 12 V: it has a diode to ground alone", (...pad) => {
    expect.soft(padFedFrom(12, 1000, pad).volts, "nothing to the supply").toBeGreaterThan(11)
    expect.soft(padFedFrom(-7, 1000, pad).volts, "held at ground").toBeNear(-JUNCTION, 0.1)
  })
})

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

describe("a Nano whose pin's protection diode carries the current", () => {
  type Bench = ReturnType<typeof builder>
  const fed = (volts: string, ohms: string) => (b: Bench, nano: PlacedObject) => {
    const [source, series] = [b.place("dc-source", 60, 0, { value: volts }), b.place("resistor", 60, 20, { value: ohms })]
    b.wire(source, "-", nano, "J1-4")
    b.wire(source, "+", series, "1")
    b.wire(series, "2", nano, "J1-5")
  }
  const returning = (ohms: string) => (b: Bench, nano: PlacedObject) => {
    const [source, series] = [b.place("dc-source", 60, 0, { value: "5 V" }), b.place("resistor", 60, 20, { value: ohms })]
    b.doc.parts[partKey(nano.id, "USB")] = { on: false }
    b.wire(source, "+", nano, "J2-4")
    b.wire(source, "-", b.place("ground", 60, 40), "GND")
    b.wire(series, "2", source, "-")
    b.wire(series, "1", nano, "J1-5")
  }

  it.each([
    { wired: "D2 at 12 V through 2.2 kΩ", wire: fed("12 V", "2.2 kΩ"), says: { title: "U1: 3.0 mA through D2's diode", fix: "Lower the signal on D2 with a divider or a level shifter." } },
    { wired: "GND open and D2 to ground through 1 Ω", wire: returning("1 Ω"), says: { title: expect.stringMatching(/^U1: 2\d mA through D2's diode$/), fix: "Wire GND to the ground of the circuit." } },
    { wired: "D2 at 12 V through 10 kΩ, 0.6 mA", wire: fed("12 V", "10 kΩ"), says: undefined },
  ])("$wired: warned past the 1 mA of Microchip 7810D p. 258", ({ wire, says }) => {
    const b = builder(GRID)
    const nano = b.place("arduino-nano", 0, 0, { ref: "U1", firmware: "avr-adc.elf", firmwareData: exampleBase64("avr-adc.elf") })
    wire(b, nano)
    const { mcus, damage } = started(b.doc).run(0.5)
    const { nets } = wiringOf(new WireGraph(), b.doc)
    const groundless = new Set(staticProblems(b.doc.objects, nets).flatMap((p) => (p.key === `${nano.id}:no-ground` ? [nano.id] : [])))
    const found = runtimeProblems(b.doc.objects, { live: true, converged: true, damage, mcu: (id) => mcus[id] }, groundless)
    const { title, fix } = found.find((p) => p.key === `${nano.id}:pad-diode`) ?? {}
    expect(title && { title, fix }).toEqual(says)
  })
})
