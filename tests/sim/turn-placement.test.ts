import { describe, expect, it } from "vitest"
import { GRID, intersects, objectPins, type FlipAxis, type Point } from "@/schematic/geometry"
import { wirePins } from "@/schematic/migrate-wires"
import { flipSelection, turnedSelection } from "@/schematic/orient"
import { contactCheck, footprints, placementCheck, turnReach, wireCheck, type PlacementScene } from "@/schematic/placement"
import { flippedAlone, flippedWithWires, TurnRun, turnedAlone, withinTime, type Landed } from "@/schematic/rubber-band"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { inNormalForm, wiringOf } from "@/schematic/wire-edits"
import { pinPartition, WireGraph, wireNets } from "@/schematic/wires/graph"
import type { WireSegment } from "@/schematic/wires/segment"
import { counter } from "../lib/wire-reference"
import longSearch from "../data/turn-search-is-long.json"

const c = (v: number) => v * GRID
const at = (x: number, y: number): Point => ({ x: c(x), y: c(y) })
const part = (id: string, def: string, x: number, y: number, rotation?: 90): PlacedObject => ({ id, def, x: c(x), y: c(y), props: { ref: id }, ...(rotation && { rotation }) })
const resistor = (id: string, x: number, y: number, rotation?: 90) => part(id, "resistor", x, y, rotation)
let serial = 0
const seg = (a: Point, b: Point): WireSegment => ({ id: `s${++serial}`, a, b })
const docOf = (objects: PlacedObject[], wires: WireSegment[] = []): Schematic => inNormalForm({ objects, wires, parts: {} })
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const sceneOf = (doc: Schematic): PlacementScene => ({ objects: doc.objects, routes: [], grid: GRID })
const partition = (doc: Schematic) => pinPartition(wireNets(doc.wires, wirePins(doc.objects)))
const newId = counter("tp")
const objectOf = (doc: Schematic, id: string) => doc.objects.find((o) => o.id === id)!
const chosen = (doc: Schematic, ids: ReadonlySet<string>) => doc.objects.filter((o) => ids.has(o.id))

const pressR = (doc: Schematic, ids: ReadonlySet<string>, presses: number, turn: 1 | -1 = 1): Landed => {
  const run = new TurnRun(doc, wiringFor(doc), ids)
  let landed: Landed = { doc, unlaid: [], at: { x: 0, y: 0 } }
  for (let k = 0; k < presses; k++) landed = run.turned(turn, newId)
  return landed
}

const mirrorOf = (doc: Schematic, ids: ReadonlySet<string>, axis: FlipAxis): Landed => flippedWithWires(doc, wiringFor(doc), ids, axis, newId)

const bodiesOverlap = (a: PlacedObject, b: PlacedObject) => {
  const fa = footprints(a, GRID)!
  const fb = footprints(b, GRID)!
  return fa.contour.some((p) => fb.contour.some((q) => intersects(p.box, q.box) && Math.min(p.box.x + p.box.w, q.box.x + q.box.w) - Math.max(p.box.x, q.box.x) > 1e-6 && Math.min(p.box.y + p.box.h, q.box.y + q.box.h) - Math.max(p.box.y, q.box.y) > 1e-6))
}

function expectStandsClear(doc: Schematic, ids: ReadonlySet<string>, what: string) {
  const turned = chosen(doc, ids)
  expect.soft(placementCheck(sceneOf(doc), turned)(0, 0), `${what}: no body on a body, no lead or pin on another part`).toBe(false)
  expect.soft(contactCheck(sceneOf(doc), turned)(0, 0), `${what}: no pin on another part's pin`).toBe(false)
}

