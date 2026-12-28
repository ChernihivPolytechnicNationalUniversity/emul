import { describe, expect, it } from "vitest"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { bendsOf, chained, dragConflictMarks, refusedStretches, trimmedAtBends, type Stretch } from "@/schematic/conflict-marks"
import { GRID, type Point } from "@/schematic/geometry"
import { placementCheck, placementClashes } from "@/schematic/placement"
import { PartDrag } from "@/schematic/rubber-band"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { drawEndAt, isRefusal, pointerAt, previewOf, startDrawing, type DrawRefusal } from "@/schematic/wire-draw"
import { inNormalForm, wiringOf } from "@/schematic/wire-edits"
import type { DragConflict, DragFrame, DragPiece } from "@/schematic/wires/drag"
import { WireGraph } from "@/schematic/wires/graph"
import type { WireSegment } from "@/schematic/wires/segment"
import { bandGlow, bandOf } from "@/components/field/rubber-band-layer"
import { PendingWireLayer, PinTurnLayer } from "@/components/field/WireLayer"

const at = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const by = (x: number, y: number) => [x * GRID, y * GRID] as const
const resistor = (id: string, x: number, y: number, rotation?: 90): PlacedObject => ({ id, def: "resistor", x: x * GRID, y: y * GRID, props: { ref: id }, ...(rotation && { rotation }) })
const ground = (id: string, x: number, y: number): PlacedObject => ({ id, def: "ground", x: x * GRID, y: y * GRID, props: { ref: id } })
const wire = (id: string, a: Point, b: Point, color?: WireSegment["color"]): WireSegment => ({ id, a, b, ...(color && { color }) })
const docOf = (objects: PlacedObject[], wires: WireSegment[] = []): Schematic => inNormalForm({ objects, wires, parts: {} })
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const piece = (id: string, a: Point, b: Point): DragPiece => ({ id, a, b, kind: "moved", net: "n1" })
const frameOf = (pieces: DragPiece[], conflicts: DragConflict[], pins: (readonly [string, Point])[] = [], blocked = conflicts.length > 0): DragFrame => ({ pieces, replaced: new Set(), pins: new Map(pins), blocked, conflicts, reroutes: [], joins: [] })
const conflict = (reason: DragConflict["reason"], where: Point, rest: Partial<DragConflict> = {}): DragConflict => ({ at: where, reason, nets: ["n1", "n2"], ...rest })
const sorted = (stretches: readonly Stretch[]) => stretches.map((s) => s.map((p) => [p.x / GRID, p.y / GRID])).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
const refusal = (refused: DrawRefusal["refused"], where: Point, leg?: number): DrawRefusal => ({ refused, at: where, nets: [], ...(leg !== undefined && { leg }) })

