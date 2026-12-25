import { describe, expect, it } from "vitest"
import { checked } from "@/schematic/checker"
import { GRID, objectPins, objectRect, type Point } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { flippedWithWires, PartDrag, TurnRun } from "@/schematic/rubber-band"
import { pinPartition } from "@/schematic/wires/graph"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { drawEndAt, drawnTo, isRefusal, pointerAt, previewOf, startDrawing } from "@/schematic/wire-draw"
import { inNormalForm, wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"

const HEADERS = {
  "logic-analyser-8ch": [["CH0", "CH1"], ["CH2", "CH3"], ["CH4", "CH5"], ["CH6", "CH7"], ["GND", "GND2"]],
  "usb-i2c-spi-ch341a": [["VCC", "VCC2"], ["GND", "SDA"], ["CS1", "GND2"], ["MISO", "GND3"]],
} as const
const modules = Object.keys(HEADERS) as (keyof typeof HEADERS)[]
const placed = (id: string, def: string, x: number, y: number, more: Partial<PlacedObject> = {}): PlacedObject => ({ id, def, x: x * GRID, y: y * GRID, props: { ref: id }, ...more })
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const groups = (doc: Schematic) => pinPartition(wiringFor(doc).view).filter((g) => g.length > 1).map((g) => [...g].sort()).sort()
const crossings = (doc: Schematic) => checked(doc).filter((f) => f.kind === "wire-through-body")
const pinAt = (o: PlacedObject, id: string) => objectPins(o, GRID).find((p) => p.pin.id === id)!.point
let serial = 0
const newId = () => `header-${serial++}`

function drawn(doc: Schematic, from: Point, to: Point): Schematic {
  const wiring = wiringFor(doc)
  const started = startDrawing(wiring, drawEndAt(wiring, from))
  if (isRefusal(started)) throw Error(started.refused)
  const aimed = pointerAt(started, to)
  const target = drawEndAt(wiring, to)
  const preview = previewOf(doc, wiring, aimed, target)
  expect.soft(preview.refused, "the preview is not red").toBeNull()
  const after = drawnTo(doc, wiring, aimed, target, newId)
  if (isRefusal(after)) throw Error(after.refused)
  return after
}

describe("a two-row header of a module follows the header rules of a board", () => {
  for (const def of modules)
    for (const rotation of [0, 90, 180, 270] as const)
      for (const mirror of [false, true])
        it(`${def} turned ${rotation}${mirror ? " and mirrored" : ""}: an inner pin leaves straight over its outer neighbour without joining it`, () => {
          const module = placed("B", def, 200, 200, { rotation, mirror })
          for (const [inner, outer] of HEADERS[def]) {
            const [a, b] = [pinAt(module, inner), pinAt(module, outer)]
            const to = { x: a.x + (b.x - a.x) * 12, y: a.y + (b.y - a.y) * 12 }
            const after = drawn({ objects: [module], wires: [], parts: {} }, a, to)
            expect.soft(after.wires.map(({ a, b }) => [a, b]), `${inner} is one straight wire`).toEqual([[a, to]])
            const net = wiringFor(after).view
            expect.soft([net.connected(`B:${inner}`), net.connected(`B:${outer}`)], `${inner} connected, ${outer} not`).toEqual([true, false])
            expect.soft(crossings(after), `${inner} through nothing`).toEqual([])
          }
        })

  it.each(modules)("%s: both pins of every row can be wired, in either order, and stay two nets", (def) => {
    for (const [inner, outer] of HEADERS[def]) for (const order of [[inner, outer], [outer, inner]]) {
      const module = placed("B", def, 200, 200)
      let doc: Schematic = { objects: [module, placed("R1", "resistor", 250, 195), placed("R2", "resistor", 250, 215)], wires: [], parts: {} }
      order.forEach((pin, i) => (doc = drawn(doc, pinAt(module, pin), pinAt(doc.objects[i + 1], getDef("resistor")!.pins[0].id))))
      expect.soft(groups(doc), order.join()).toEqual(order.map((pin, i) => [`B:${pin}`, `R${i + 1}:${getDef("resistor")!.pins[0].id}`]).sort())
      expect.soft(crossings(doc), order.join()).toEqual([])
    }
  })

  it.each(modules)("%s: a wire may not cross the case from the header's side", (def) => {
    const module = placed("B", def, 200, 200)
    const [inner] = HEADERS[def][0]
    const box = objectRect(module, GRID)
    const from = pinAt(module, inner)
    const across: Schematic = { objects: [module], wires: [{ id: "w", a: from, b: { x: box.x - 5 * GRID, y: from.y } }], parts: {} }
    expect(crossings(across)).toHaveLength(1)
  })

  it.each(modules)("%s: dragged, turned and mirrored with its whole header wired it keeps every net", (def) => {
    const module = placed("B", def, 200, 200)
    const rows = HEADERS[def].flat()
    let doc: Schematic = { objects: [module, ...rows.map((_, i) => placed(`R${i}`, "resistor", 250 + i * 6, 190 + i * 4))], wires: [], parts: {} }
    rows.forEach((pin, i) => {
      doc = drawn(doc, pinAt(module, pin), pinAt(doc.objects[i + 1], getDef("resistor")!.pins[0].id))
    })
    const before = groups(doc)
    expect(before.length, JSON.stringify(before)).toBe(rows.length)
    for (const [dx, dy] of [[1, 0], [-7, 3], [4, -9], [-30, 20]]) {
      const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["B"]) }).landed(dx * GRID, dy * GRID, newId)
      expect.soft(groups(landed.doc), `dragged ${dx},${dy}`).toEqual(before)
      expect.soft(crossings(landed.doc), `dragged ${dx},${dy}`).toEqual([])
    }
    const turned = new TurnRun(doc, wiringFor(doc), new Set(["B"])).turned(1, newId)
    expect.soft(groups(turned.doc), "turned").toEqual(before)
    const flipped = flippedWithWires(doc, wiringFor(doc), new Set(["B"]), "horizontal", newId)
    expect.soft(groups(flipped.doc), "mirrored").toEqual(before)
  })

  it("a schematic saved before keeps its nets: an inner wire across the case, a wire split at an outer pin", () => {
    const module = placed("B", "logic-analyser-8ch", 200, 200)
    const [ch0, ch2, ch3] = ["CH0", "CH2", "CH3"].map((id) => pinAt(module, id))
    const left = { x: ch0.x - 25 * GRID, y: ch0.y }
    const saved: Schematic = {
      objects: [module],
      wires: [{ id: "across", a: ch0, b: left }, { id: "in", a: ch2, b: ch3 }, { id: "out", a: ch3, b: { x: ch3.x + 6 * GRID, y: ch3.y } }],
      parts: {},
    }
    const opened = inNormalForm(saved)
    expect.soft(groups(opened), "CH2 and CH3 stay joined").toEqual([["B:CH2", "B:CH3"]])
    const landed = new PartDrag(opened, wiringFor(opened), { objects: new Set(["B"]) }).landed(3 * GRID, 2 * GRID, newId)
    expect.soft(landed.doc.objects[0].x, "the module can still be moved").not.toBe(module.x)
    expect.soft(groups(landed.doc), "and keeps its nets").toEqual([["B:CH2", "B:CH3"]])
    expect.soft(wiringFor(landed.doc).view.connected("B:CH0")).toBe(true)
  })
})
