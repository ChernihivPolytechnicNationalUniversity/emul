import { describe, expect, it } from "vitest"
import { checked } from "@/schematic/checker"
import { examples } from "@/schematic/examples"
import { GRID, objectPins, objectRect, type Point } from "@/schematic/geometry"
import { footprint, freeSpot } from "@/schematic/placement"
import { getDef } from "@/schematic/registry"
import { flippedWithWires, PartDrag, SegmentDrag, TurnRun } from "@/schematic/rubber-band"
import type { Schematic } from "@/schematic/types"
import { pasteLanding } from "@/schematic/use-schematic"
import { laysClear } from "@/schematic/wire-draw"
import { pinsOf } from "@/schematic/wire-edits"
import { at, docOf, newId, part, partition, path, resistor, seg, wiringFor } from "../lib/wire-bench"
import { normalFormViolations } from "../lib/wire-reference"

const c = (v: number) => v * GRID
const sceneOf = (doc: Schematic) => ({ objects: doc.objects, routes: wiringFor(doc).routes, grid: GRID })
const throughBodies = (doc: Schematic) => checked(doc).filter((f) => f.kind === "wire-through-body").map((f) => f.text)
const crosses = (p: Point, q: Point, r: { x: number; y: number; w: number; h: number }) => {
  const [x0, x1, y0, y1] = [r.x + 0.5, r.x + r.w - 0.5, r.y + 0.5, r.y + r.h - 0.5]
  return p.y === q.y
    ? p.y > y0 && p.y < y1 && Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1
    : p.x === q.x && p.x > x0 && p.x < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1
}
const runsOver = (p: Point, q: Point, t: Point) =>
  (p.y === q.y && t.y === p.y && t.x > Math.min(p.x, q.x) && t.x < Math.max(p.x, q.x)) || (p.x === q.x && t.x === p.x && t.y > Math.min(p.y, q.y) && t.y < Math.max(p.y, q.y))