describe("conflict marks of a drag", () => {
  const p = piece("p", at(2, 5), at(8, 5))
  const q = piece("q", at(8, 5), at(8, 9))
  const r = piece("r", at(8, 9), at(12, 9))

  it("mark a piece whole when it runs along a wire, over a pin or through a body", () => {
    for (const reason of ["along", "over", "body"] as const) {
      const marks = dragConflictMarks(frameOf([p, q, r], [conflict(reason, at(9, 9), { piece: "r" })]))
      expect.soft(sorted(marks.stretches), `${reason}: only r`).toEqual([[[8, 9], [12, 9]]])
      expect.soft([...marks.parts], `${reason}: no part`).toEqual([])
    }
  })

  it("mark the part when its body lands on a wire that stands still", () => {
    const marks = dragConflictMarks(frameOf([p, q], [conflict("body", at(20, 20), { piece: "standing", part: "R2" })]))
    expect.soft([...marks.parts], "the part").toEqual(["R2"])
    expect.soft(marks.stretches, "no piece").toEqual([])
  })

  it("mark the piece, not the part named beside it, when a carried wire meets a body", () => {
    const marks = dragConflictMarks(frameOf([p, q], [conflict("body", at(20, 20), { piece: "q", part: "R2" })]))
    expect.soft(sorted(marks.stretches), "q").toEqual([[[8, 5], [8, 9]]])
    expect.soft([...marks.parts], "not the part").toEqual([])
  })

  it("mark one cell at the end that touches another net, or all of a shorter piece", () => {
    expect.soft(sorted(dragConflictMarks(frameOf([p, q], [conflict("end", at(2, 5), { piece: "p" })])).stretches), "from a").toEqual([[[2, 5], [3, 5]]])
    expect.soft(sorted(dragConflictMarks(frameOf([p, q], [conflict("end", at(8, 5), { piece: "p" })])).stretches), "from b").toEqual([[[8, 5], [7, 5]]])
    const short = piece("s", at(4, 4), at(4, 4.5))
    expect.soft(sorted(dragConflictMarks(frameOf([short], [conflict("end", at(4, 4), { piece: "s" })])).stretches), "half a cell: all of it").toEqual([[[4, 4], [4, 4.5]]])
    expect.soft(dragConflictMarks(frameOf([p], [conflict("end", at(5, 5), { piece: "p" })]), new Set()).stretches, "a point that is not its end marks nothing of it, and the fallback marks the band").toEqual([[p.a, p.b]])
  })

  it("add nothing at the end of a piece already marked whole", () => {
    const marks = dragConflictMarks(frameOf([p, q], [conflict("along", at(3, 5), { piece: "p" }), conflict("end", at(2, 5), { piece: "p" })]))
    expect.soft(sorted(marks.stretches), "p once, whole").toEqual([[[2, 5], [8, 5]]])
  })

  it("show the same conflict once", () => {
    const marks = dragConflictMarks(frameOf([p, q], [conflict("along", at(3, 5), { piece: "p" }), conflict("over", at(4, 5), { piece: "p" })]))
    expect.soft(marks.stretches.length, "one").toBe(1)
  })

  it("mark the part whose pin lands on another net", () => {
    const marks = dragConflictMarks(frameOf([p], [conflict("pin", at(2, 5), { pin: "R7:2" })]))
    expect.soft([...marks.parts], "R7").toEqual(["R7"])
    expect.soft(marks.stretches, "no piece").toEqual([])
  })

  it("mark a cell of every piece and every part that meet at a crossing", () => {
    const marks = dragConflictMarks(frameOf([p, q, r], [conflict("crossing", at(8, 5))], [["R1:1", at(8, 5)], ["R2:1", at(12, 9)]]))
    expect.soft(sorted(marks.stretches), "a cell of p and of q at (8, 5)").toEqual([[[8, 5], [7, 5]], [[8, 5], [8, 6]]])
    expect.soft([...marks.parts], "R1 only").toEqual(["R1"])
  })

  it("mark parts that collide, and no piece", () => {
    const marks = dragConflictMarks(frameOf([p], [], [], true), new Set(["R3", "R4"]))
    expect.soft([...marks.parts].sort(), "both").toEqual(["R3", "R4"])
    expect.soft(marks.stretches, "no piece").toEqual([])
  })

  it("mark the whole band when a refusal names nothing in it, and nothing when all is clear", () => {
    expect.soft(sorted(dragConflictMarks(frameOf([p, q], [conflict("along", at(3, 5), { piece: "gone" })])).stretches), "the band").toEqual([[[2, 5], [8, 5]], [[8, 5], [8, 9]]])
    expect.soft(dragConflictMarks(frameOf([p, q], [], [], false)), "clean").toEqual({ stretches: [], parts: new Set() })
  })

  it("reach as far as the grid they are given", () => {
    expect.soft(sorted(dragConflictMarks(frameOf([p], [conflict("end", at(2, 5), { piece: "p" })]), undefined, 2 * GRID).stretches), "two cells").toEqual([[[2, 5], [4, 5]]])
  })
})

