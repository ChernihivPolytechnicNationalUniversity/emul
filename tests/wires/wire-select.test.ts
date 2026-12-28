import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { SegmentDrag, TurnRun } from "@/schematic/rubber-band"
import type { Schematic } from "@/schematic/types"
import { removed, wiringOf } from "@/schematic/wire-edits"
import { carriedSelection, chainOf, inRect, pressesGoOn, segmentNearest } from "@/schematic/wire-select"
import { WireGraph } from "@/schematic/wires/graph"
import { at, docOf, part, resistor, seg, wiringFor } from "../lib/wire-bench"

const c = (v: number) => v * GRID
const sorted = (ids: Iterable<string>) => [...ids].sort()

function bent() {
  return docOf([resistor("R1", 0, 0), resistor("R2", 12, 6)], [seg(at(4, 1), at(8, 1), "red"), seg(at(8, 1), at(8, 7), "blue"), seg(at(8, 7), at(12, 7), "blue")])
}

const threeLegs = (): Schematic => ({
  objects: [resistor("R1", 4, 6), part("C1", "capacitor-polarized", 14, 9)],
  wires: [
    { id: "a", a: at(8, 7), b: at(12, 7) },
    { id: "b", a: at(12, 7), b: at(12, 10) },
    { id: "c", a: at(12, 10), b: at(14, 10) },
  ],
  parts: {},
})

describe("selecting wires", () => {
  it("picks the one segment under the pointer at a click", () => {
    const doc = bent()
    const wiring = wiringFor(doc)
    const middle = doc.wires.find((s) => s.a.x === s.b.x)!
    const run = wiring.runBySegment.get(middle.id)!
    expect.soft(segmentNearest(run, { x: c(8) + 3, y: c(4) }), "the upright piece").toBe(middle.id)
  })

  it("picks the whole run at a double click, across a change of colour", () => {
    const doc = bent()
    const wiring = wiringFor(doc)
    expect.soft([...chainOf(wiring, doc.wires[0].id)].sort(), "the red piece and the two blue ones").toEqual(doc.wires.map((s) => s.id).sort())
  })

  it("stops a run at a branch and at a pin where two wires end", () => {
    const doc = docOf([resistor("R2", 0, 0), resistor("R3", 12, 0), resistor("R1", 7, 4, 90)], [seg(at(4, 1), at(12, 1)), seg(at(8, 4), at(8, 1))])
    const wiring = wiringFor(doc)
    const left = doc.wires.find((s) => Math.min(s.a.x, s.b.x) === c(4))!
    expect.soft(chainOf(wiring, left.id), "only the piece from R2's pin to the T").toEqual([left.id])

    const through = docOf([resistor("R1", 0, 0), resistor("R2", 8, 0), resistor("R3", 3, 3, 90)], [seg(at(4, 3), at(4, 1)), seg(at(4, 1), at(8, 1))])
    const upright = through.wires.find((s) => s.a.x === s.b.x)!
    expect.soft(chainOf(wiringFor(through), upright.id), "only the piece up to R1's pin").toEqual([upright.id])
  })

  it("takes with the marquee every wire it touches and only the parts wholly inside", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 12, 0)], [seg(at(4, 1), at(8, 1)), seg(at(8, 1), at(8, 5)), seg(at(8, 5), at(12, 5)), seg(at(12, 5), at(12, 1))])
    const picked = inRect(doc, { x: c(-1), y: c(-1), w: c(10), h: c(4) })
    expect.soft(picked.objects, "R1, wholly inside").toEqual(["R1"])
    expect.soft(picked.wires, "the piece inside and the one leaving the box, which it touches").toEqual([doc.wires[0].id, doc.wires[1].id])
    const thin = inRect(doc, { x: c(7.5), y: c(2), w: c(1), h: c(1) })
    expect.soft(thin.wires, "a small box across the upright piece takes it").toEqual([doc.wires[1].id])
    expect.soft(thin.objects, "and no part").toEqual([])
    const half = inRect(doc, { x: c(-1), y: c(-1), w: c(3), h: c(4) })
    expect.soft(half.objects, "half of R1's body in the box: R1 is not taken").toEqual([])
  })

  it("stays on both halves when an undo brings back a branch that cuts the wire", () => {
    const branched: Schematic = {
      objects: [],
      wires: [
        { id: "q", a: at(0, 0), b: at(5, 0) },
        { id: "w", a: at(5, 0), b: at(10, 0) },
        { id: "arm", a: at(5, 0), b: at(5, 3) },
      ],
      parts: {},
    }
    const graph = new WireGraph()
    const withArm = wiringOf(graph, branched)
    const merged = removed(branched, new Set(), new Set(["arm"]))
    const withoutArm = wiringOf(graph, merged)
    expect.soft(withoutArm.runs.map((run) => run.segments.length), "deleting the arm leaves one straight wire").toEqual([1])
    const clicked = new Set(withoutArm.runs[0].segments.map((s) => s.id))
    const undone = carriedSelection(clicked, withoutArm, wiringOf(graph, branched))
    expect.soft(sorted(undone), "undone, both halves of the wire that was selected are selected, the arm is not").toEqual(["q", "w"])
    expect.soft(sorted(carriedSelection(new Set(["q", "w"]), withArm, withoutArm)), "and redone, the merged wire is selected").toEqual(sorted(clicked))
  })

  it("stays on the slanted wire picked when a whole drawing of them moves", () => {
    const slants = (dx: number): Schematic => ({ objects: [], wires: [{ id: "picked", a: at(dx, 0), b: at(dx + 4, 4) }, { id: "other", a: at(dx, 6), b: at(dx + 8, 8) }], parts: {} })
    expect([...carriedSelection(new Set(["picked"]), wiringFor(slants(0)), wiringFor(slants(1)))]).toEqual(["picked"])
  })

  it("keeps exactly the selected segments of a wire selected in part", () => {
    const doc = threeLegs()
    const graph = new WireGraph()
    const before = wiringOf(graph, doc)
    const landed = new SegmentDrag(doc, before, "a").landed(0, -2 * GRID)
    const after = wiringOf(graph, landed.doc)
    const carried = carriedSelection(new Set(["c"]), before, after)
    expect.soft(sorted(carried), "only the run into C1, which the drag left where it was").toEqual(["c"])
  })

  it("goes on with one run of R presses although each gives the wire new segments", () => {
    const doc = threeLegs()
    const graph = new WireGraph()
    const before = wiringOf(graph, doc)
    const wires = new Set(["a", "b", "c"])
    const run = new TurnRun(doc, before, new Set(), undefined, wires)
    const landed = run.turned(1)
    const after = wiringOf(graph, landed.doc)
    const now = carriedSelection(wires, before, after)
    expect.soft(now.size > wires.size, "the turn laid new segments into the selected wire").toBe(true)
    const last = { objects: "", wires, of: before, doc: landed.doc }
    expect.soft(pressesGoOn(last, "", now, landed.doc, after), "the next press goes on with the same run").toBe(true)
    expect.soft(pressesGoOn(last, "", new Set(["a"]), landed.doc, after), "a selection changed by hand starts a new run").toBe(false)
    expect.soft(pressesGoOn(last, "", now, doc, after), "so does any other document").toBe(false)
    expect.soft(pressesGoOn(last, "R1", now, landed.doc, after), "and other parts").toBe(false)
  })
})
