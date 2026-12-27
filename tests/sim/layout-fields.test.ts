import { expect, it } from "vitest"
import { placementFields, printFields, upright } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { deadFields, drawOn, itemsOf, type Draw, type Item } from "../lib/layout-fields"

const boards = { ...layouts, ...moduleLayouts }
const items = itemsOf(boards)
const draw = drawOn(boards, 60)

const fieldsOf = ({ list, kind, stored }: Item) => {
  if (list === "soon") return ["name", "label", "width", "height", "angle"]
  if (list === "print") return "legend" in stored ? [] : [...printFields(kind), "angle"]
  return [...placementFields(kind) ?? [], ...upright.has(kind) ? [] : ["angle"]]
}

const wiring = "names the part of the circuit it reads or drives"
const behaviour = {
  "ChipResistor.bind": wiring, "DcConnector.bind": wiring, "EthernetConnector.bind": wiring, "DisplayPanel.bind": wiring, "PushEncoder.bind": wiring, "PushEncoder.push": wiring,
  "Trimmer.bind": wiring, "ZeroOhmLink.bind": wiring, "ZeroOhmSelector.bind": wiring, "Jumper.posts": wiring,
  "BoardText.block": "joins lines that fade together",
  "PinHeader.numbers": "the View menu prints them outside the board",
  "PushEncoder.detents": "sets how far one step turns the shaft",
}

it("every field a layout may store changes what the board draws", () => {
  expect(deadFields(items, draw, fieldsOf, behaviour)).toEqual({ dead: [], stale: [] })
})

it("reports a stored field the drawing ignores, and a reason that is no longer needed", () => {
  const resistors = items.filter(item => item.kind === "ChipResistor").slice(0, 3)
  const deaf: Draw = (item, stored) => draw(item, { ...stored, width: item.stored.width })
  const own = () => ["width", "height"]
  expect(deadFields(resistors, draw, own, {}).dead).toEqual([])
  expect(deadFields(resistors, deaf, own, {}).dead).toEqual(["ChipResistor.width changes nothing on any board"])
  expect(deadFields(resistors, deaf, own, { "ChipResistor.width": "why" })).toEqual({ dead: [], stale: [] })
  expect(deadFields(resistors, draw, own, { "ChipResistor.width": "why" }).stale).toEqual(["ChipResistor.width"])
})