function expectNearest(before: Schematic, inPlace: Schematic, after: Schematic, ids: ReadonlySet<string>, what: string) {
  const moved = chosen(inPlace, ids)
  const landed = chosen(after, ids)
  const shift = { x: (landed[0].x - moved[0].x) / GRID, y: (landed[0].y - moved[0].y) / GRID }
  expect.soft(
    landed.map((o, i) => [o.x - moved[i].x, o.y - moved[i].y, o.rotation ?? 0, !!o.mirror]),
    `${what}: every turned part shifted by the same whole cells, turned as in place`,
  ).toEqual(moved.map((o) => [c(shift.x), c(shift.y), o.rotation ?? 0, !!o.mirror]))
  const squared = shift.x ** 2 + shift.y ** 2
  expect.soft(squared, `${what}: moved, since in place it lands on another part`).toBeGreaterThan(0)
  const scene = sceneOf(inPlace)
  const bodies = placementCheck(scene, moved)
  const key = (p: Point) => `${p.x},${p.y}`
  const pinsOf = (objects: readonly PlacedObject[]) => objects.flatMap((o) => objectPins(o, GRID).map((p) => p.point))
  const kept = new Set(pinsOf(chosen(before, ids)).map(key))
  const foreign = new Set(pinsOf(inPlace.objects.filter((o) => !ids.has(o.id))).map(key).filter((k) => !kept.has(k)))
  const contacts = (dx: number, dy: number) => pinsOf(moved).some((p) => foreign.has(key({ x: p.x + dx, y: p.y + dy })))
  const nearer: [number, number][] = []
  const reach = turnReach(moved, GRID)
  for (let dx = -reach; dx <= reach; dx++)
    for (let dy = -reach; dy <= reach; dy++) if (dx * dx + dy * dy < squared && !bodies(c(dx), c(dy)) && !contacts(c(dx), c(dy))) nearer.push([dx, dy])
  expect.soft(nearer, `${what}: no free spot nearer than (${shift.x}, ${shift.y})`).toEqual([])
}