describe("conflict marks on a real drag", () => {
  it("glow on the carried wire that lies along another, not on the rest", () => {
    const doc = docOf([resistor("R1", 10, 10), resistor("R2", 20, 10), resistor("R5", 32, 14)], [wire("w1", at(14, 11), at(20, 11)), wire("w3", at(24, 11), at(28, 11)), wire("w2", at(25, 15), at(32, 15), "blue")])
    const wiring = wiringFor(doc)
    const drag = new PartDrag(doc, wiring, { objects: new Set(["R2"]) })
    const frame = drag.frame(...by(0, 4))
    expect.soft(frame.blocked, "blocked").toBe(true)
    const marks = dragConflictMarks(frame)
    expect.soft(sorted(marks.stretches), "the free wire, moved down to lie on w2").toEqual([[[24, 15], [28, 15]]])
    expect.soft([...marks.parts], "R2 itself is clear").toEqual([])
    const look = { runOf: (s: string) => wiring.runBySegment.get(s), colorOfRun: () => "black" as const, colorOfNet: () => "black" as const, sheet: wiring.sheet }
    expect.soft(bandGlow(frame, bandOf(frame, look).wires, GRID).length, "one glowing path in the band").toBe(1)
    const clean = drag.frame(...by(0, -3))
    expect.soft([clean.blocked, bandGlow(clean, bandOf(clean, look).wires, GRID)], "a clean offset glows nowhere").toEqual([false, []])
  })

  it("glow on the part whose body lands on a wire", () => {
    const doc = docOf([resistor("R1", 10, 10), resistor("R2", 20, 10), resistor("R6", 21, 19, 90)], [wire("w1", at(14, 11), at(20, 11)), wire("w4", at(22, 13), at(22, 19), "blue")])
    const drag = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R2"]) })
    const frame = drag.frame(...by(0, 5))
    expect.soft(frame.blocked, "blocked").toBe(true)
    const marks = dragConflictMarks(frame)
    expect.soft([...marks.parts], "R2").toEqual(["R2"])
    expect.soft(marks.stretches, "no band piece").toEqual([])
  })

  it("name the part that lands on another, wherever the placement check refuses", () => {
    const objects = [resistor("R1", 10, 10), resistor("R2", 20, 10), resistor("R3", 14, 16, 90)]
    const scene = { objects, routes: [], grid: GRID }
    const r2 = objects.filter((o) => o.id === "R2")
    const both = objects.filter((o) => o.id !== "R3")
    expect.soft([...placementClashes(scene, r2)(...by(-7, 7))], "R2 on R3").toEqual(["R2"])
    expect.soft([...placementClashes(scene, r2)(...by(0, -4))], "clear").toEqual([])
    expect.soft([...placementClashes(scene, both)(...by(-7, 7))], "of R1 and R2, only R2 lands on R3").toEqual(["R2"])
    expect.soft([...placementClashes(scene, both)(...by(-6, 6))], "R1 lands on nothing; R2 on R3").toEqual(["R2"])
    const check = placementCheck(scene, both)
    const clashes = placementClashes(scene, both)
    for (let dx = -10; dx <= 2; dx++) for (let dy = -2; dy <= 10; dy++) expect.soft(clashes(...by(dx, dy)).size > 0, `(${dx}, ${dy})`).toBe(check(...by(dx, dy)))
  })

  it("are worked out once for one place, and again for another", () => {
    const objects = [resistor("R2", 20, 10), resistor("R3", 14, 16, 90)]
    const clashes = placementClashes({ objects, routes: [], grid: GRID }, objects.slice(0, 1))
    const first = clashes(...by(-7, 7))
    expect.soft(clashes(...by(-7, 7)), "the same set").toBe(first)
    expect.soft(clashes(...by(0, 0)).size, "clear at home").toBe(0)
    expect.soft(clashes(...by(-7, 7)).size, "and on R3 again").toBe(1)
  })
})

function drawn(doc: Schematic, from: Point, ...moves: Point[]) {
  const wiring = wiringFor(doc)
  const started = startDrawing(wiring, drawEndAt(wiring, from))
  if (isRefusal(started)) throw new Error(`refused at the start: ${started.refused}`)
  const d = moves.reduce(pointerAt, started)
  return previewOf(doc, wiring, d)
}

