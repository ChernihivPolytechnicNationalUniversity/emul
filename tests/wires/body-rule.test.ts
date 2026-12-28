import { describe, expect, it } from "vitest"
import * as bodies from "@/schematic/body-crossing"
import { checked } from "@/schematic/checker"
import { GRID, objectPins, type Point } from "@/schematic/geometry"
import { flippedAlone, flippedWithWires, PartDrag, turnedAlone, TurnRun } from "@/schematic/rubber-band"
import type { PlacedObject, Rotation, Schematic } from "@/schematic/types"
import { pasteLanding, pastedInto } from "@/schematic/use-schematic"
import { drawEndAt, drawnTo, isRefusal, pointerAt, startDrawing } from "@/schematic/wire-draw"
import { inNormalForm, placedObject, wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"

const at = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const resistor = (id: string, x: number, y: number, rotation: Rotation = 0): PlacedObject => ({ id, def: "resistor", ...at(x, y), rotation })
let serial = 0
const newId = () => `body-rule-${serial++}`
const wire = (a: Point, b: Point) => ({ id: newId(), a, b })
const docOf = (objects: PlacedObject[], wires: Schematic["wires"] = []): Schematic => inNormalForm({ objects, wires, parts: {} })
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const crossings = (doc: Schematic) => checked(doc).filter((f) => f.kind === "wire-through-body")

function turningScene(x: number, y: number) {
  const part = resistor("moving", 0, 0, 45)
  const pin = objectPins(part, GRID)[1].point
  return docOf([part, resistor("neighbour", x, y)], [wire(pin, { x: pin.x + 5 * GRID, y: pin.y })])
}

describe("body rule", () => {
  it.each([45, 90])("lands a turn of %i degrees where its wires cross no body, or refuses it", (degrees) => {
    const doc = turningScene(degrees === 45 ? -1 : 0, 2)
    expect(crossings(doc)).toEqual([])
    const snapshot = structuredClone(doc)
    const wires = degrees === 90 ? new Set(doc.wires.map((s) => s.id)) : undefined
    const run = new TurnRun(doc, wiringFor(doc), new Set(["moving"]), undefined, wires)
    const result = run.turned(1, newId)
    expect.soft(crossings(result.doc), "no wire through a body after the turn").toEqual([])
    expect.soft(result.refused ? result.doc === doc && run.doc === doc : result.doc !== doc, "refused and nothing committed, or a clean landing").toBe(true)
    expect.soft(doc, "the document turned is untouched").toEqual(snapshot)
  })

  it("refuses X when a carried wire would cross the neighbour", () => {
    const doc = turningScene(-1, 2)
    const result = flippedWithWires(doc, wiringFor(doc), new Set(["moving"]), "horizontal", newId)
    expect(result.refused).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "body" })]))
    expect(result.doc).toBe(doc)
  })

  it("refuses Y when the left pin's wire would cross the neighbour", () => {
    const part = resistor("moving", 0, 0, 45)
    const doc = docOf([part, resistor("neighbour", -2, 0)], [wire(at(0, 0), at(0, -5))])
    expect(crossings(doc)).toEqual([])
    const result = flippedWithWires(doc, wiringFor(doc), new Set(["moving"]), "vertical", newId)
    expect(result.refused?.some((c) => c.reason === "body")).toBe(true)
    expect(result.doc).toBe(doc)
  })

  it("never lets a part turned or mirrored apart from its wires cover a standing wire", () => {
    const upright = docOf([resistor("moving", 0, 0)], [wire(at(1, 1.5), at(2, 1.5))])
    const slanted = docOf([resistor("moving", 0, 0, 45)], [wire(at(0, 2), at(1, 2))])
    for (const [how, doc, landed] of [["turned", upright, turnedAlone(upright, new Set(["moving"]), 1)], ["mirrored", slanted, flippedAlone(slanted, new Set(["moving"]), "horizontal")]] as const) {
      expect.soft(crossings(doc), `${how}: clear before`).toEqual([])
      expect.soft(crossings(landed.doc), `${how}: no wire through the body`).toEqual([])
      expect.soft(landed.doc === doc, `${how}: left alone when refused, and only then`).toBe(!!landed.refused)
    }
  })

  it.each(["horizontal", "vertical"] as const)("never lets a %s flip put the part over a standing wire", (axis) => {
    const part = { id: "part", def: "npn", ...at(0, 0) }
    const docs = [0, 1, 2, 3, 4].flatMap((x) => [0, 1, 2, 3, 4].map((y) => docOf([part], [wire(at(x, y), at(x + 1, y))]))).filter((doc) => !crossings(doc).length)
    const results = docs.map((doc) => ({ ...flippedWithWires(doc, wiringFor(doc), new Set(["part"]), axis, newId), before: doc }))
    expect(results.flatMap((r) => crossings(r.doc))).toEqual([])
    expect(results.every((r) => !r.refused && r.doc !== r.before), "each finds a clear place").toBe(true)
  })

  it("refuses a drop when every place near it covers a wire", () => {
    const doc = docOf([resistor("moving", 0, 0), resistor("fixed", 80, 80)], Array.from({ length: 13 }, (_, i) => wire(at(20 + i, -8), at(20 + i, 8))))
    const drag = new PartDrag(doc, wiringFor(doc), { objects: new Set(["moving"]) })
    for (let dx = 18; dx <= 26; dx++) for (let dy = -4; dy <= 4; dy++) expect(drag.blocked(dx * GRID, dy * GRID), `${dx} ${dy}`).toBe(true)
    const result = drag.landed(22 * GRID, 0, newId)
    expect(result.refused?.some((c) => c.reason === "body")).toBe(true)
    expect(result.at).toEqual(at(0, 0))
    expect(result.doc).toBe(doc)
  })

  it("holds for a drop with Alt, though every part is carried", () => {
    const doc = docOf([resistor("moving", 0, 0)], [wire(at(12, -4), at(12, 5))])
    const result = new PartDrag(doc, wiringFor(doc), { objects: new Set(["moving"]) }, { detach: true }).landed(10 * GRID, 0, newId)
    expect(result.refused?.some((c) => c.reason === "body")).toBe(true)
    expect(result.doc).toBe(doc)
  })

  it.each([false, true])("refuses pasted wires through a body, pasted with them or not (%s)", (internal) => {
    const part = resistor("part", 0, 0)
    const doc = docOf(internal ? [] : [part])
    const clip = { objects: internal ? [part] : [], wires: [wire(at(2, -3), at(2, 4))], parts: {} }
    const refusals: unknown[] = []
    const result = pastedInto(doc, clip, 0, 0, newId, newId, (refusal) => refusals.push(refusal))
    expect(result).toBe(doc)
    expect(refusals).toMatchObject([{ refused: "body" }])
  })

  it("refuses a pasted part over a wire", () => {
    const doc = docOf([], [wire(at(2, -3), at(2, 4))])
    const result = pastedInto(doc, { objects: [resistor("part", 0, 0)], wires: [], parts: {} }, 0, 0, newId, newId)
    expect(result).toBe(doc)
  })

  it("never calls a paste clear that crosses a body of its own", () => {
    const clip = { objects: [resistor("part", 0, 0)], wires: [wire(at(2, -3), at(2, 4))], parts: {} }
    expect(pasteLanding({ objects: [], routes: [], grid: GRID }, clip, at(0, 0)).clear).toBe(false)
  })

  it("refuses a part from the palette that would cover a wire", () => {
    const doc = docOf([], [wire(at(2, -3), at(2, 4))])
    const refusals: unknown[] = []
    expect(placedObject(doc, resistor("new", 0, 0), newId, { onRefused: (refusal) => refusals.push(refusal) })).toBe(doc)
    expect(refusals).toMatchObject([{ refused: "body" }])
  })

  it("holds for a drawn wire even when the preview missed the body", () => {
    const doc = docOf([resistor("part", 0, 0)])
    const wiring = wiringFor(doc)
    const start = startDrawing(wiring, drawEndAt(wiring, at(2, -3)))
    if (isRefusal(start)) throw new Error(start.refused)
    const drawing = pointerAt(start, at(2, 4))
    const result = drawnTo(doc, wiring, drawing, drawEndAt(wiring, at(2, 4)), newId, () => [])
    expect(result).toMatchObject({ refused: "body" })
    expect(doc.wires).toEqual([])
  })

  it("compares where wires cross, not their ids, direction or splits", () => {
    const part = resistor("old", 0, 0)
    const before = docOf([part], [wire(at(2, -3), at(2, 4))])
    const after = { ...before, objects: [{ ...part, id: "renamed" }], wires: [wire(at(2, 4), at(2, 1)), wire(at(2, 1), at(2, -3))] }
    expect(bodies.bodyRefusal(before, after)).toBeNull()
    expect(bodies.bodyRefusal(before, { ...after, wires: [...after.wires, wire(at(2.5, -3), at(2.5, 4))] })).toMatchObject({ refused: "body" })
  })

  it("lets an old crossing be, but not its body moved over another wire", () => {
    const doc = docOf([resistor("old", 0, 0), resistor("moving", 30, 30)], [wire(at(2, -3), at(2, 4)), wire(at(12, -3), at(12, 4))])
    const result = new PartDrag(doc, wiringFor(doc), { objects: new Set(["moving"]) }).landed(GRID, 0, newId)
    expect(result.refused).toBeUndefined()
    expect(result.doc).not.toBe(doc)
    expect(crossings(result.doc)).toHaveLength(1)
    const detached = new PartDrag(doc, wiringFor(doc), { objects: new Set(["old"]) }, { detach: true }).landed(10 * GRID, 0, newId)
    expect(detached.refused?.some((c) => c.reason === "body")).toBe(true)
    expect(detached.doc).toBe(doc)
  })

  it("lets wires pass over a board, and a part be cut into a wire", () => {
    const board = { id: "board", def: "nucleo-f429zi", ...at(0, 0) }
    const doc = docOf([board])
    const pasted = pastedInto(doc, { objects: [], wires: [wire(at(8, -4), at(8, 40))], parts: {} }, 0, 0, newId, newId)
    expect(pasted).not.toBe(doc)
    expect(crossings(pasted)).toEqual([])
    const spine = docOf([], [wire(at(-3, 1), at(8, 1))])
    const spliced = placedObject(spine, resistor("part", 0, 0), newId)
    expect(spliced).not.toBe(spine)
    expect(crossings(spliced)).toEqual([])
  })
})
