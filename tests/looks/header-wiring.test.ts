import { describe, expect, it } from "vitest"
import { bareLayouts } from "@/schematic/boards/bare-layouts"
import type { BoardLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { checked } from "@/schematic/checker"
import { GRID, objectPins, objectRect, type Point } from "@/schematic/geometry"
import { allDefs, getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { drawEndAt, drawnTo, isRefusal, pointerAt, previewOf, startDrawing, withCorner, type Drawing } from "@/schematic/wire-draw"
import { inNormalForm, wiringOf } from "@/schematic/wire-edits"
import { pinPartition, WireGraph } from "@/schematic/wires/graph"

const ORIGIN = 200

function mulberry(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const c = (x: number, y: number): Point => ({ x: (ORIGIN + x) * GRID, y: (ORIGIN + y) * GRID })
const placed = (id: string, def: string, x = 0, y = 0): PlacedObject => ({ id, def, ...c(x, y), props: { ref: id } })
const wire = (name: string, ...corners: [number, number][]): Schematic["wires"][number][] => corners.slice(1).map((to, i) => ({ id: `${name}${i}`, a: c(...corners[i]), b: c(...to) }))
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const cells = (points: readonly Point[]) => points.map((p) => [p.x / GRID - ORIGIN, p.y / GRID - ORIGIN])
let serial = 0
const newId = () => `drawn-${serial++}`

function begin(doc: Schematic, from: Point): Drawing {
  const wiring = wiringFor(doc)
  const started = startDrawing(wiring, drawEndAt(wiring, from))
  if (isRefusal(started)) throw Error(started.refused)
  return started
}

function aimed(doc: Schematic, drawing: Drawing, to: Point) {
  const wiring = wiringFor(doc)
  const target = drawEndAt(wiring, to)
  const at = pointerAt(drawing, to)
  return { preview: previewOf(doc, wiring, at, target), laid: () => drawnTo(doc, wiring, at, target, newId), cornered: () => withCorner(doc, wiring, at, to) }
}

const groupOf = (doc: Schematic, key: string) => pinPartition(wiringFor(doc).view).find((g) => g.includes(key)) ?? [key]

describe("a wire leaves a header whose tracks are taken", () => {
  const board = placed("U1", "open746i-c")
  const supplies = [
    ...wire("five", [37, 1], [37, -4]),
    ...wire("fiveB", [38, 1], [38, -2]),
    ...wire("ground", [37, 2], [36, 2], [36, -3]),
    ...wire("three", [37, 3], [37.5, 3], [37.5, 0], [38, 0]).slice(0, 2),
    ...wire("threeB", [38, 3], [38.5, 3], [38.5, 0], [39, 0], [39, -3], [38, -3]),
  ]

  it("GND in the middle row, both half-cell tracks beside it taken: to free field on every side", () => {
    for (const [x, y] of [[38, -6], [46, -6], [30, -8], [41, -3]]) {
      const doc = inNormalForm({ objects: [board], wires: supplies, parts: {} })
      const { preview, laid } = aimed(doc, begin(doc, c(38, 2)), c(x, y))
      expect.soft(preview.refused, `a way out is found to (${x}, ${y})`).toBeNull()
      const after = laid()
      if (isRefusal(after)) throw Error(`to (${x}, ${y}): ${after.refused}`)
      expect.soft(groupOf(after, "U1:P24-2"), `to (${x}, ${y})`).toEqual(["U1:P24-2"])
    }
  })

  it("the same GND to the open end of the 3.3 V wire joins that wire and nothing else", () => {
    const doc = inNormalForm({ objects: [board], wires: supplies, parts: {} })
    const { preview, laid } = aimed(doc, begin(doc, c(38, 2)), c(38, -3))
    expect.soft(preview.refused).toBeNull()
    const after = laid()
    if (isRefusal(after)) throw Error(after.refused)
    expect([...groupOf(after, "U1:P24-2")].sort()).toEqual(["U1:P23-2", "U1:P24-2"])
  })

  it("a wire laid by hand over a socket with another wire in it is red, not a silent short", () => {
    const doc = inNormalForm({ objects: [board], wires: [...wire("mosi", [54, 34], [54, 35], [90, 35]), ...wire("vcc", [55, 34], [55, 36], [77, 36])], parts: {} })
    const around = aimed(doc, begin(doc, c(53, 34)), c(76, 34))
    expect.soft(around.preview.refused, "from the socket itself the wire goes round").toBeNull()
    const after = around.laid()
    if (isRefusal(after)) throw Error(after.refused)
    expect.soft(groupOf(after, "U1:CN5-6"), "GND joins neither MOSI nor VCC").toEqual(["U1:CN5-6"])
    const { preview, laid } = aimed(doc, begin(doc, c(50, 34)), c(76, 34))
    expect.soft(preview.refused?.refused, "straight across from the field").toBe("plugged")
    expect.soft(isRefusal(laid())).toBe(true)
  })
})

describe("corners put by hand are kept", () => {
  const boards = Object.entries<BoardLayout>({ ...layouts, ...moduleLayouts, ...bareLayouts })
  const CORNERS = [[12, 0], [12, -1], [8, -1], [8, -3]]
  const CURSOR = [8, 4]

  it.each(["nucleo-f429zi"])("%s: the last leg goes straight to the pointer, as it does from a resistor", (def) => {
    const doc: Schematic = { objects: [placed("U1", def)], wires: [], parts: {} }
    const from = objectPins(doc.objects[0], GRID).filter((p) => p.pin.label === "D42").sort((a, b) => b.point.x - a.point.x)[0].point
    const at = ([x, y]: number[]): Point => ({ x: from.x + x * GRID, y: from.y + y * GRID })
    const drawing = CORNERS.reduce((d, corner) => {
      const next = aimed(doc, d, at(corner)).cornered()
      if (isRefusal(next)) throw Error(next.refused)
      return next
    }, begin(doc, from))
    expect(aimed(doc, drawing, at(CURSOR)).preview.points).toEqual([from, ...CORNERS.map(at), at(CURSOR)])
  })

  it("every part with an assembly is among the boards below", () => {
    expect(boards.flatMap(([, { models }]) => models).sort()).toEqual(allDefs().filter((d) => d.assembly).map((d) => d.id).sort())
  })

  it.each(boards)("%s: a click lays the corners the preview drew, from any pin", (_, { models }) => {
    for (const def of models) {
      const doc: Schematic = { objects: [placed("U1", def)], wires: [], parts: {} }
      const pins = objectPins(doc.objects[0], GRID)
      const wiring = wiringFor(doc)
      const tried = pins.filter((_, i) => i % Math.max(1, Math.floor(pins.length / 8)) === 0)
      const clicks = tried.flatMap(({ pin, point }) => [-14, -3, 0, 2, 14].flatMap((dx) => [-14, -2, 0, 3, 14].flatMap((dy) => {
        const to = { x: Math.round(point.x / GRID + dx) * GRID, y: Math.round(point.y / GRID + dy) * GRID }
        const start = startDrawing(wiring, drawEndAt(wiring, point))
        return drawEndAt(wiring, to).kind === "field" && !isRefusal(start) ? [{ name: `${pin.id} ${dx},${dy}`, point, start, to }] : []
      })))
      expect.soft(clicks.length, `${def}: clicks on the field`).toBeGreaterThan(tried.length)
      const different = clicks.filter(({ point, start, to }) => {
        const { preview, cornered } = aimed(doc, start, to)
        const clicked = cornered()
        const drawn = isRefusal(clicked) ? "refused" : JSON.stringify([point, ...clicked.corners])
        return drawn !== (preview.refused ? "refused" : JSON.stringify(preview.points))
      })
      expect.soft(different.map(({ name }) => name), def).toEqual([])
    }
  })
})

describe("wiring a whole header by hand", () => {
  const headed = ["open746i-c", "nucleo-f429zi", "nucleo-l476rg", "stm32f4-discovery", "olimex-stm32-h405", "lcd7-f", "logic-analyser-8ch", "usb-i2c-spi-ch341a"]
  it.each(headed)("%s: random pins to random places, every wire drawn joins only its own pin and crosses no body", (def) => {
    const random = mulberry(def.length * 7919)
    let doc: Schematic = { objects: [placed("U1", def)], wires: [], parts: {} }
    const pins = objectPins(doc.objects[0], GRID)
    const casing = objectRect(doc.objects[0], GRID)
    const box = { x: Math.min(...pins.map((p) => p.point.x)) / GRID, y: Math.min(...pins.map((p) => p.point.y)) / GRID, w: 0, h: 0 }
    box.w = Math.max(...pins.map((p) => p.point.x)) / GRID - box.x
    box.h = Math.max(...pins.map((p) => p.point.y)) / GRID - box.y
    const first = Math.floor(random() * (pins.length - 16))
    const refused: string[] = []
    const taken = pins.slice(Math.max(0, first), first + 16)
    for (const { key, point } of taken) {
      const wiring = wiringFor(doc)
      const anywhere = () => ({ x: Math.round(box.x - 12 + random() * (box.w + 24)) * GRID, y: Math.round(box.y - 12 + random() * (box.h + 24)) * GRID })
      let to = anywhere()
      while (drawEndAt(wiring, to).kind !== "field") to = anywhere()
      const { preview, laid } = aimed(doc, begin(doc, point), to)
      const after = laid()
      expect.soft(isRefusal(after), `${key}: the click agrees with the preview`).toBe(!!preview.refused)
      const onTheCase = !getDef(def)!.pinsAreSockets && to.x > casing.x && to.x < casing.x + casing.w && to.y > casing.y && to.y < casing.y + casing.h
      if (isRefusal(after)) refused.push(...onTheCase ? [] : [`${key} ${after.refused} ${JSON.stringify(cells([point, to]))}`])
      else doc = after
      expect.soft(groupOf(doc, key), key).toEqual([key])
    }
    for (const { key } of taken) expect.soft(groupOf(doc, key), `${key} at the end`).toEqual([key])
    expect.soft(checked(doc).filter((f) => f.kind === "wire-through-body")).toEqual([])
    expect.soft(refused, "refused only where the pointer is on the case").toEqual([])
  })
})

describe("every channel of the logic analyser drawn to its own resistor", () => {
  const CHANNELS = ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7", "GND", "GND2"]
  const FARTHEST_ROUND_CELLS = 8

  it("no wire is refused, joined to another or sent the long way round", () => {
    const module = placed("U1", "logic-analyser-8ch")
    let doc: Schematic = { objects: [module, ...CHANNELS.map((_, i) => placed(`R${i}`, "resistor", 36, -10 + i * 3))], wires: [], parts: {} }
    const near = getDef("resistor")!.pins[0].id
    CHANNELS.forEach((id, i) => {
      const from = objectPins(module, GRID).find((p) => p.pin.id === id)!.point
      const to = objectPins(doc.objects[i + 1], GRID).find((p) => p.pin.id === near)!.point
      const { preview, laid } = aimed(doc, begin(doc, from), to)
      expect.soft(preview.refused, id).toBeNull()
      const after = laid()
      if (isRefusal(after)) throw Error(`${id}: ${after.refused}`)
      doc = after
    })
    CHANNELS.forEach((id, i) => expect.soft([...groupOf(doc, `U1:${id}`)].sort(), id).toEqual([`R${i}:${near}`, `U1:${id}`]))
    const span = (a: Point, b: Point) => (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / GRID
    const long = wiringFor(doc).runs.filter(({ points }) => points.slice(1).reduce((sum, p, i) => sum + span(p, points[i]), 0) > span(points[0], points[points.length - 1]) + FARTHEST_ROUND_CELLS)
    expect.soft(long.map((run) => cells(run.points))).toEqual([])
  })
})