describe("a part turned or mirrored in place lands on the nearest free spot, as a drop does (the user, 2026-11-13: «если резисторы крайне близко стоят и я его поверну»)", () => {
  const user = () => docOf([resistor("R1", 0, 0), resistor("R2", 0, 1)])
  const R2 = new Set(["R2"])

  it("set up: R2 lies just under R1, both horizontal, and that is allowed", () => {
    const doc = user()
    expect.soft(placementCheck(sceneOf(doc), [objectOf(doc, "R2")])(0, 0), "R2 under R1 is a legal placement").toBe(false)
    const inPlace = turnedSelection(doc, R2, 2, GRID)
    expect.soft(bodiesOverlap(objectOf(inPlace, "R1"), objectOf(inPlace, "R2")), "turned upright where it stands, R2's body lies on R1's: the user's screenshot").toBe(true)
  })

  it("R pressed twice stands R2 upright beside R1, never on it, on the nearest free spot", () => {
    const doc = user()
    const landed = pressR(doc, R2, 2)
    expect.soft(landed.refused, "turned, not refused").toBeUndefined()
    expect.soft(objectOf(landed.doc, "R2").rotation, "upright").toBe(90)
    expect.soft(bodiesOverlap(objectOf(landed.doc, "R1"), objectOf(landed.doc, "R2")), "the bodies do not overlap").toBe(false)
    expectStandsClear(landed.doc, R2, "R R")
    expectNearest(doc, turnedSelection(doc, R2, 2, GRID), landed.doc, R2, "R R")
    expect.soft(objectOf(landed.doc, "R1"), "R1 stays where it was").toEqual(objectOf(doc, "R1"))
  })

  it("R once turns R2 onto its diagonal, clear of R1, on the nearest free spot (45°)", () => {
    const doc = user()
    const landed = pressR(doc, R2, 1)
    expect.soft(landed.refused, "turned, not refused").toBeUndefined()
    expect.soft(objectOf(landed.doc, "R2").rotation, "on its diagonal").toBe(45)
    expectStandsClear(landed.doc, R2, "R")
    expectNearest(doc, turnedSelection(doc, R2, 1, GRID), landed.doc, R2, "R")
  })

  it("⇧R twice turns it the other way, clear of R1, on the nearest free spot", () => {
    const doc = user()
    const landed = pressR(doc, R2, 2, -1)
    expect.soft(landed.refused, "turned, not refused").toBeUndefined()
    expect.soft(objectOf(landed.doc, "R2").rotation, "upright the other way").toBe(270)
    expectStandsClear(landed.doc, R2, "⇧R ⇧R")
    expectNearest(doc, turnedSelection(doc, R2, -2, GRID), landed.doc, R2, "⇧R ⇧R")
  })

  it("R then ⇧R gives the very part back, where it was", () => {
    const doc = user()
    const run = new TurnRun(doc, wiringFor(doc), R2)
    run.turned(1, newId)
    run.turned(1, newId)
    run.turned(-1, newId)
    expect.soft(objectOf(run.turned(-1, newId).doc, "R2"), "back home").toEqual(objectOf(doc, "R2"))
  })

  it("a part turned where there is room turns exactly where it stands, as before", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 8)])
    for (const presses of [1, 2])
      expect.soft(objectOf(pressR(doc, R2, presses).doc, "R2"), `${presses} presses`).toEqual(objectOf(turnedSelection(doc, R2, presses, GRID), "R2"))
  })

  it("the wires into the turned part are routed again to its new place and the nets stay as they were", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 1), resistor("R3", 10, 1)], [seg(at(4, 2), at(10, 2))])
    const before = partition(doc)
    const landed = pressR(doc, R2, 2)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expectStandsClear(landed.doc, R2, "wired")
    expect.soft(partition(landed.doc), "the same nets").toEqual(before)
    const pin = objectPins(objectOf(landed.doc, "R2"), GRID).find((p) => p.pin.id === "2")!.point
    expect.soft(landed.doc.wires.some((s) => (s.a.x === pin.x && s.a.y === pin.y) || (s.b.x === pin.x && s.b.y === pin.y)), "a wire ends on R2's pin 2 where it is now").toBe(true)
  })

  it("X mirrors a part whose body would fall on its neighbour onto the nearest free spot", () => {
    const doc = docOf([resistor("R1", -1, 0, 90), part("SW1", "pushbutton", 0, 0, 90)])
    const SW1 = new Set(["SW1"])
    expect.soft(placementCheck(sceneOf(doc), [objectOf(doc, "SW1")])(0, 0), "set up: the button stands beside R1, allowed").toBe(false)
    const inPlace = flipSelection(doc, SW1, "horizontal", GRID)
    expect.soft(placementCheck(sceneOf(inPlace), [objectOf(inPlace, "SW1")])(0, 0), "set up: mirrored where it stands, its body falls on R1").toBe(true)
    const landed = mirrorOf(doc, SW1, "horizontal")
    expect.soft(landed.refused, "mirrored").toBeUndefined()
    expect.soft(objectOf(landed.doc, "SW1").mirror, "mirrored").toBe(true)
    expectStandsClear(landed.doc, SW1, "X")
    expectNearest(doc, inPlace, landed.doc, SW1, "X")
  })

  it("Y mirrors a part whose body would fall on its neighbour onto the nearest free spot", () => {
    const doc = docOf([part("SW1", "pushbutton", 0, 0), resistor("R1", 0, 1)])
    const SW1 = new Set(["SW1"])
    expect.soft(placementCheck(sceneOf(doc), [objectOf(doc, "SW1")])(0, 0), "set up: the button sits on R1's row, allowed").toBe(false)
    const inPlace = flipSelection(doc, SW1, "vertical", GRID)
    expect.soft(placementCheck(sceneOf(inPlace), [objectOf(inPlace, "SW1")])(0, 0), "set up: mirrored where it stands, its body falls on R1").toBe(true)
    const landed = mirrorOf(doc, SW1, "vertical")
    expect.soft(landed.refused, "mirrored").toBeUndefined()
    expectStandsClear(landed.doc, SW1, "Y")
    expectNearest(doc, inPlace, landed.doc, SW1, "Y")
  })

  it("a selection of several parts turns as one block onto the nearest spot where every part is clear, keeping its own shape", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 1), resistor("R3", 4, 1)])
    const block = new Set(["R2", "R3"])
    const inPlace = turnedSelection(doc, block, 2, GRID)
    expect.soft(placementCheck(sceneOf(inPlace), chosen(inPlace, block))(0, 0), "set up: turned where it stands, the block lands on R1").toBe(true)
    const landed = pressR(doc, block, 2)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expectStandsClear(landed.doc, block, "the block")
    expectNearest(doc, inPlace, landed.doc, block, "the block")
    const r2 = objectOf(landed.doc, "R2")
    const r3 = objectOf(landed.doc, "R3")
    const pins = (o: PlacedObject) => objectPins(o, GRID).map((p) => `${p.point.x},${p.point.y}`)
    expect.soft(pins(r2).filter((p) => pins(r3).includes(p)).length, "R2 and R3 still meet pin to pin").toBe(1)
  })

  it("a part butted pin to pin and turned end for end keeps its place and its contact: a pin may land where the part already touched", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 4, 0)])
    const landed = pressR(doc, R2, 4)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expect.soft(objectOf(landed.doc, "R2"), "a half turn where it stands").toEqual(objectOf(turnedSelection(doc, R2, 4, GRID), "R2"))
    expect.soft(partition(landed.doc).find((net) => net.includes("R1:2")), "R1 still touches R2, now by R2's other end").toContain("R2:2")
  })

  it("the wires inside a turned block keep their drawn shape, turned and carried with the block to its free spot", () => {
    const wires = () => [seg(at(4, 2), at(5, 2)), seg(at(5, 2), at(5, 4)), seg(at(5, 4), at(6, 4))]
    const block = new Set(["R2", "R3"])
    const open = docOf([resistor("R2", 0, 1), resistor("R3", 6, 3)], wires())
    const doc = docOf([resistor("R1", 4, -1), resistor("R2", 0, 1), resistor("R3", 6, 3)], wires())
    expect.soft(placementCheck(sceneOf(doc), [objectOf(doc, "R1")])(0, 0), "set up: R1 stands clear of the block").toBe(false)
    const free = pressR(open, block, 2)
    const landed = pressR(doc, block, 2)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expectStandsClear(landed.doc, block, "the wired block")
    const shift = { x: objectOf(landed.doc, "R2").x - objectOf(free.doc, "R2").x, y: objectOf(landed.doc, "R2").y - objectOf(free.doc, "R2").y }
    expect.soft(shift.x !== 0 || shift.y !== 0, "set up: the block had to move off R1").toBe(true)
    const shape = (ws: readonly WireSegment[], d: Point) => ws.map((s) => [s.a.x + d.x, s.a.y + d.y, s.b.x + d.x, s.b.y + d.y].join(",")).sort()
    expect.soft(shape(landed.doc.wires, { x: 0, y: 0 }), "the same wires, bend for bend, as the block turned in the open, moved by the landing").toEqual(shape(free.doc.wires, shift))
  })

  it("the wires inside a mirrored block keep their drawn shape, mirrored and carried with the block to its free spot", () => {
    const wires = () => [seg(at(4, 2), at(5, 2)), seg(at(5, 2), at(5, 4)), seg(at(5, 4), at(6, 4))]
    const block = new Set(["R2", "R3"])
    const open = docOf([resistor("R2", 0, 1), resistor("R3", 6, 3)], wires())
    const doc = docOf([resistor("R2", 0, 1), resistor("R3", 6, 3), resistor("R4", 6, 1)], wires())
    expect.soft(placementCheck(sceneOf(doc), [objectOf(doc, "R4")])(0, 0), "set up: R4 stands clear of the block").toBe(false)
    const free = flippedWithWires(open, wiringFor(open), block, "horizontal", newId)
    const landed = flippedWithWires(doc, wiringFor(doc), block, "horizontal", newId)
    expect.soft(landed.refused, "mirrored").toBeUndefined()
    expectStandsClear(landed.doc, block, "the mirrored block")
    const shift = { x: objectOf(landed.doc, "R2").x - objectOf(free.doc, "R2").x, y: objectOf(landed.doc, "R2").y - objectOf(free.doc, "R2").y }
    expect.soft(shift.x !== 0 || shift.y !== 0, "set up: the block had to move off R4").toBe(true)
    const shape = (ws: readonly WireSegment[], d: Point) => ws.map((s) => [s.a.x + d.x, s.a.y + d.y, s.b.x + d.x, s.b.y + d.y].join(",")).sort()
    expect.soft(shape(landed.doc.wires, { x: 0, y: 0 }), "the same wires, bend for bend, as the block mirrored in the open, moved by the landing").toEqual(shape(free.doc.wires, shift))
  })

  it("the reach grows with what is turned: a lone resistor's box side plus two cells, a block's by the block's box", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 1), resistor("R3", 4, 1), resistor("R4", 8, 1)])
    expect.soft(turnReach([objectOf(doc, "R2")], GRID), "a 4 × 2 resistor: 4 + 2").toBe(6)
    expect.soft(turnReach(chosen(turnedSelection(doc, R2, 2, GRID), R2), GRID), "upright, 2 × 4: still 6").toBe(6)
    expect.soft(turnReach(chosen(doc, new Set(["R2", "R3", "R4"])), GRID), "three in a row, 12 × 2: 12 + 2").toBe(14)
  })

  it("a long block turned upright across a row lands past the row, further than a small part's reach", () => {
    const row = [resistor("A1", 0, 0), resistor("A2", 4, 0), resistor("A3", 8, 0), resistor("A4", 12, 0)]
    const block = new Set(["R2", "R3", "R4", "R5"])
    const doc = docOf([...row, resistor("R2", 0, 1), resistor("R3", 4, 1), resistor("R4", 8, 1), resistor("R5", 12, 1)])
    const inPlace = turnedSelection(doc, block, 2, GRID)
    expect.soft(placementCheck(sceneOf(inPlace), chosen(inPlace, block))(0, 0), "set up: upright where it stands, the block crosses the row").toBe(true)
    const landed = pressR(doc, block, 2)
    expect.soft(landed.refused, "turned, not refused").toBeUndefined()
    expectStandsClear(landed.doc, block, "the long block")
    expectNearest(doc, inPlace, landed.doc, block, "the long block")
    const moved = Math.hypot(objectOf(landed.doc, "R2").x - objectOf(inPlace, "R2").x, objectOf(landed.doc, "R2").y - objectOf(inPlace, "R2").y) / GRID
    expect.soft(moved, "set up: the free spot is more than a lone resistor's reach away").toBeGreaterThan(6)
  })

  it("a part with no free spot within reach is not turned at all, and says why", () => {
    const rows: PlacedObject[] = []
    for (let y = -10; y <= 11; y++) for (let x = -12; x <= 12; x += 4) if (!(x === 0 && y === 1)) rows.push(resistor(`F${x},${y}`, x, y))
    const doc = docOf([...rows, resistor("R2", 0, 1)])
    for (const presses of [1, 2]) expect.soft(turnReach(chosen(turnedSelection(doc, R2, presses, GRID), R2), GRID), `set up: the bank reaches further than a turn of ${presses} presses may move R2`).toBeLessThan(8)
    expect.soft(placementCheck(sceneOf(doc), [objectOf(doc, "R2")])(0, 0), "set up: R2 sits in a packed bank of resistors, allowed").toBe(false)
    for (const [what, landed] of [
      ["R", pressR(doc, R2, 1)],
      ["R R", pressR(doc, R2, 2)],
      ["⇧R", pressR(doc, R2, 1, -1)],
      ["Alt+R", turnedAlone(doc, R2, 1)],
    ] as const) {
      expect.soft(landed.refused, `${what}: refused`).toBeDefined()
      expect.soft(landed.crowded, `${what}: refused for want of room`).toBe(true)
      expect.soft(objectOf(landed.doc, "R2"), `${what}: R2 left exactly as it was`).toEqual(objectOf(doc, "R2"))
    }
  })

  it("turned or mirrored alone (Alt), the wires do not follow but the part still lands on a free spot", () => {
    const doc = user()
    const turned = turnedAlone(doc, R2, 1)
    expect.soft(turned.refused, "turned").toBeUndefined()
    expectStandsClear(turned.doc, R2, "Alt+R")
    expectNearest(doc, turnedSelection(doc, R2, 1, GRID), turned.doc, R2, "Alt+R")
    const button = docOf([part("SW1", "pushbutton", 0, 0), resistor("R1", 0, 1)])
    const SW1 = new Set(["SW1"])
    const mirrored = flippedAlone(button, SW1, "vertical")
    expect.soft(mirrored.refused, "mirrored").toBeUndefined()
    expectStandsClear(mirrored.doc, SW1, "Alt+Y")
    expectNearest(button, flipSelection(button, SW1, "vertical", GRID), mirrored.doc, SW1, "Alt+Y")
  })
})

