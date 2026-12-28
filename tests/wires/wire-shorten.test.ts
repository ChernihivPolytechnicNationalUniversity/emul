import { assert, describe, expect, it } from "vitest"
import { GRID, type Point } from "@/schematic/geometry"
import type { Schematic } from "@/schematic/types"
import { backAlong, cutBack, drawEndAt, drawnTo, isRefusal, pointerAt, previewOf, withCorner, type DrawEnd, type Drawing } from "@/schematic/wire-draw"
import { pinsOf, type Wiring } from "@/schematic/wire-edits"
import { danglingEnds, junctionsOf } from "@/schematic/wires/graph"
import { at, begin, docOf, newId, partition, path, resistor, seg, viewOf, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations, sortedPoints } from "../lib/wire-reference"

const c = (v: number) => v * GRID
const field = (p: Point): DrawEnd => ({ kind: "field", at: p })
const towards = (d: Drawing, ...points: Point[]) => points.reduce(pointerAt, d)

function drawing(doc: Schematic, from: Point) {
  const wiring = wiringFor(doc)
  return { wiring, d: begin(wiring, from) }
}


function committed(doc: Schematic, wiring: Wiring, d: Drawing, target: DrawEnd): Schematic {
  const result = drawnTo(doc, wiring, d, target, newId)
  if (isRefusal(result)) throw new Error(`refused: ${result.refused} at (${result.at.x / GRID}, ${result.at.y / GRID})`)
  return result
}

const hookedOnR1 = () => docOf([resistor("R1", 0, 0)], path(at(4, 1), at(10, 1), at(10, 5)))

