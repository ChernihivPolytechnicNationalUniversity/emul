import { describe, expect, it } from "vitest"
import { flippedWithWires, PartDrag, SegmentDrag, TurnRun } from "@/schematic/rubber-band"
import { connectPins } from "@/schematic/wire-edits"
import { checked } from "@/schematic/checker"
import { GRID } from "@/schematic/geometry"
import { docOf, newId, part, partition, wiringFor } from "../lib/wire-bench"

type Link = [string, string, string]
type Placed = [string, string, number, number, number?, boolean?]
const drawing = (parts: Placed[], links: Link[], who = "U") => {
  let doc = docOf(parts.map(([id, def, x, y, r, m]) => part(id, def, x, y, r, m)))
  for (const [pin, to, at] of links) doc = connectPins(doc, { object: who, pin }, { object: to, pin: at }, [], undefined, newId)
  return doc
}
const turned = (doc: ReturnType<typeof drawing>, id: string, presses: number) => {
  const run = new TurnRun(doc, wiringFor(doc), new Set([id]))
  let landed = run.turned(1, newId)
  for (let i = 1; i < presses; i++) landed = run.turned(1, newId)
  return landed
}

describe("turning a part keeps its connections and makes no new ones", () => {
  it("control: a capacitor with a wire off to the side turns by 90° with the same nets", () => {
    const doc = drawing([["A", "capacitor", 50, 50], ["B", "resistor", 60, 50]], [["2", "B", "1"]], "A")
    expect(partition(turned(doc, "A", 2).doc)).toEqual(partition(doc))
  })
  it("a capacitor wired at pin 2 is not shorted by R, R", () => {
    const doc = drawing([["A", "capacitor", 50, 50], ["B", "resistor", 40, 40]], [["2", "B", "1"]], "A")
    expect(partition(turned(doc, "A", 2).doc)).toEqual([["A:2", "B:1"]])
  })
  it("an LED wired at its cathode is not shorted by R, R", () => {
    const doc = drawing([["A", "led", 50, 50], ["B", "resistor", 40, 40]], [["2", "B", "1"]], "A")
    expect(partition(turned(doc, "A", 2).doc)).toEqual([["A:2", "B:1"]])
  })
  it("a transistor wired at its collector is not shorted to the base by X", () => {
    const doc = drawing([["U", "npn", 50, 50], ["B", "resistor", 54, 52]], [["C", "B", "1"]])
    expect(partition(flippedWithWires(doc, wiringFor(doc), new Set(["U"]), "horizontal", newId).doc)).toEqual([["B:1", "U:C"]])
  })
  it("a capacitor with one wire and free space all round does not lose it on R, R", () => {
    const doc = drawing([["A", "capacitor", 50, 50], ["B", "resistor", 52, 40]], [["2", "B", "1"]], "A")
    expect(partition(turned(doc, "A", 2).doc)).toEqual([["A:2", "B:1"]])
  })
  it("an NE555 with RESET and GND wired does not lose RESET on R", () => {
    const doc = drawing([["U", "ne555", 100, 100], ["R0", "resistor", 112, 120, 90], ["R1", "resistor", 105, 93], ["R2", "resistor", 97, 115], ["R3", "resistor", 118, 98]], [["GND", "R0", "2"], ["RESET", "R1", "1"], ["GND", "R2", "2"], ["OUT", "R3", "2"]])
    expect(partition(turned(doc, "U", 1).doc)).toEqual(partition(doc))
  })
})

describe("a drop moved to the nearest clean place joins nothing the user did not aim at", () => {
  it("a wire segment asked 6 cells right lands 2 cells right and joins DO to OUTG", () => {
    const doc = drawing([["U", "ws2814", 100, 100, 270], ["R0", "resistor", 104, 90], ["R1", "resistor", 95, 120], ["R2", "resistor", 110, 96, 90], ["R3", "resistor", 109, 88, 90]], [["OUTG", "R0", "2"], ["DIN", "R1", "2"], ["OUTW", "R2", "2"], ["DO", "R3", "2"]])
    const segment = doc.wires.find((w) => w.a.x === 108 * GRID && w.b.x === 108 * GRID && Math.min(w.a.y, w.b.y) === 91 * GRID)!
    const landed = new SegmentDrag(doc, wiringFor(doc), segment.id).landed(6 * GRID, 6 * GRID, newId)
    expect.soft(landed.at, "moved by the app").not.toEqual({ x: 6 * GRID, y: 0 })
    expect.soft(partition(landed.doc), "same nets").toEqual(partition(doc))
  })
  it("a part asked (-5, -3) lands at (-6, -3) and joins DIN to GND", () => {
    const doc = drawing([["U", "sk6812rgbw", 100, 100, 180], ["R0", "resistor", 110, 89], ["R1", "resistor", 102, 89, 90], ["R2", "resistor", 101, 93, 90]], [["GND", "R0", "2"], ["GND", "R1", "1"], ["GND", "R2", "2"]])
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["U"]) }).landed(-5 * GRID, -3 * GRID, newId)
    expect.soft(landed.at, "moved by the app").not.toEqual({ x: -5 * GRID, y: -3 * GRID })
    expect.soft(partition(landed.doc), "same nets").toEqual(partition(doc))
  })
})

describe("a part dragged onto its own wire", () => {
  it("a resistor dropped along a wire of its own net is spliced in, never left across the wire", () => {
    const doc = drawing([["U", "buzzer-tmb12a05", 100, 100], ["R0", "resistor", 105, 112], ["R1", "resistor", 110, 115], ["R2", "resistor", 95, 117]], [["2", "R0", "2"], ["2", "R1", "2"], ["2", "R2", "1"]])
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R0"]) }).landed(-6 * GRID, 4 * GRID, newId)
    expect(checked(landed.doc).filter((f) => f.kind === "wire-through-body")).toEqual([])
  })
  it("an LED wired at pin 2, dragged 2 cells up, stays wired at pin 2", () => {
    const doc = drawing([["A", "led", 50, 50], ["B", "resistor", 40, 40]], [["2", "B", "1"]], "A")
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["A"]) }).landed(0, -2 * GRID, newId)
    expect(partition(landed.doc)).toEqual([["A:2", "B:1"]])
  })
})