const routesOf = (wires: readonly WireSegment[]) => wires.map((w) => ({ id: w.id, pts: [w.a, w.b], owner: [] }))
const onSegment = (p: Point, { a, b }: WireSegment) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) === 0 && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)
const pinsOnWires = (objects: readonly PlacedObject[], wires: readonly WireSegment[]) => objects.flatMap((o) => objectPins(o, GRID).filter((p) => wires.some((w) => onSegment(p.point, w))).map((p) => `${o.id}:${p.pin.id}`))

describe("a part turned in place lands clear of other nets' wires too (the user, 2026-11-13, of the right-hand picture: «Вот это хорошо»)", () => {
  const D1 = new Set(["D1"])

  function expectClearOfWires(before: Schematic, after: Schematic, what: string) {
    const turned = chosen(after, D1)
    expect.soft(wireCheck({ objects: after.objects, routes: routesOf(before.wires), grid: GRID }, turned, false)(0, 0), `${what}: the body lies across no wire`).toBe(false)
    expect.soft(pinsOnWires(turned, before.wires), `${what}: no pin on a wire`).toEqual([])
    expect.soft(after.wires, `${what}: the other net's wire is left as it was`).toEqual(before.wires)
    const inPlace = turnedSelection(before, D1, 2, GRID)
    const moved = chosen(inPlace, D1)
    const landed = objectOf(after, "D1")
    const shift = { x: (landed.x - moved[0].x) / GRID, y: (landed.y - moved[0].y) / GRID }
    const squared = shift.x ** 2 + shift.y ** 2
    expect.soft(squared, `${what}: moved, since in place it lies across the wire`).toBeGreaterThan(0)
    const scene = sceneOf(inPlace)
    const bodies = placementCheck(scene, moved)
    const contacts = contactCheck(scene, moved)
    const acrossWire = wireCheck({ objects: inPlace.objects, routes: routesOf(before.wires), grid: GRID }, moved, false)
    const pinOnWire = (dx: number, dy: number) => pinsOnWires(moved.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy })), before.wires).length > 0
    const reach = turnReach(moved, GRID)
    const nearer: [number, number][] = []
    for (let dx = -reach; dx <= reach; dx++)
      for (let dy = -reach; dy <= reach; dy++)
        if (dx * dx + dy * dy < squared && !bodies(c(dx), c(dy)) && !contacts(c(dx), c(dy)) && !acrossWire(c(dx), c(dy)) && !pinOnWire(c(dx), c(dy))) nearer.push([dx, dy])
    expect.soft(nearer, `${what}: no free spot nearer than (${shift.x}, ${shift.y})`).toEqual([])
  }

  it("an LED above a wire between R3 and R4, turned upright with R R, stands a cell up, clear of the wire, not across it", () => {
    const doc = docOf([resistor("R3", 0, 11), resistor("R4", 20, 11), part("D1", "led", 10, 10)], [seg(at(4, 12), at(20, 12))])
    const inPlace = turnedSelection(doc, D1, 2, GRID)
    expect.soft(wireCheck({ objects: inPlace.objects, routes: routesOf(doc.wires), grid: GRID }, chosen(inPlace, D1), false)(0, 0), "set up: upright where it stands, it lies across the wire").toBe(true)
    const landed = pressR(doc, D1, 2)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expect.soft(objectOf(landed.doc, "D1").rotation, "upright").toBe(90)
    expectClearOfWires(doc, landed.doc, "R R")
    expect.soft(partition(landed.doc), "R3 and R4 still on their own net, the LED on none").toEqual(partition(doc))
  })

  it("a diagonal wire is judged exactly: the LED turned upright across it moves clear of it", () => {
    const doc = docOf([part("D1", "led", 10, 10)], [seg(at(4, 20), at(20, 4))])
    const inPlace = turnedSelection(doc, D1, 2, GRID)
    expect.soft(wireCheck({ objects: inPlace.objects, routes: routesOf(doc.wires), grid: GRID }, chosen(inPlace, D1), false)(0, 0), "set up: upright where it stands, its body lies across the diagonal").toBe(true)
    expect.soft(pinsOnWires(chosen(doc, D1), doc.wires), "set up: no pin on the diagonal to start with").toEqual([])
    const landed = pressR(doc, D1, 2)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expectClearOfWires(doc, landed.doc, "across the diagonal")
  })
})

