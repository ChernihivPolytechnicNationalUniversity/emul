import { describe, expect, it } from "vitest"
import { allDefs } from "@/schematic/registry"
import type { ComponentDef, Element, PinDef } from "@/schematic/types"
import { createDigitalPart } from "@/sim/digital"
import { pinFaults } from "../lib/live-pins"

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

  it("a pin is found working through a resistor, a joint or a role the part declares", () => {
    expect.soft(faults([pin("1"), pin("2")], [ohms("1", "$a"), ohms("$a", "2")]), "a resistor").toEqual([])
    expect.soft(faults([pin("1"), pin("2"), pin("3")], [ohms("1", "2"), { kind: "SHORT", nodes: ["2", "3"] }]), "a joint").toEqual([])
    expect.soft(faults([pin("1"), pin("2")], [], { clock: { across: ["1", "2"], startup: () => 0 } }), "a role").toEqual([])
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

  it("every pin in the catalogue works, or says it is NC or soon", () => {
    const defs = allDefs()
    expect(defs.flatMap((d) => d.pins).length).toBeGreaterThan(3000)
    expect(defs.flatMap((def) => pinFaults(def, createDigitalPart))).toEqual([])
  })
})
