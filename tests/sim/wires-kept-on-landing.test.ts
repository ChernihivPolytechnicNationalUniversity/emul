import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { bodyRefusal } from "@/schematic/body-crossing"
import { flippedWithWires, PartDrag, SegmentDrag, TurnRun, type Landed } from "@/schematic/rubber-band"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { connectPins, inNormalForm, pinsOf, wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { normalFormViolations, referencePartition } from "../lib/wire-reference"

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

const mirrored = (doc: Schematic, axis: "horizontal" | "vertical") => flippedWithWires(doc, wiringFor(doc), new Set(["U"]), axis, newId)

const turned = (doc: Schematic) => new TurnRun(doc, wiringFor(doc), new Set(["U"])).turned(1, newId)

function expectCleanlyLanded(before: Schematic, landed: Landed) {
  expectSameNets(before, landed)
  expect(landed.doc, "something moved").not.toBe(before)
  expect(bodyRefusal(before, landed.doc), "no wire through a part").toBeNull()
}

describe("a turn or a mirror whose carried wires do not fit lays them anew instead of refusing or opening a contact", () => {
  it.each([
    ["an op-amp's wires would cross its own body", "horizontal", part("U", "opamp-mcp6002", 100, 100, 90), [part("R0", "resistor", 109, 96, 90), part("R1", "resistor", 94, 85, 90)], [["U:V+", "R0:2"], ["U:IN+", "R1:2"]]],
    ["a buzzer's wire would end on another pin", "vertical", part("U", "buzzer-tmb12a05", 100, 100, 270, true), [part("R0", "resistor", 111, 93), part("R1", "resistor", 117, 93, 90)], [["U:1", "R0:2"], ["U:1", "R1:1"]]],
    ["a module lands on the branch point of its own net", "vertical", part("U", "hc-sr04-slow", 100, 100, 270, true), [part("R0", "resistor", 114, 105), part("R1", "resistor", 123, 110), part("R2", "resistor", 123, 112)], [["U:GND", "R0:2"], ["U:GND", "R1:2"], ["U:TRIG", "R2:2"]]],
  ] as const)("mirrored: %s", (_what, axis, carried, others, links) => {
    const doc = wired([carried, ...others], links)
    expectCleanlyLanded(doc, mirrored(doc, axis))
  })

  it.each([
    ["a buzzer", part("U", "buzzer-cmi-9650c-030", 100, 100, 270, true), [part("R0", "resistor", 118, 98, 90), part("R1", "resistor", 120, 109)], [["U:2", "R0:1"], ["U:2", "R1:1"]]],
    ["an HC-SR04", part("U", "hc-sr04-slow", 100, 100, 270), [part("R0", "resistor", 117, 114), part("R1", "resistor", 113, 108), part("R2", "resistor", 124, 109)], [["U:VCC", "R0:1"], ["U:GND", "R1:1"], ["U:VCC", "R2:2"]]],
    ["an RCWL-1601", part("U", "rcwl-1601", 100, 100, 90, true), [part("R0", "resistor", 88, 108, 90), part("R1", "resistor", 86, 101, 90), part("R2", "resistor", 91, 111)], [["U:TRIG", "R0:1"], ["U:TRIG", "R1:1"], ["U:VCC", "R2:1"]]],
    ["an I²C LCD", part("U", "lcd-1602-i2c", 100, 100, 270, true), [part("R0", "resistor", 100, 94, 90), part("R1", "resistor", 102, 94, 90)], [["U:SDA", "R0:1"], ["U:SDA", "R1:1"]]],
  ] as const)("turned: %s", (_what, carried, others, links) => {
    const doc = wired([carried, ...others], links)
    expectCleanlyLanded(doc, turned(doc))
  })
})

describe("a pin dropped on a wire of its own net while its own wire is laid anew", () => {
  it("splits that wire, so the drawing and its nets agree", () => {
    const doc = wired(
      [part("U", "buzzer-at-1224-twt-5v-2", 100, 100, 180), part("R0", "resistor", 96, 87), part("R1", "resistor", 107, 94), part("R2", "resistor", 108, 95), part("R3", "resistor", 104, 85, 90)],
      [["U:2", "R0:1"], ["U:2", "R1:2"], ["U:2", "R2:2"], ["U:2", "R3:1"]],
    )
    const landed = dragged(doc, "R0", 1, 5)
    expect(landed.refused).toBeUndefined()
    expect(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects))).toEqual([])
  })
})

describe("a part dropped where its wires' old branch point is in the way", () => {
  it("draws the whole net anew and keeps it", () => {
    const doc = wired(
      [part("U", "pic16f627-04", 100, 100, 270, true), part("R0", "resistor", 111, 117), part("R1", "resistor", 109, 118, 90), part("R2", "resistor", 112, 124), part("R3", "resistor", 111, 95, 90)],
      [["U:RB6", "R0:2"], ["U:RB5", "R1:1"], ["U:RB6", "R2:1"], ["U:RA1", "R3:2"]],
    )
    expectCleanlyLanded(doc, dragged(doc, "U", -5, 5))
  })
})

describe("a wire's straight run dragged where its corners have no room", () => {
  it.each([
    ["the rest of the wire would cross the sensor", part("U", "hc-sr04-slow", 100, 100, 0, true), part("R0", "resistor", 114, 121, 90), ["U:GND", "R0:2"], [108, 125, 108, 108], -1],
    ["the rest of the wire would cross the resistor", part("U", "opamp-mcp6002", 100, 100), part("R0", "resistor", 95, 103, 90), ["U:IN+", "R0:1"], [96, 103, 97, 103], 6],
  ] as const)("%s: it goes round, in the hand as after the release", (_what, carried, other, link, [ax, ay, bx, by], cells) => {
    const doc = wired([carried, other], [link])
    const run = doc.wires.find((w) => w.a.x === ax * GRID && w.a.y === ay * GRID && w.b.x === bx * GRID && w.b.y === by * GRID)!
    const drag = new SegmentDrag(doc, wiringFor(doc), run.id)
    expect(drag.shown(cells * GRID, cells * GRID).blocked, "not red in the hand").toBe(false)
    expectCleanlyLanded(doc, drag.landed(cells * GRID, cells * GRID, newId))
  })
})