describe("a turn that puts the part's pins back on the points they held changes only the part (the user, 2026-11-13: «если резисторы соединены и мы поворачиваем, то провод не появляется, просто поворот и всё»)", () => {
  const R2 = new Set(["R2"])
  const shorted = (doc: Schematic, id: string) => partition(doc).some((net) => net.includes(`${id}:1`) && net.includes(`${id}:2`))

  function expectOnlyTurned(doc: Schematic, landed: Landed, what: string, rotation: number) {
    expect.soft(landed.refused, `${what}: done`).toBeUndefined()
    const r2 = objectOf(landed.doc, "R2")
    expect.soft([r2.x, r2.y, r2.rotation ?? 0, !!r2.mirror], `${what}: R2 turned where it stood`).toEqual([objectOf(doc, "R2").x, objectOf(doc, "R2").y, rotation, false])
    expect.soft(landed.doc.wires, `${what}: the wires exactly as they were, no new segment`).toEqual(doc.wires)
    expect.soft(shorted(landed.doc, "R2"), `${what}: R2's two pins are not joined to each other`).toBe(false)
  }

  it("R1 and R2 butted pin to pin: a half turn of R2 lays no wire, and R1 now meets R2's pin 2", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 4, 0)])
    const landed = pressR(doc, R2, 4)
    expectOnlyTurned(doc, landed, "butted", 180)
    expect.soft(partition(landed.doc), "the nets as the geometry says").toEqual([["R1:2", "R2:2"]])
  })

  it("R1 and R2 joined by a short wire, R2 wired on to R5: a half turn of R2 keeps every wire, and each now meets the other pin", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 6, 0), resistor("R5", 14, 0)], [seg(at(4, 1), at(6, 1)), seg(at(10, 1), at(14, 1))])
    const landed = pressR(doc, R2, 4)
    expectOnlyTurned(doc, landed, "wired", 180)
    expect.soft(partition(landed.doc), "the nets as the geometry says").toEqual([["R1:2", "R2:2"], ["R2:1", "R5:1"]])
  })

  it("an LED, whose ends are not interchangeable, still carries each wire with its own pin on a half turn (design.md §13.17)", () => {
    const doc = docOf([resistor("R1", 0, 0), part("D1", "led", 6, 0)], [seg(at(4, 1), at(6, 1))])
    const landed = pressR(doc, new Set(["D1"]), 4)
    expect.soft(landed.refused, "turned").toBeUndefined()
    expect.soft(partition(landed.doc), "the anode still on R1").toEqual([["D1:1", "R1:2"]])
  })

  it("⇧R four times is the same half turn the other way", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 6, 0)], [seg(at(4, 1), at(6, 1))])
    expectOnlyTurned(doc, pressR(doc, R2, 4, -1), "⇧R", 180)
  })
})