describe("a wire clear of every part's body", () => {
  it("moves a part added onto a wire that would cross its body", () => {
    const doc = docOf([], [seg(at(10, -3), at(10, 4))])
    const r = resistor("R2", 8, 0)
    const spot = freeSpot(sceneOf(doc), [r])
    expect.soft(spot.x !== 0 || spot.y !== 0, "moved off the wire").toBe(true)
    expect.soft(throughBodies(docOf([{ ...r, x: r.x + spot.x, y: r.y + spot.y }], doc.wires)), "no wire through it").toEqual([])
  })

  it("moves a part whose pin lands on a wire that runs on under its body", () => {
    const doc = docOf([], [seg(at(8, -3), at(8, 1)), seg(at(8, 1), at(11, 1))])
    expect.soft(throughBodies(docOf([resistor("R9", 20, 20)], doc.wires)), "set up").toEqual([])
    const spot = freeSpot(sceneOf(doc), [resistor("R2", 8, 0)])
    expect.soft(spot.x !== 0 || spot.y !== 0, "the wire from its left pin would run under its body").toBe(true)
  })

  it("moves a dragged part off a wire its body would cover", () => {
    const doc = docOf([resistor("R2", 8, 0), resistor("R9", 30, 30)], [seg(at(14, -3), at(14, 4))])
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R2"]) }).landed(c(4), 0, newId)
    expect.soft(landed.at.x === c(4) && landed.at.y === 0, "not where the wire is").toBe(false)
    expect.soft(throughBodies(landed.doc), "no wire through a body").toEqual([])
  })

  it("holds for the wires a dragged part pulls past another body", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R3", 12, 0), resistor("R2", 6, 3)], [seg(at(4, 1), at(12, 1))])
    expect.soft(throughBodies(doc), "set up").toEqual([])
    for (const [dx, dy] of [[0, 3], [0, 4], [1, 3], [-1, 3]]) {
      const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R1"]) }).landed(c(dx), c(dy), newId)
      expect.soft(throughBodies(landed.doc), `R1 dragged by (${dx}, ${dy})`).toEqual([])
    }
  })

  it("holds for a dragged segment", () => {
    const doc = docOf([resistor("R2", 5, 2)], [seg(at(0, 6), at(14, 6))])
    const segment = doc.wires[0].id
    const landed = new SegmentDrag(doc, wiringFor(doc), segment).landed(0, c(-3), newId)
    expect.soft(throughBodies(landed.doc), "no wire through R2").toEqual([])
  })

  it("holds for a pasted wire", () => {
    const doc = docOf([resistor("R2", 8, 0)])
    const clip = { objects: [], wires: [seg(at(10, -3), at(10, 4))], parts: {} }
    const wiring = wiringFor(doc)
    const shifted = (p: Point) => clip.wires.map((s) => ({ a: { x: s.a.x + p.x, y: s.a.y + p.y }, b: { x: s.b.x + p.x, y: s.b.y + p.y } }))
    const landing = pasteLanding(sceneOf(doc), clip, { x: 0, y: 0 }, (_, p) => laysClear(wiring, shifted(p), doc))
    const placed = docOf(doc.objects, shifted(landing.at).map((s) => seg(s.a, s.b)))
    expect(throughBodies(placed)).toEqual([])
  })

  // ГОСТ 2.701-84: lines do not pass through symbols
  it("holds for a chip mirrored or turned while a way round exists", () => {
    const doc = docOf(
      [part("U1", "ne555", 0, 0), part("V1", "supply", 6, -6), part("G1", "ground", 3, 11), resistor("R1", 12, 4), resistor("R2", -4, -1, 90)],
      [seg(at(7, -4), at(7, 1)), ...path(at(4, 1), at(4, -1), at(7, -1)), seg(at(4, 9), at(4, 11)), seg(at(9, 5), at(12, 5)), ...path(at(1, 5), at(-1, 5), at(-1, 7), at(1, 7)), seg(at(1, 3), at(-3, 3))],
    )
    const wiring = wiringFor(doc)
    for (const [how, done] of [["mirrored", flippedWithWires(doc, wiring, new Set(["U1"]), "horizontal", newId)], ["turned", new TurnRun(doc, wiring, new Set(["U1"])).turned(1, newId)]] as const) {
      expect.soft(done.refused, how).toBeUndefined()
      const body = footprint(done.doc.objects.find((o) => o.id === "U1")!, GRID)!.box
      const through = done.doc.wires.filter((s) => Math.max(s.a.x, s.b.x) > body.x && Math.min(s.a.x, s.b.x) < body.x + body.w && Math.max(s.a.y, s.b.y) > body.y && Math.min(s.a.y, s.b.y) < body.y + body.h)
      expect.soft(through.map((s) => [s.a.x / GRID, s.a.y / GRID, s.b.x / GRID, s.b.y / GRID]), `${how}: no piece through the 555's drawn body`).toEqual([])
      expect.soft(partition(done.doc), `${how}: the same nets`).toEqual(partition(doc))
      expect.soft(normalFormViolations(done.doc.wires, pinsOf(done.doc.objects)), `${how}: normal form`).toEqual([])
    }
  })

  it("holds in every example, where no wire crosses a part or runs over a pin of another net", () => {
    const issues: string[] = []
    for (const { id, build } of examples) {
      const doc = build(GRID)
      const { runs, nets } = wiringFor(doc)
      for (const run of runs) {
        const net = nets.netOfWire(run.id)
        const ends = [run.points[0], run.points.at(-1)!]
        const own = new Set([...pinsOf(doc.objects).filter((q) => ends.some((p) => p.x === q.at.x && p.y === q.at.y)).map((q) => q.key), ...(net === undefined ? [] : nets.pinsOf(net))].map((key) => key.split(":")[0]))
        for (const o of doc.objects) {
          if (own.has(o.id) || (o.rotation ?? 0) % 90) continue
          const name = o.props?.ref ?? o.id
          if (run.points.some((p, i) => i > 0 && crosses(run.points[i - 1], p, objectRect(o, GRID)))) issues.push(`${id}: ${run.id} crosses ${name}`)
          if (getDef(o.def)?.pinsAreSockets) continue
          for (const pin of objectPins(o, GRID)) if (nets.netOfPin(pin.key) !== net && run.points.some((p, i) => i > 0 && runsOver(run.points[i - 1], p, pin.point))) issues.push(`${id}: ${run.id} runs over ${name}.${pin.pin.id}`)
        }
      }
    }
    expect(issues).toEqual([])
  })
})