describe("conflict marks of a drawn wire", () => {
  const path = [at(0, 0), at(6, 0), at(6, 4), at(10, 4)]

  it("mark the leg that is refused", () => {
    for (const leg of [0, 1, 2]) expect.soft(refusedStretches(path, refusal("body", at(50, 50), leg)), `leg ${leg}`).toEqual([[path[leg], path[leg + 1]]])
  })

  it("mark a cell either side of a refused corner", () => {
    expect.soft(sorted(refusedStretches(path, refusal("corner", at(6, 0)))), "the elbow").toEqual([[[5, 0], [6, 0], [6, 1]]])
  })

  it("mark the last cell before a refused end", () => {
    expect.soft(sorted(refusedStretches(path, refusal("crossing", at(10, 4)))), "the end").toEqual([[[9, 4], [10, 4]]])
    expect.soft(sorted(refusedStretches(path, refusal("socket", at(0, 0)))), "the start").toEqual([[[0, 0], [1, 0]]])
  })

  it("mark a cell either way of a refusal inside a leg", () => {
    expect.soft(sorted(refusedStretches(path, refusal("socket", at(6, 2)))), "mid-leg").toEqual([[[6, 1], [6, 2], [6, 3]]])
  })

  it("stop at the end of a leg shorter than a cell", () => {
    const short = [at(0, 0), at(0.5, 0), at(0.5, 3)]
    expect.soft(sorted(refusedStretches(short, refusal("corner", at(0.5, 0)))), "half a cell back").toEqual([[[0, 0], [0.5, 0], [0.5, 1]]])
  })

  it("mark the whole wire when the refusal is not on it", () => {
    expect.soft(refusedStretches(path, refusal("corner", at(3, 3))), "off the path").toEqual([path])
    expect.soft(refusedStretches(path, refusal("along", at(3, 0), 7)), "a leg past the end").toEqual([path])
    expect.soft(refusedStretches(path, refusal("along", at(3, 0), -1)), "a negative leg").toEqual([path])
  })

  it("mark nothing when nothing is refused or drawn", () => {
    expect.soft(refusedStretches(path, null), "allowed").toEqual([])
    expect.soft(refusedStretches(path, refusal("nothing", at(0, 0))), "nothing").toEqual([])
    expect.soft(refusedStretches([at(1, 1)], refusal("crossing", at(1, 1))), "a point").toEqual([])
  })

  it("mark only the leg that runs through a ground's bar", () => {
    const preview = drawn(docOf([ground("G1", 10, 10)]), at(7, 7), at(7, 11), at(15, 11))
    expect.soft(preview.refused?.refused, "through the ground's body").toBe("body")
    expect.soft(preview.points, "the L").toEqual([at(7, 7), at(7, 11), at(15, 11)])
    expect.soft(refusedStretches(preview.points, preview.refused), "the lying leg").toEqual([[at(7, 11), at(15, 11)]])
  })

  it("mark the first leg when it runs along another wire", () => {
    const preview = drawn(docOf([], [wire("other", at(9, 7), at(12, 7))]), at(7, 7), at(15, 7), at(15, 11))
    expect.soft(preview.refused?.refused, "along").toBe("along")
    expect.soft(refusedStretches(preview.points, preview.refused), "the first leg").toEqual([[at(7, 7), at(15, 7)]])
  })

  it("mark the elbow on another part's pin", () => {
    const preview = drawn(docOf([resistor("R9", 14, 3, 90)]), at(7, 7), at(15, 7), at(15, 11))
    expect.soft(preview.refused?.refused, "the corner on R9's pin").toBe("corner")
    expect.soft(sorted(refusedStretches(preview.points, preview.refused)), "a cell either side of (15, 7)").toEqual([[[14, 7], [15, 7], [15, 8]]])
  })
})

