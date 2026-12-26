import { describe, expect, it } from "vitest"
import { GRID, objectPins, objectRect, type Point } from "@/schematic/geometry"
import { allDefs } from "@/schematic/registry"
import { SegmentDrag } from "@/schematic/rubber-band"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { wirePins } from "@/schematic/migrate-wires"
import { drawEndAt, drawnTo, isRefusal, pointerAt, previewOf, startDrawing } from "@/schematic/wire-draw"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { contains, segmentsMeet, type WirePin, type WireSegment } from "@/schematic/wires/segment"

const ORIGIN = 200
const board = (def: string, more: Partial<PlacedObject> = {}): PlacedObject => ({ id: "U1", def, x: ORIGIN * GRID, y: ORIGIN * GRID, props: { ref: "U1" }, ...more })
const c = (x: number, y: number): Point => ({ x: (ORIGIN + x) * GRID, y: (ORIGIN + y) * GRID })
const wire = (id: string, ...corners: Point[]): WireSegment[] => corners.slice(1).map((b, i) => ({ id: `${id}${i}`, a: corners[i], b }))
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const cells = (points: readonly Point[]) => points.map((p) => [p.x / GRID - ORIGIN, p.y / GRID - ORIGIN])
const span = (a: Point, b: Point) => (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / GRID
const lengthOf = (points: readonly Point[]) => points.slice(1).reduce((sum, p, i) => sum + span(p, points[i]), 0)

function drawn(doc: Schematic, from: Point, to: Point) {
  const wiring = wiringFor(doc)
  const started = startDrawing(wiring, drawEndAt(wiring, from))
  if (isRefusal(started)) throw Error(started.refused)
  const drawing = pointerAt(started, to)
  const target = drawEndAt(wiring, to)
  let serial = 0
  return { preview: previewOf(doc, wiring, drawing, target), laid: drawnTo(doc, wiring, drawing, target, () => `drawn-${serial++}`) }
}

const passedBy = (doc: Schematic, points: readonly Point[]) =>
  objectPins(doc.objects[0], GRID)
    .filter(({ point }) => !same(point, points[0]) && !same(point, points[points.length - 1]) && points.slice(1).some((b, i) => contains({ a: points[i], b }, point)))
    .map(({ pin }) => pin.id)

function crossesItself(points: readonly Point[]): boolean {
  const legs = points.slice(1).map((b, i) => ({ a: points[i], b }))
  return legs.some((s, i) => legs.slice(i + 2).some((t) => segmentsMeet(s, t)))
}

const FEWEST_BENDS_ROUND = 3
const FAIR_DETOUR_CELLS = 4

describe("a wire made to go round taken sockets passes over no free contact beside them (the user's QUADSPI header, 2026-12-24)", () => {
  const supplies = [
    ...wire("five", c(37, 1), c(37, -4)),
    ...wire("fiveB", c(38, 1), c(38, -2)),
    ...wire("ground", c(37, 2), c(36, 2), c(36, -3)),
    ...wire("three", c(37, 3), c(37.5, 3), c(37.5, 0)),
    ...wire("threeB", c(38, 3), c(38.5, 3), c(38.5, 0)),
  ]
  const doc: Schematic = { objects: [board("open746i-c")], wires: supplies, parts: {} }

  it.each([[46, -5], [38, -6], [41, -3], [46, -1], [30, -8]])("GND to free field at (%i, %i): over no 5V contact, in the hand and laid, with few bends", (x, y) => {
    const { preview, laid } = drawn(doc, c(38, 2), c(x, y))
    expect.soft(preview.refused).toBeNull()
    expect.soft(passedBy(doc, preview.points), JSON.stringify(cells(preview.points))).toEqual([])
    expect.soft(preview.points.length - 2, "bends").toBeLessThanOrEqual(FEWEST_BENDS_ROUND + 1)
    expect.soft(lengthOf(preview.points), "no loop").toBeLessThanOrEqual(span(c(38, 2), c(x, y)) + FAIR_DETOUR_CELLS)
    if (isRefusal(laid)) throw Error(laid.refused)
    expect.soft(laid.wires.filter((w) => w.id.startsWith("drawn")).every((w) => preview.points.some((p) => same(p, w.a)) && preview.points.some((p) => same(p, w.b))), "laid as shown").toBe(true)
  })

  it.each([
    { name: "above the header", corners: [[38, 2], [38, 1.5], [39.5, 1.5], [39.5, -6], [46, -6]] },
    { name: "back over the taken sockets", corners: [[38, 2], [38, 1.5], [39.5, 1.5], [39.5, -6], [30, -6]] },
    { name: "below the header", corners: [[38, 2], [38, 2.5], [39.5, 2.5], [39.5, 5], [46, 5]] },
  ])("GND's long run $name dragged to any row nine cells up or down: over no contact, never across itself", ({ corners }) => {
    const wired: Schematic = { ...doc, wires: [...supplies, ...wire("gnd", ...corners.map(([x, y]) => c(x, y)))] }
    const faults: string[] = []
    for (let rows = -9; rows <= 9; rows++) {
      const { doc: landed } = new SegmentDrag(wired, wiringFor(wired), "gnd3").landed(0, rows * GRID)
      const run = wiringFor(landed).runs.find(({ points }) => [points[0], points[points.length - 1]].some((p) => same(p, c(38, 2))))
      const shape = `${rows}: ${JSON.stringify(run && cells(run.points))}`
      if (!run || passedBy(landed, run.points).length) faults.push(`${shape} over ${run && passedBy(landed, run.points)}`)
      if (run && crossesItself(run.points)) faults.push(`${shape} across itself`)
    }
    expect(faults).toEqual([])
  })

  it("with a wire in every 5V socket and across the lanes the way out is still offered", () => {
    const row = [39, 40].flatMap((x) => wire(`five${x}`, c(x, 1), c(x, -2)))
    expect(drawn({ ...doc, wires: [...supplies, ...row] }, c(38, 2), c(46, -5)).preview.refused).toBeNull()
  })
})

type Crowded = { readonly socket: WirePin; readonly doc: Schematic; readonly to: Point; readonly name: string }

function crowdedSockets(object: PlacedObject): Crowded[] {
  const pins = wirePins([object]).filter((p) => p.socket && p.out && !p.shunt)
  const at = (p: Point) => pins.find((q) => same(q.at, p))
  const found: Crowded[] = []
  for (const socket of pins) {
    const out = socket.out!
    const across = { x: Math.abs(out.y), y: Math.abs(out.x) }
    const spot = (ahead: number, aside: number): Point => ({ x: socket.at.x + (out.x * ahead + across.x * aside) * GRID, y: socket.at.y + (out.y * ahead + across.y * aside) * GRID })
    if (!at(spot(1, 0)) || at(spot(2, 0)) || ![1, -1].every((side) => at(spot(1, side)) && at(spot(0, side)))) continue
    const wires = [...wire("outer", spot(1, 0), spot(4, 0)), ...wire("left", spot(-0.5, -0.5), spot(2, -0.5)), ...wire("right", spot(-0.5, 0.5), spot(2, 0.5))]
    found.push({ socket, doc: { objects: [object], wires, parts: {} }, to: spot(9, 8), name: socket.key })
  }
  return found
}

describe("the same on every board with a header of two rows or more", () => {
  const headed = allDefs().filter((d) => d.pinsAreSockets && crowdedSockets(board(d.id)).length > 0).map((d) => d.id)

  it("guard: several boards are among them", () => {
    expect(headed).toEqual(expect.arrayContaining(["open746i-c", "nucleo-f429zi", "nucleo-l476rg", "stm32f4-discovery", "olimex-stm32-h405", "lcd7-f"]))
  })

  it.each(headed.flatMap((def) => ([0, 90] as const).map((rotation) => [def, rotation] as const)))("%s turned %i: an inner socket with its row and both lanes taken", (def, rotation) => {
    const passing: string[] = []
    const long: string[] = []
    const refused: string[] = []
    const scenes = crowdedSockets(board(def, { rotation }))
    for (const { socket, doc, to, name } of scenes.filter(({ to }) => !objectPins(board(def, { rotation }), GRID).some(({ point }) => span(point, to) <= 2)).filter((_, i) => i % Math.ceil(scenes.length / 12) === 0)) {
      const { preview } = drawn(doc, socket.at, to)
      if (preview.refused) refused.push(`${name} ${preview.refused.refused}`)
      const over = passedBy(doc, preview.points)
      const shape = `${name}: ${JSON.stringify(cells(preview.points))}`
      if (over.length) passing.push(`${shape} over ${over}`)
      if (preview.points.length - 2 > FEWEST_BENDS_ROUND + 1 || lengthOf(preview.points) > span(socket.at, to) + FAIR_DETOUR_CELLS) long.push(shape)
    }
    expect.soft(refused, "a way out is found").toEqual([])
    expect.soft(passing, "over no contact").toEqual([])
    expect.soft(long, "no staircase, no loop").toEqual([])
  })
})

describe("a module's case leaves an inner pin one way out, over its own outer neighbour, and the wire passes no other contact", () => {
  const OFFSETS = [[-14, -14], [2, -14], [14, -3], [14, 0], [3, 3], [14, 14], [2, 14]]

  it.each(["logic-analyser-8ch", "usb-i2c-spi-ch341a"])("%s", (def) => {
    const doc: Schematic = { objects: [board(def)], wires: [], parts: {} }
    const strangers: string[] = []
    let compared = 0
    for (const { at, out, key } of wirePins(doc.objects)) for (const [dx, dy] of OFFSETS) {
      const { preview } = drawn(doc, at, { x: at.x + dx * GRID, y: at.y + dy * GRID })
      if (preview.refused || !out) continue
      compared++
      const neighbour = wirePins(doc.objects).find((q) => same(q.at, { x: at.x + out.x * GRID, y: at.y + out.y * GRID }))?.key.slice("U1:".length)
      strangers.push(...passedBy(doc, preview.points).filter((id) => id !== neighbour).map((id) => `${key} ${dx},${dy} over ${id}`))
    }
    expect.soft(compared, "guard: wires drawn").toBeGreaterThan(40)
    expect.soft(strangers).toEqual([])
  })
})

describe("a plain line across free headers", () => {
  it.each([
    ["nucleo-f429zi", "CN8-12", [-14, -3, 14]],
    ["weact-blackpill-f411", "P2-9", [-14, -3, 14]],
    ["arduino-uno", "AD-6", [-14, 14]],
  ] as const)("%s %s: the line shown goes beside the contacts in its way", (def, id, aside) => {
    const doc: Schematic = { objects: [board(def)], wires: [], parts: {} }
    const from = objectPins(doc.objects[0], GRID).find((p) => p.pin.id === id)!.point
    const own = wirePins(doc.objects).find((p) => p.key === `U1:${id}`)!
    const ownRow = (p: Point) => !!own.out && (own.out.x ? p.y === from.y : p.x === from.x)
    const strangers: string[] = []
    for (const dx of aside) for (const dy of [-14, 14]) {
      const to = { x: from.x + dx * GRID, y: from.y + dy * GRID }
      if (objectPins(doc.objects[0], GRID).some((p) => span(p.point, to) <= 2)) continue
      const { preview } = drawn(doc, from, to)
      if (preview.refused) continue
      const over = objectPins(doc.objects[0], GRID).filter((p) => passedBy(doc, preview.points).includes(p.pin.id) && !ownRow(p.point))
      if (over.length) strangers.push(`${dx},${dy}: ${JSON.stringify(cells(preview.points))} over ${over.map((p) => p.pin.id)}`)
    }
    expect(strangers).toEqual([])
  })
})

describe("a wire is not led over the board to spare one free contact", () => {
  const overBoard = (doc: Schematic, points: readonly Point[]) => {
    const { x, y, w, h } = objectRect(doc.objects[0], GRID)
    return points.slice(1).reduce((sum, b, i) => {
      const a = points[i]
      const [from, to, low, high, line, near, far] = a.y === b.y ? [a.x, b.x, x, x + w, a.y, y, y + h] : [a.y, b.y, y, y + h, a.x, x, x + w]
      return line <= near || line >= far ? sum : sum + Math.max(0, Math.min(Math.max(from, to), high) - Math.max(Math.min(from, to), low)) / GRID
    }, 0)
  }

  it.each([
    { def: "arduino-uno", pin: "AD-6", by: [-14, -14], direct: 16 },
    { def: "arduino-uno", pin: "IOL-4", by: [-14, 14], direct: 16 },
    { def: "arduino-nano", pin: "J1-1", by: [-3, -14], direct: 5 },
    { def: "weact-blackpill-f411", pin: "P1-2", by: [14, 3], direct: 7 },
    { def: "weact-blackpill-f411", pin: "P2-18", by: [-14, -2], direct: 6 },
    { def: "netduino-plus-2", pin: "D13", by: [14, 14], direct: 16 },
    { def: "stm32f4-discovery", pin: "P2-22", by: [-14, 14], direct: 20 },
    { def: "open746i-c", pin: "P20-5", by: [-14, 14], direct: 10 },
  ])("$def $pin: at most two cells further over the board than the $direct cells of the direct way", ({ def, pin, by: [dx, dy], direct }) => {
    const doc: Schematic = { objects: [board(def)], wires: [], parts: {} }
    const from = objectPins(doc.objects[0], GRID).find((p) => p.pin.id === pin)!.point
    const { preview } = drawn(doc, from, { x: from.x + dx * GRID, y: from.y + dy * GRID })
    expect.soft(preview.refused).toBeNull()
    expect.soft(overBoard(doc, preview.points), JSON.stringify(cells(preview.points))).toBeLessThanOrEqual(direct + 2)
  })

  it("weact-blackpill-f411 P1-2: a straight line across the board steps into the lane beside the contact, not into a loop outside", () => {
    const doc: Schematic = { objects: [board("weact-blackpill-f411")], wires: [], parts: {} }
    const { preview } = drawn(doc, c(2, 2), c(2, 16))
    expect.soft(passedBy(doc, preview.points)).toEqual([])
    expect.soft(preview.points.length - 2, JSON.stringify(cells(preview.points))).toBeLessThanOrEqual(2)
  })

  it("arduino-uno AD-6: where every lane beside the free contact covers one more part, the wire stays on its direct way over the contact", () => {
    const doc: Schematic = { objects: [board("arduino-uno")], wires: [], parts: {} }
    const { preview } = drawn(doc, c(25, 25), c(22, 11))
    expect(cells(preview.points)).toEqual([[25, 25], [25, 26], [22, 26], [22, 11]])
  })
})