describe("drawing back along a wire from its open end", () => {
  it("cuts the wire at the pointer while the press is held", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const held = pointerAt(d, at(10, 3))
    expect.soft(previewOf(doc, wiring, held).points, "the pending wire is the cut point alone").toEqual([at(10, 3)])
    const cut = cutBack(wiring, held)
    expect.soft(cut && geometryOf(cut.removed), "the leg the end is on is taken off").toEqual(geometryOf([seg(at(10, 1), at(10, 5))]))
    expect.soft(cut?.kept && geometryOf([cut.kept]), "and what is left of it stays").toEqual(geometryOf([seg(at(10, 1), at(10, 3))]))
  })

  it("leaves the wire open at the cut on release, on Enter and on a double click", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const after = committed(doc, wiring, towards(d, at(10, 4), at(10, 3)), drawEndAt(wiring, at(10, 3)))
    expect.soft(geometryOf(after.wires), "two cells shorter").toEqual(geometryOf(path(at(4, 1), at(10, 1), at(10, 3))))
    expect.soft(danglingEnds(viewOf(after)), "the end hangs at the cut").toEqual([at(10, 3)])
    expect.soft(normalFormViolations(after.wires, pinsOf(after.objects)), "normal form").toEqual([])
    expect.soft(geometryOf(committed(doc, wiring, pointerAt(d, at(10, 3)), field(at(10, 3))).wires), "Enter or a double click: the same").toEqual(geometryOf(after.wires))
  })

  it("takes a bend with it", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const back = towards(d, at(10, 4), at(10, 3), at(10, 2), at(10, 1), at(9, 1), at(8, 1))
    expect.soft(previewOf(doc, wiring, back).points, "nothing drawn beyond the cut").toEqual([at(8, 1)])
    const after = committed(doc, wiring, back, drawEndAt(wiring, at(8, 1)))
    expect.soft(geometryOf(after.wires), "one straight wire out of R1").toEqual(geometryOf([seg(at(4, 1), at(8, 1))]))
    expect.soft(danglingEnds(viewOf(after)), "its end where the pointer was").toEqual([at(8, 1)])
  })

  it("shows exactly the cut that the release commits", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const back = towards(d, at(10, 3), at(10, 1), at(8, 1))
    const cut = cutBack(wiring, back)!
    const removed = new Set(cut.removed.map((s) => s.id))
    const shown = [...doc.wires.filter((s) => !removed.has(s.id)), ...(cut.kept ? [cut.kept] : [])]
    expect.soft(geometryOf(shown), "the field during the gesture").toEqual(geometryOf(committed(doc, wiring, back, drawEndAt(wiring, at(8, 1))).wires))
  })

  it("goes on from the cut when the pointer turns away", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const turned = towards(d, at(10, 4), at(10, 3), at(11, 3), at(12, 3))
    expect.soft(previewOf(doc, wiring, turned).points, "the pending wire leaves from the cut").toEqual([at(10, 3), at(12, 3)])
    const after = committed(doc, wiring, turned, field(at(12, 3)))
    expect.soft(geometryOf(after.wires), "the stub below the cut is gone, the new leg leaves from it").toEqual(geometryOf(path(at(4, 1), at(10, 1), at(10, 3), at(12, 3))))
    expect.soft(danglingEnds(viewOf(after)), "one open end, where the pointer finished").toEqual([at(12, 3)])
  })

  it("gives the wire back when the pointer comes forward again, and extends it past the end", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const restored = towards(d, at(10, 3), at(10, 4), at(10, 5))
    expect.soft(cutBack(wiring, restored), "nothing cut").toBeNull()
    expect.soft(previewOf(doc, wiring, restored).points, "the pending wire is the open end alone").toEqual([at(10, 5)])
    const after = committed(doc, wiring, towards(restored, at(10, 6), at(10, 7)), field(at(10, 7)))
    expect.soft(geometryOf(after.wires), "two cells longer, straight on").toEqual(geometryOf(path(at(4, 1), at(10, 1), at(10, 7))))
  })

  it("removes the wire when it reaches the pin the wire leaves", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const gone = towards(d, at(10, 3), at(10, 1), at(7, 1), at(4, 1))
    const cut = cutBack(wiring, gone)
    expect.soft(cut && geometryOf(cut.removed), "every leg taken off").toEqual(geometryOf(doc.wires))
    expect.soft(cut?.kept, "nothing left").toBeNull()
    const after = committed(doc, wiring, gone, drawEndAt(wiring, at(4, 1)))
    expect.soft(after.wires, "no wire").toEqual([])
  })

  it("removes a branch with its dot and leaves the spine whole", () => {
    const doc = docOf([resistor("R2", 0, 0), resistor("R3", 12, 0)], [seg(at(4, 1), at(12, 1)), seg(at(8, 1), at(8, 4))])
    expect.soft(sortedPoints(junctionsOf(viewOf(doc))), "a dot at the branch before").toEqual([at(8, 1)])
    const { wiring, d } = drawing(doc, at(8, 4))
    const after = committed(doc, wiring, towards(d, at(8, 3), at(8, 2), at(8, 1)), drawEndAt(wiring, at(8, 1)))
    expect.soft(geometryOf(after.wires), "the spine alone, whole").toEqual(geometryOf([seg(at(4, 1), at(12, 1))]))
    expect.soft(junctionsOf(viewOf(after)), "no dot").toEqual([])
    expect.soft(partition(after), "R2 and R3 still one net").toEqual([["R2:2", "R3:1"]])
  })

  it("stops at the branch point and never eats the spine", () => {
    const doc = docOf([resistor("R2", 0, 0), resistor("R3", 12, 0)], [seg(at(4, 1), at(12, 1)), seg(at(8, 1), at(8, 4))])
    const { wiring, d } = drawing(doc, at(8, 4))
    const past = towards(d, at(8, 3), at(8, 2), at(8, 1), at(10, 1))
    const cut = cutBack(wiring, past)
    expect.soft(cut && geometryOf(cut.removed), "only the branch is taken off").toEqual(geometryOf([seg(at(8, 1), at(8, 4))]))
    const after = committed(doc, wiring, past, field(at(10, 1)))
    expect.soft(geometryOf(after.wires), "the spine whole").toEqual(geometryOf([seg(at(4, 1), at(12, 1))]))
    expect.soft(partition(after), "R2 and R3 still one net").toEqual([["R2:2", "R3:1"]])
  })

  it("ends as a T on another wire that crosses the cut, and clear of it one cell further", () => {
    const crossing = seg(at(7, 3), at(13, 3))
    const doc = docOf([resistor("R1", 0, 0)], [...path(at(4, 1), at(10, 1), at(10, 5)), crossing])
    const { wiring, d } = drawing(doc, at(10, 5))
    const onIt = pointerAt(d, at(10, 3))
    expect.soft(previewOf(doc, wiring, onIt).refused, "the preview is not refused there").toBeNull()
    const tee = [...path(at(4, 1), at(10, 1), at(10, 3)), seg(at(7, 3), at(10, 3)), seg(at(10, 3), at(13, 3))]
    for (const [how, target] of [["a click on the other wire", drawEndAt(wiring, at(10, 3))], ["Enter there", field(at(10, 3))]] as const) {
      const joined = drawnTo(doc, wiring, onIt, target, newId)
      assert(!isRefusal(joined), `${how}: laid`)
      expect.soft(geometryOf(joined.wires), `${how}: the wire ends on the other one, which is split there`).toEqual(geometryOf(tee))
      expect.soft(junctionsOf(viewOf(joined)), `${how}: a dot at the T`).toEqual([at(10, 3)])
      expect.soft(sortedPoints(danglingEnds(viewOf(joined))), `${how}: only the other wire's two ends stay open`).toEqual(sortedPoints([at(7, 3), at(13, 3)]))
      const left = joined.wires.find((s) => geometryOf([s])[0] === geometryOf([seg(at(7, 3), at(10, 3))])[0])
      expect.soft(left && viewOf(joined).netOfSegment(left.id), `${how}: the other wire is on R1's net now`).toBe(viewOf(joined).netOfPin("R1:2"))
      expect.soft(normalFormViolations(joined.wires, pinsOf(joined.objects)), `${how}: in normal form`).toEqual([])
    }
    const below = pointerAt(d, at(10, 4))
    expect.soft(previewOf(doc, wiring, below).refused, "a cell before it is fine").toBeNull()
    const beyond = committed(doc, wiring, towards(d, at(10, 4), at(10, 3), at(10, 2)), drawEndAt(wiring, at(10, 2)))
    expect.soft(geometryOf(beyond.wires), "and a cell past it the wire is cut clear of the crossing, which stays whole").toEqual(geometryOf([...path(at(4, 1), at(10, 1), at(10, 2)), crossing]))
    expect.soft(sortedPoints(danglingEnds(viewOf(beyond))), "nothing joined: the crossing's two open ends and the cut one").toEqual(sortedPoints([at(7, 3), at(13, 3), at(10, 2)]))
    expect.soft(junctionsOf(viewOf(beyond)), "no dot").toEqual([])
  })

  it("cuts nothing behind a corner already fixed", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const cornered = withCorner(doc, wiring, pointerAt(d, at(13, 5)), at(13, 5))
    if (isRefusal(cornered)) throw new Error(cornered.refused)
    const back = pointerAt(cornered, at(10, 3))
    expect.soft(cutBack(wiring, back), "nothing cut").toBeNull()
    expect.soft(previewOf(doc, wiring, back).points[0], "the pending wire still starts at the open end").toEqual(at(10, 5))
  })

  it("cuts nothing when the drawing started on a pin or inside a wire", () => {
    const doc = hookedOnR1()
    const fromPin = drawing(doc, at(4, 1))
    expect.soft(cutBack(fromPin.wiring, pointerAt(fromPin.d, at(7, 1))), "from R1's pin").toBeNull()
    const fromWire = drawing(doc, at(7, 1))
    expect.soft(cutBack(fromWire.wiring, pointerAt(fromWire.d, at(9, 1))), "from the wire's interior").toBeNull()
  })

  it("keeps the colour of the piece that is left", () => {
    const doc = docOf([resistor("R1", 0, 0)], [seg(at(4, 1), at(10, 1), "red"), seg(at(10, 1), at(10, 5), "red")])
    const { wiring, d } = drawing(doc, at(10, 5))
    const after = committed(doc, wiring, pointerAt(d, at(10, 3)), field(at(10, 3)))
    expect.soft(geometryOf(after.wires), "red to the cut").toEqual(geometryOf([seg(at(4, 1), at(10, 1), "red"), seg(at(10, 1), at(10, 3), "red")]))
  })

  it("holds to the wire within its reach and lets go beyond it", () => {
    const doc = hookedOnR1()
    const { d } = drawing(doc, at(10, 5))
    expect.soft(backAlong(d, { x: c(10) + 5, y: c(3) + 7 }, 10), "beside the upright leg").toEqual(at(10, 3))
    expect.soft(backAlong(d, { x: c(7) + 8, y: c(1) - 4 }, 10), "above the level leg").toEqual(at(7, 1))
    expect.soft(backAlong(d, { x: c(10) + 11, y: c(3) }, 10), "out of reach").toBeNull()
    expect.soft(backAlong(d, { x: c(10), y: c(5) + 9 }, 10), "just past the open end, within reach of it").toEqual(at(10, 5))
    expect.soft(backAlong(d, { x: c(10), y: c(5) + 11 }, 10), "farther past the open end: drawing on, not back").toBeNull()
  })

  it("has no reach with a corner fixed or when started on a pin", () => {
    const doc = hookedOnR1()
    const { wiring, d } = drawing(doc, at(10, 5))
    const cornered = withCorner(doc, wiring, pointerAt(d, at(13, 5)), at(13, 5))
    if (isRefusal(cornered)) throw new Error(cornered.refused)
    expect.soft(backAlong(cornered, at(10, 3), 10), "a corner fixed").toBeNull()
    expect.soft(backAlong(drawing(doc, at(4, 1)).d, at(7, 1), 10), "started on R1's pin").toBeNull()
  })
})