describe("conflict glow", () => {
  it("joins the stretches that meet end to end, but not three at one point", () => {
    expect.soft(chained([[at(0, 0), at(4, 0)], [at(4, 4), at(4, 0)]]), "an L").toEqual([[at(0, 0), at(4, 0), at(4, 4)]])
    expect.soft(chained([[at(4, 0), at(4, 4)], [at(4, 0), at(0, 0)]]), "joined at the first one's start").toEqual([[at(0, 0), at(4, 0), at(4, 4)]])
    const tee = chained([[at(0, 0), at(4, 0)], [at(4, 0), at(8, 0)], [at(4, 0), at(4, 4)]])
    expect.soft(tee.length, "a T stays three lines").toBe(3)
    expect.soft(chained([[at(0, 0), at(4, 0)], [at(0, 0), at(4, 0)], [at(4, 0), at(0, 0)]]), "the same stretch thrice is one").toEqual([[at(0, 0), at(4, 0)]])
    expect.soft(chained([[at(1, 1), at(1, 1)]]), "a stretch of no length draws nothing").toEqual([])
  })

  it("stops short of a rounded bend, by its radius or half the stretch", () => {
    const bend = (p: Point) => p.x === at(4, 0).x && p.y === 0
    expect.soft(trimmedAtBends([at(0, 0), at(4, 0)], bend, 6), "the bend end").toEqual([at(0, 0), { x: at(4, 0).x - 6, y: 0 }])
    expect.soft(trimmedAtBends([at(4, 0), at(0, 0)], bend, 6), "either way round").toEqual([{ x: at(4, 0).x - 6, y: 0 }, at(0, 0)])
    expect.soft(trimmedAtBends([at(3.75, 0), at(4, 0)], bend, 6), "a quarter cell: halfway").toEqual([at(3.75, 0), { x: at(3.875, 0).x, y: 0 }])
    expect.soft(trimmedAtBends([at(0, 0), at(2, 0)], bend, 6), "no bend at either end").toEqual([at(0, 0), at(2, 0)])
    const both = (p: Point) => p.y === 0
    expect.soft(trimmedAtBends([at(0, 0), at(4, 0)], both, 6), "both ends").toEqual([{ x: 6, y: 0 }, { x: at(4, 0).x - 6, y: 0 }])
    expect.soft(trimmedAtBends([{ x: 0, y: 0 }, { x: 6, y: 0 }], both, 6), "a quarter cell bent at both ends: each end halfway, measured on the untrimmed stretch").toEqual([{ x: 3, y: 0 }, { x: 3, y: 0 }])
  })

  it("takes for a bend only an inner point where the line turns", () => {
    const isBend = bendsOf([[at(0, 0), at(2, 0), at(4, 0), at(4, 3)]])
    expect.soft([at(0, 0), at(2, 0), at(4, 0), at(4, 3)].map(isBend), "only (4, 0)").toEqual([false, false, true, false])
  })
})

describe("conflict glow of the wire being drawn", () => {
  const html = (part: "route" | "glow", conflict?: readonly Stretch[]) =>
    renderToStaticMarkup(
      React.createElement(PendingWireLayer, {
        pending: { points: [at(7, 7), at(7, 11), at(15, 11)], corners: [], color: "blue", refused: !!conflict, landing: false, conflict },
        grid: GRID,
        scale: 2,
        part,
      }),
    )
  const lying = [[at(7, 11), at(15, 11)]]

  it("lies under the refused leg, in a layer of its own", () => {
    const glow = html("glow", lying)
    expect.soft(glow, "the glow group").toContain('data-slot="pending-wire-glow"')
    expect.soft(glow.match(/stroke="var\(--conflict\)"/g)?.length, "one glowing path").toBe(1)
    expect.soft(glow, "the glow sized for this zoom").toContain("--conflict-px:0.5px")
  })

  it("leaves the wire its own colour, and cuts the gap without painting over the glow", () => {
    const route = html("route", lying)
    expect.soft(route, "the wire's colour").toContain("var(--wire-blue)")
    expect.soft(route, "no red").not.toContain("--destructive")
    expect.soft(route, "the glow is not in the route").not.toContain("var(--conflict)")
    expect.soft(route, "the casing is the pending cut the wire layer masks with").toContain('id="pending-wire-cut"')
    expect.soft(route.match(/stroke="black"/g)?.length, "one casing, black, in the defs").toBe(1)
    expect.soft(route, "nothing in the background colour").not.toContain("var(--background)")
  })

  it("is not there when nothing is refused", () => {
    expect.soft(html("glow"), "nothing in the glow layer").toBe("")
    expect.soft(html("route"), "the cut").toContain('id="pending-wire-cut"')
    expect.soft(html("route"), "nothing in the background colour").not.toContain("var(--background)")
  })

  it("cuts away the patches on the parts' leads where it lies", () => {
    const layer = (conflict?: readonly Stretch[]) => renderToStaticMarkup(React.createElement(PinTurnLayer, { corners: [], scale: 2, grid: GRID, conflict }))
    const plain = layer()
    expect.soft(plain, "a host for the band's patches").toContain("data-band-patches")
    expect.soft(plain, "no mask without a glow").not.toContain("mask=")
    expect.soft(plain, "and no patch of its own: a laid wire's turn cuts the part's lead instead").not.toContain("var(--background)")
    const glowing = layer([[at(5, 9), at(9, 9)]])
    expect.soft(glowing, "the patches are masked").toContain('mask="url(#pin-turn-glow-cut)"')
    expect.soft(glowing.match(/<mask [^>]*id="pin-turn-glow-cut"/g)?.length, "by the glow's cut").toBe(1)
  })
})