describe("a turn never freezes the editor while it looks for room", () => {
  const nowhere = { doc: docOf([]), shift: { x: 0, y: 0 } }

  it("tries the nearest places whatever they cost, then stops laying wires once the time is up", () => {
    let clock = 0
    let laid = 0
    const rejects = withinTime(() => (laid++, (clock += 100), true), () => clock)
    for (let k = 0; k < 500; k++) expect(rejects(nowhere)).toBe(true)
    expect(laid).toBe(48)
  })

  it("goes on past them while the search is quick, so a small drawing still finds a far place", () => {
    let laid = 0
    const rejects = withinTime(() => ++laid < 400, () => 0)
    expect(Array.from({ length: 400 }, () => rejects(nowhere)).indexOf(false)).toBe(399)
  })

  it("answers on the drawing that took 65 seconds, and leaves it whole when there is no room near", () => {
    const doc = longSearch.doc as unknown as Schematic
    const started = performance.now()
    const landed = pressR(doc, new Set(longSearch.ids), 1)
    expect(performance.now() - started).toBeLessThan(15_000)
    expect(landed.crowded || landed.doc !== doc, "turned, or said that there is no room").toBeTruthy()
    if (landed.crowded) expect(landed.doc).toBe(doc)
    expect(partition(landed.doc)).toEqual(partition(doc))
  })
})
