import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { flippedWithWires, PartDrag, type Landed } from "@/schematic/rubber-band"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { connectPins, inNormalForm, pinsOf, wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { referencePartition } from "../lib/wire-reference"

const part = (id: string, def: string, x: number, y: number, rotation = 0, mirror = false) =>
  ({ id, def, x: x * GRID, y: y * GRID, props: { ref: id }, ...(rotation && { rotation }), ...(mirror && { mirror }) }) as PlacedObject

let ids = 0
const newId = () => `w${++ids}`

function wired(objects: PlacedObject[], links: readonly (readonly [string, string])[]): Schematic {
  const end = (key: string) => ({ object: key.split(":")[0], pin: key.split(":")[1] })
  return links.reduce((doc, [a, b]) => connectPins(doc, end(a), end(b), [], undefined, newId), inNormalForm({ objects, wires: [], parts: {} } as Schematic))
}

const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)

const nets = (doc: Schematic) =>
  referencePartition(doc.wires, pinsOf(doc.objects)).filter((group) => group.length > 1).map((group) => [...group].sort().join(" ")).sort()

const dragged = (doc: Schematic, id: string, dx: number, dy: number): Landed =>
  new PartDrag(doc, wiringFor(doc), { objects: new Set([id]) }).landed(dx * GRID, dy * GRID, newId)

function expectSameNets(before: Schematic, landed: Landed) {
  expect(landed.refused, "the gesture is carried out").toBeUndefined()
  expect(landed.unlaid, "no wire is reported as left behind").toEqual([])
  expect(nets(landed.doc), "every pin keeps its net").toEqual(nets(before))
}

describe("a wire that breaks at a corner away from any pin", () => {
  it("is laid again when a servo is dragged", () => {
    const doc = wired(
      [part("U", "servo-sg90", 100, 100, 180, true), part("R0", "resistor", 87, 106), part("R1", "resistor", 92, 96, 90), part("R2", "resistor", 87, 97, 90), part("R3", "resistor", 89, 100, 90)],
      [["U:VCC", "R0:2"], ["U:GND", "R1:1"], ["U:SIG", "R2:2"], ["U:SIG", "R3:1"]],
    )
    expectSameNets(doc, dragged(doc, "U", 2, 5))
  })

  it("is laid again when a microcontroller is mirrored", () => {
    const doc = wired(
      [part("U", "stm32f401cc", 100, 100, 270), part("R0", "resistor", 109, 126), part("R1", "resistor", 101, 89, 90), part("R2", "resistor", 125, 93, 90)],
      [["U:PA0", "R0:1"], ["U:PB0", "R1:2"], ["U:PB14", "R2:1"]],
    )
    expectSameNets(doc, flippedWithWires(doc, wiringFor(doc), new Set(["U"]), "horizontal", newId))
  })
})

describe("a two-pin part dragged onto its own wire", () => {
  it.each([
    ["resistor", 0],
    ["led", 180],
    ["led", 0],
  ] as const)("%s turned %i keeps its pin on the wire", (def, rotation) => {
    const at = part("R0", def, 97, 119, rotation)
    const left = [...pinsOf([at])].sort((p, q) => p.at.x - q.at.x)[0].key
    const doc = wired([part("U", "eeprom-24c", 100, 100, 270), at], [["U:SDA", left]])
    expect(nets(doc)).toEqual([[left, "U:SDA"].sort().join(" ")])
    expectSameNets(doc, dragged(doc, "R0", 0, -1))
  })
})
