import { describe, expect, it } from "vitest"
import { allDefs } from "@/schematic/registry"
import type { ComponentDef, Element, PinDef } from "@/schematic/types"
import { createDigitalPart } from "@/sim/digital"
import { pinFaults } from "../lib/live-pins"
import { deafPads, deafPins, stuckPins } from "../lib/pin-crossing"

const pin = (id: string, more: Partial<PinDef> = {}): PinDef => ({ id, label: id, x: 0, y: 0, side: "left", labelAt: "left", kind: "digital", ...more })
const part = (pins: PinDef[], model: Element[], more: Partial<ComponentDef> = {}) => ({ id: "sample", name: "Sample", category: "ics", width: 1, height: 1, body: [], parts: [], pins, model, ...more }) as unknown as ComponentDef
const faults = (...sample: Parameters<typeof part>) => pinFaults(part(...sample), () => null)
const ohms = (a: string, b: string): Element => ({ kind: "R", a, b, value: 1e3 })

describe("part pins", () => {
  it("a pin is found dead when nothing, a loose end or a driver nobody sets is behind it", () => {
    const supply = [pin("VCC", { kind: "power" }), pin("GND", { kind: "gnd" })]
    expect.soft(faults([...supply, pin("OUT")], [ohms("VCC", "GND")]), "nothing").toEqual(["sample OUT does nothing"])
    expect.soft(faults([...supply, pin("OUT")], [ohms("VCC", "GND"), ohms("OUT", "$a"), ohms("$a", "$b")]), "a loose end").toEqual(["sample OUT does nothing"])
    expect.soft(faults([...supply, pin("OUT")], [ohms("VCC", "GND"), { kind: "GPIO", node: "OUT", vddNode: "VCC" }]), "a driver nobody sets").toEqual(["sample OUT does nothing"])
    expect.soft(faults([pin("1"), pin("2")], [{ kind: "SHORT", nodes: ["1", "2"] }]), "two dead pins joined").toEqual(["sample 1 does nothing", "sample 2 does nothing"])
    expect.soft(faults([...supply, pin("OUT")], [ohms("VCC", "GND")], { clock: { out: "OUT", supply: "VCC", ground: "GND" } }), "an output only named").toEqual(["sample OUT does nothing"])
  })

  it("a pin is found working through a resistor or a joint", () => {
    expect.soft(faults([pin("1"), pin("2")], [ohms("1", "$a"), ohms("$a", "2")]), "a resistor").toEqual([])
    expect.soft(faults([pin("1"), pin("2"), pin("3")], [ohms("1", "2"), { kind: "SHORT", nodes: ["2", "3"] }]), "a joint").toEqual([])
  })

  it("a pin with a role or logic and no circuit behind it is found only digital", () => {
    const silent = "is only digital: nothing in the circuit stands behind it"
    expect.soft(faults([pin("1"), pin("2")], [], { clock: { across: ["1", "2"], startup: () => 0 } }), "a role").toEqual([`sample 1 ${silent}`, `sample 2 ${silent}`])
    const nand = allDefs().find((d) => d.id === "74ls00")!
    expect.soft(pinFaults({ ...nand, model: nand.model!.filter((el) => el.kind !== "GPIO") }, createDigitalPart).length, "a gate without its drivers").toBeGreaterThan(0)
  })

  it("NC and soon are refused on a pin that works", () => {
    const wired = (kind: Partial<PinDef>) => faults([pin("1", kind), pin("2")], [ohms("1", "2")])
    expect.soft(wired({ kind: "nc" })).toEqual(["sample 1 is NC and wired inside"])
    expect.soft(wired({ soon: true })).toEqual(["sample 1 is soon and works"])
    expect.soft(faults([pin("1", { kind: "nc" }), pin("2", { soon: true })], []), "both dead").toEqual([])
  })

  it("a pin named after a pad reaches that pad and not a neighbour or a rail", () => {
    const chip = { chip: "stm32f411ce" }
    const pad: Element = { kind: "GPIO", node: "$PA5" }
    const rails = [pin("VCC", { kind: "power" }), pin("GND", { kind: "gnd" })]
    const load = ohms("VCC", "GND")
    expect.soft(faults([pin("1", { mcu: "PA5" }), ...rails], [pad, load, ohms("1", "$PA5")], chip), "its own").toEqual([])
    expect.soft(faults([pin("1", { mcu: "PA6" }), ...rails], [pad, load, ohms("1", "$PA5")], chip), "a neighbour").toEqual(["sample 1 does not reach PA6"])
    expect.soft(faults([pin("1", { mcu: "PA5" }), ...rails], [pad, load, ohms("1", "VCC"), ohms("VCC", "$PA5")], chip), "through the rail").toEqual(["sample 1 does not reach PA5"])
  })

  it("a pin that its driver cannot move, or whose logic and circuit disagree, is found", () => {
    const nand = allDefs().find((d) => d.id === "74ls00")!
    const output = createDigitalPart("74ls00", "part", nand.defaults ?? {})!.outputs![0]
    expect.soft(stuckPins(nand, [output]).map((fault) => fault.split(":")[0]), "shorted to ground").toEqual([`74ls00 ${output}`, `74ls00 ${output}`])
    const inverted: typeof createDigitalPart = (...args) => {
      const made = createDigitalPart(...args)
      if (!made) return made
      const drive = made.drive.bind(made)
      return Object.assign(made, { drive: (id: string) => (id === output ? !drive(id) : drive(id)) })
    }
    expect.soft(deafPins(nand, createDigitalPart), "as it is").toEqual([])
    expect.soft(deafPins(nand, inverted).map((fault) => fault.split(":")[0]), "logic that says the other level").toEqual([`74ls00 ${output}`])
  })

  it("a contact its core cannot hear or move, or that belongs to another pad, is found", () => {
    const chip = allDefs().find((d) => d.id === "atmega328p")!
    const named = (faults: string[]) => faults.map((fault) => fault.split(":")[0])
    expect.soft(deafPads(chip), "as it is").toEqual([])
    expect.soft(named(deafPads(chip, ["PB0"])), "shorted to ground").toEqual(["atmega328p PB0 (PB0)", "atmega328p PB0 (PB0)"])
    const swapped = { ...chip, pins: chip.pins.map((p) => ({ ...p, mcu: p.mcu === "PD2" ? "PD3" : p.mcu === "PD3" ? "PD2" : p.mcu })) }
    expect.soft(named(deafPads(swapped)), "two pads swapped").toEqual(["atmega328p PD2 (PD3)", "atmega328p PD3 (PD2)"])
  })

  it("every driver in the catalogue moves its pin, and every signal from outside gets in", () => {
    expect(allDefs().flatMap((def) => stuckPins(def))).toEqual([])
  }, 60_000)

  it("every pin's logic and circuit agree, both ways", () => {
    expect(allDefs().flatMap((def) => deafPins(def, createDigitalPart))).toEqual([])
  }, 60_000)

  it("every contact of every chip and board is heard and driven by its core", () => {
    const withCores = allDefs().filter((def) => def.chip)
    expect(withCores.length).toBeGreaterThan(50)
    expect(withCores.flatMap((def) => deafPads(def))).toEqual([])
 }, 120_000)

  it("no pin in the catalogue waits to be simulated", () => {
    expect(allDefs().flatMap((def) => def.pins.filter((p) => p.soon).map((p) => `${def.id} ${p.id}`))).toEqual([])
  })

  it("every pin in the catalogue works, or is NC", () => {
    const defs = allDefs()
    expect(defs.flatMap((d) => d.pins).length).toBeGreaterThan(3000)
    expect(defs.flatMap((def) => pinFaults(def, createDigitalPart))).toEqual([])
  })
})
