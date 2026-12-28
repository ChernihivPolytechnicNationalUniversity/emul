import { describe, expect, it } from "vitest"
import { holdsPan } from "@/components/field/use-viewport"
import { labelFor, KEYMAP } from "@/lib/keymap"
import { matchesAny, type KeyPress } from "@/lib/keys"
import { checked } from "@/schematic/checker"
import { GRID, objectPins, type Point } from "@/schematic/geometry"
import { junctionAt, NOT_ON_THE_LATTICE } from "@/schematic/junction-tool"
import { wirePins } from "@/schematic/migrate-wires"
import { flippedWithWires, PartDrag, SegmentDrag, TurnRun } from "@/schematic/rubber-band"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { pastedInto } from "@/schematic/use-schematic"
import {
  backAlong,
  DEFAULT_LINE_MODE,
  drawEndAt,
  drawnTo,
  flipPosture,
  isRefusal,
  lineModeTag,
  nextLineMode,
  pointerAt,
  previewOf,
  startDrawing,
  withCorner,
  withLineMode,
  withoutCorner,
  type DrawEnd,
  type Drawing,
  type LineMode,
} from "@/schematic/wire-draw"
import { clipOf, inNormalForm, wiringOf, type Wiring } from "@/schematic/wire-edits"
import { danglingEnds, junctionsOf, pinPartition, WireGraph, wireNets } from "@/schematic/wires/graph"
import { latticePointNear, type WireSegment } from "@/schematic/wires/segment"
import { diagonalNormalFormViolations } from "../lib/diagonal-reference"
import { counter, geometryOf, sortedPoints } from "../lib/wire-reference"

const c = (v: number) => v * GRID
const at = (x: number, y: number): Point => ({ x: c(x), y: c(y) })
const resistor = (id: string, x: number, y: number, rotation?: 90): PlacedObject => ({ id, def: "resistor", x: c(x), y: c(y), props: { ref: id }, ...(rotation && { rotation }) })
let serial = 0
const seg = (a: Point, b: Point): WireSegment => ({ id: `s${++serial}`, a, b })
const docOf = (objects: PlacedObject[], wires: WireSegment[] = []): Schematic => inNormalForm({ objects, wires, parts: {} })
const wiringFor = (doc: Schematic): Wiring => wiringOf(new WireGraph(), doc)
const viewOf = (doc: Schematic) => wireNets(doc.wires, wirePins(doc.objects))
const partition = (doc: Schematic) => pinPartition(viewOf(doc))
const normalForm = (doc: Schematic) => diagonalNormalFormViolations(doc.wires, wirePins(doc.objects))
const field = (p: Point): DrawEnd => ({ kind: "field", at: p })
const newId = counter("d")
const pinOf = (doc: Schematic, id: string, pin: string) => objectPins(doc.objects.find((o) => o.id === id)!, GRID).find((p) => p.pin.id === pin)!.point

function drawing(doc: Schematic, from: Point, mode?: LineMode): { wiring: Wiring; d: Drawing } {
  const wiring = wiringFor(doc)
  const started = startDrawing(wiring, drawEndAt(wiring, from))
  if (isRefusal(started)) throw new Error(`the drawing could not start at (${from.x / GRID}, ${from.y / GRID}): ${started.refused}`)
  return { wiring, d: mode ? withLineMode(started, mode) : started }
}

const press = (key: string, code: string, shiftKey = false): KeyPress => ({ key, code, shiftKey, ctrlKey: false, metaKey: false, altKey: false })

describe("diagonal line mode", () => {
  it("goes from 90° to 45° to any angle and back, starting at 90°", () => {
    expect.soft(DEFAULT_LINE_MODE, "the default").toBe("90")
    expect.soft(nextLineMode("90"), "from 90°").toBe("45")
    expect.soft(nextLineMode("45"), "from 45°").toBe("any")
    expect.soft(nextLineMode("any"), "from any angle, back to the start").toBe("90")
  })

  it("is Shift+Space, with a tag beside the pointer", () => {
    const { lineMode } = KEYMAP
    expect.soft(!!matchesAny(press(" ", "Space", true), lineMode), "Shift+Space").toBe(true)
    expect.soft(!!matchesAny(press(" ", "Space"), lineMode), "Space alone").toBe(false)
    expect.soft(!!matchesAny(press("Shift", "ShiftLeft", true), lineMode), "Shift alone").toBe(false)
    expect.soft(labelFor(lineMode, "windows")).toBe("Shift+Space")
    expect.soft((["90", "45", "any"] as const).map(lineModeTag)).toEqual(["90°", "45°", "∠"])
  })

  it("leaves the pan to Space alone", () => {
    const key = (shiftKey: boolean) => ({ code: "Space", repeat: false, shiftKey, defaultPrevented: false })
    expect.soft(holdsPan(key(false)), "Space").toBe(true)
    expect.soft(holdsPan(key(true)), "Shift+Space").toBe(false)
  })

  it("is 90° in a drawing given none", () => {
    const doc = docOf([resistor("R1", 0, 0)])
    const { wiring, d } = drawing(doc, at(10, 10))
    expect(previewOf(doc, wiring, pointerAt(d, at(15, 12))).points).toEqual([at(10, 10), at(15, 10), at(15, 12)])
  })
})

describe("diagonal drawing", () => {
  const doc = () => docOf([resistor("R1", 0, 0)])
  const lay = (mode: LineMode, to: Point, flipped = false) => {
    const scene = doc()
    const { wiring, d } = drawing(scene, at(10, 10), mode)
    const aimed = pointerAt(d, to)
    return previewOf(scene, wiring, flipped ? flipPosture(aimed) : aimed).points
  }

  it("lays an L at 90°, and its other corner with /", () => {
    expect.soft(lay("90", at(15, 12)), "across, then down").toEqual([at(10, 10), at(15, 10), at(15, 12)])
    expect.soft(lay("90", at(15, 12), true), "`/`: down, then across").toEqual([at(10, 10), at(10, 12), at(15, 12)])
  })

  it("lays a level or upright leg and a 45° one, in either order", () => {
    expect.soft(lay("45", at(15, 12)), "(5, 2): three across, then 45° down").toEqual([at(10, 10), at(13, 10), at(15, 12)])
    expect.soft(lay("45", at(15, 12), true), "`/`: 45° first, then across").toEqual([at(10, 10), at(12, 12), at(15, 12)])
    expect.soft(lay("45", at(12, 15)), "(2, 5): three down, then 45°").toEqual([at(10, 10), at(10, 13), at(12, 15)])
    expect.soft(lay("45", at(12, 15), true), "`/`: 45° first, then down").toEqual([at(10, 10), at(12, 12), at(12, 15)])
    expect.soft(lay("45", at(5, 8)), "(−5, −2): three back, then 45° up").toEqual([at(10, 10), at(7, 10), at(5, 8)])
    expect.soft(lay("45", at(5, 8), true), "`/`: 45° up first").toEqual([at(10, 10), at(8, 8), at(5, 8)])
  })

  it("lays one leg at 45° when it is straight or exactly diagonal", () => {
    for (const to of [at(13, 13), at(7, 13), at(14, 10), at(10, 6)]) {
      const label = `to (${to.x / GRID}, ${to.y / GRID})`
      expect.soft(lay("45", to), label).toEqual([at(10, 10), to])
      expect.soft(lay("45", to, true), `${label}, flipped`).toEqual([at(10, 10), to])
    }
  })

  it("lays one straight wire at any angle", () => {
    expect.soft(lay("any", at(15, 12)), "(5, 2)").toEqual([at(10, 10), at(15, 12)])
    expect.soft(lay("any", at(15, 12), true), "flipped").toEqual([at(10, 10), at(15, 12)])
    expect.soft(lay("any", at(3, 13)), "(−7, 3)").toEqual([at(10, 10), at(3, 13)])
  })

  it("places both legs with one click, and Backspace takes both back", () => {
    const scene = doc()
    const { wiring, d } = drawing(scene, at(10, 10), "45")
    const aimed = pointerAt(d, at(15, 12))
    const clicked = withCorner(scene, wiring, aimed, at(15, 12))
    if (isRefusal(clicked)) throw new Error(`a click on empty field is refused: ${clicked.refused}`)
    expect.soft(clicked.corners, "the corner and the clicked point").toEqual([at(13, 10), at(15, 12)])
    expect.soft(previewOf(scene, wiring, pointerAt(clicked, at(18, 12))).points, "the next leg leaves the clicked point").toEqual([at(10, 10), at(13, 10), at(15, 12), at(18, 12)])
    const back = withoutCorner(pointerAt(clicked, at(15, 12)))
    expect.soft(back.corners, "Backspace: no corner left").toEqual([])
    expect.soft(previewOf(scene, wiring, back).points, "and the preview as before the click").toEqual(previewOf(scene, wiring, aimed).points)
  })

  it("ends a wire in space at the last clicked point with Enter", () => {
    const scene = doc()
    const { wiring, d } = drawing(scene, at(10, 10), "45")
    const clicked = withCorner(scene, wiring, pointerAt(d, at(15, 12)), at(15, 12))
    if (isRefusal(clicked)) throw new Error(`a click on empty field is refused: ${clicked.refused}`)
    const done = drawnTo(scene, wiring, clicked, field(at(15, 12)), newId)
    if (isRefusal(done)) throw new Error(`refused: ${done.refused}`)
    expect.soft(geometryOf(done.wires), "the orthogonal leg and the 45° leg").toEqual(geometryOf([seg(at(10, 10), at(13, 10)), seg(at(13, 10), at(15, 12))]))
    expect.soft(sortedPoints(danglingEnds(viewOf(done))), "both ends open").toEqual(sortedPoints([at(10, 10), at(15, 12)]))
    expect.soft(normalForm(done), "normal form").toEqual([])
  })

  it("changes its mode in the middle of a wire, for the legs after it", () => {
    const scene = doc()
    const { wiring, d } = drawing(scene, at(10, 10), "90")
    const first = withCorner(scene, wiring, pointerAt(d, at(14, 12)), at(14, 12))
    if (isRefusal(first)) throw new Error(`refused: ${first.refused}`)
    const slanted = withLineMode(first, "any")
    expect.soft(previewOf(scene, wiring, pointerAt(slanted, at(17, 16))).points, "the L kept, then one straight leg").toEqual([at(10, 10), at(14, 10), at(14, 12), at(17, 16)])
    const second = withCorner(scene, wiring, pointerAt(slanted, at(17, 16)), at(17, 16))
    if (isRefusal(second)) throw new Error(`refused: ${second.refused}`)
    const square = withLineMode(second, "90")
    expect.soft(previewOf(scene, wiring, pointerAt(square, at(20, 16))).points, "back to 90°: the slanted leg kept, a level leg after it").toEqual([at(10, 10), at(14, 10), at(14, 12), at(17, 16), at(20, 16)])
  })

  it("never asks the router for a way at 45° or at any angle", () => {
    const scene = docOf([resistor("R1", 0, 0), resistor("R2", 12, 4), resistor("R9", 7, 1, 90)])
    expect.soft(pinOf(scene, "R9", "1"), "set up: R9 stands with its top pin at (8, 1)").toEqual(at(8, 1))
    const wiring = wiringFor(scene)
    const target = drawEndAt(wiring, at(12, 5))
    const any = previewOf(scene, wiring, pointerAt(drawing(scene, at(4, 1), "any").d, at(12, 5)), target)
    expect.soft(any.routed, "any angle: not routed").toBe(false)
    expect.soft(any.points, "the straight leg aimed").toEqual([at(4, 1), at(12, 5)])
    expect.soft(any.refused?.refused, "through R9's body: refused").toBe("body")
    const fortyFive = previewOf(scene, wiring, pointerAt(drawing(scene, at(4, 1), "45").d, at(12, 5)), target)
    expect.soft(fortyFive.routed, "45°: not routed").toBe(false)
    expect.soft(fortyFive.points, "across to (8, 1), then 45°").toEqual([at(4, 1), at(8, 1), at(12, 5)])
    expect.soft(fortyFive.refused?.refused, "its corner on R9's pin: refused").toBe("corner")
  })
})

describe("diagonal laid by hand", () => {
  it("joins two pins by one exact wire", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4)])
    const { wiring, d } = drawing(doc, at(4, 1), "any")
    const done = drawnTo(doc, wiring, pointerAt(d, at(10, 5)), drawEndAt(wiring, at(10, 5)), newId)
    if (isRefusal(done)) throw new Error(`refused: ${done.refused}`)
    expect.soft(geometryOf(done.wires), "one diagonal").toEqual(geometryOf([seg(at(4, 1), at(10, 5))]))
    expect.soft(partition(done), "one net").toEqual([["R1:2", "R2:1"]])
    expect.soft(junctionsOf(viewOf(done)), "no dot").toEqual([])
    expect.soft(normalForm(done), "normal form").toEqual([])
  })
})

describe("diagonal crossing", () => {
  const ids = counter("j")
  const fourWay = (doc: Schematic, point: Point) => {
    const joined = junctionAt(doc, wiringFor(doc), point, ids)
    if ("refused" in joined) throw new Error(`refused: ${joined.refused}`)
    return joined
  }

  it("splits both wires and gets a dot when joined with J at a lattice point", () => {
    const doc = docOf([], [seg(at(0, 0), at(4, 4)), seg(at(0, 2), at(4, 2))])
    const joined = fourWay(doc, at(2, 2))
    expect.soft(geometryOf(joined.wires), "four pieces").toEqual(geometryOf([seg(at(0, 0), at(2, 2)), seg(at(2, 2), at(4, 4)), seg(at(0, 2), at(2, 2)), seg(at(2, 2), at(4, 2))]))
    expect.soft(junctionsOf(viewOf(joined)), "a dot").toEqual([at(2, 2)])
    expect.soft(new Set(joined.wires.map((s) => viewOf(joined).netOfSegment(s.id))).size, "one net").toBe(1)
  })

  it("is joined the same way between two diagonals", () => {
    const doc = docOf([], [seg(at(0, 0), at(4, 4)), seg(at(0, 4), at(4, 0))])
    const joined = fourWay(doc, at(2, 2))
    expect.soft(joined.wires.length, "four pieces").toBe(4)
    expect.soft(junctionsOf(viewOf(joined)), "a dot").toEqual([at(2, 2)])
    expect.soft(new Set(joined.wires.map((s) => viewOf(joined).netOfSegment(s.id))).size, "one net").toBe(1)
  })

  it("is refused between lattice points, in words", () => {
    const doc = docOf([], [seg(at(0, 0), at(2, 1)), seg(at(0, 1), at(1, 0))])
    const crossing = { x: (2 / 3) * GRID, y: (1 / 3) * GRID }
    const refused = junctionAt(doc, wiringFor(doc), crossing, ids)
    expect.soft(refused, "refused where they cross").toEqual({ refused: "off-lattice", at: crossing })
    expect.soft(NOT_ON_THE_LATTICE.title, "its name").toBe("Not on the lattice")
  })

  it("is under the pointer only at a lattice point of both wires", () => {
    const doc = docOf([], [seg(at(0, 0), at(4, 4)), seg(at(0, 2), at(4, 2)), seg(at(10, 0), at(14, 2))])
    const wiring = wiringFor(doc)
    const diagonal = doc.wires.find((s) => s.a.x === c(10) || s.b.x === c(10))!
    expect.soft(drawEndAt(wiring, at(2, 2)).kind, "the crossing").toBe("crossing")
    expect.soft(drawEndAt(wiring, at(12, 1)), "a lattice point inside the lone diagonal").toEqual({ kind: "wire", at: at(12, 1), segment: diagonal.id })
    expect.soft(drawEndAt(wiring, at(14, 2)).kind, "its open end").toBe("end")
  })
})

describe("diagonal branch", () => {
  const REACH = GRID / 2

  it("is taken at the wire's lattice point nearest the press, within half a cell", () => {
    const s = seg(at(0, 0), at(4, 2))
    expect.soft(latticePointNear(s, { x: c(2.1), y: c(0.95) }, REACH), "by (2, 1)").toEqual(at(2, 1))
    expect.soft(latticePointNear(s, { x: c(1), y: c(0.6) }, REACH), "by (1, 0.5), a half cell").toEqual(at(1, 0.5))
    expect.soft(latticePointNear(s, { x: c(0.05), y: c(0.02) }, REACH), "by its end: an end is not inside").toBeNull()
    const sparse = seg(at(0, 0), at(7, 3))
    expect.soft(latticePointNear(sparse, { x: c(1), y: c(3 / 7) }, REACH), "on (0, 0)–(7, 3) far from its one inner lattice point").toBeNull()
    expect.soft(latticePointNear(sparse, { x: c(3.4), y: c(1.45) }, REACH), "by (3.5, 1.5)").toEqual(at(3.5, 1.5))
    expect.soft(latticePointNear(seg(at(0, 0), at(0.5, 1.5)), { x: c(0.25), y: c(0.75) }, REACH), "a diagonal with no lattice point inside").toBeNull()
  })

  const spine = () => docOf([resistor("R1", 0, 0), resistor("R2", 12, 4)], [seg(at(4, 1), at(12, 5))])

  it("starts a wire at a point inside a diagonal, which splits", () => {
    const doc = spine()
    const wiring = wiringFor(doc)
    const from = drawEndAt(wiring, at(8, 3))
    expect.soft(from.kind, "the press is on the wire").toBe("wire")
    const started = startDrawing(wiring, from)
    if (isRefusal(started)) throw new Error(`refused: ${started.refused}`)
    const done = drawnTo(doc, wiring, pointerAt(started, at(8, 7)), field(at(8, 7)), newId)
    if (isRefusal(done)) throw new Error(`refused: ${done.refused}`)
    expect.soft(geometryOf(done.wires), "split at the branch").toEqual(geometryOf([seg(at(4, 1), at(8, 3)), seg(at(8, 3), at(12, 5)), seg(at(8, 3), at(8, 7))]))
    expect.soft(junctionsOf(viewOf(done)), "the dot").toEqual([at(8, 3)])
    expect.soft(normalForm(done), "normal form").toEqual([])
  })

  it("ends a wire at a point inside a diagonal, which splits", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 12, 4), resistor("R3", 7, 8, 90)], [seg(at(4, 1), at(12, 5))])
    expect.soft(pinOf(doc, "R3", "1"), "set up: R3's top pin under (8, 3)").toEqual(at(8, 8))
    const { wiring, d } = drawing(doc, at(8, 8))
    const done = drawnTo(doc, wiring, pointerAt(d, at(8, 3)), drawEndAt(wiring, at(8, 3)), newId)
    if (isRefusal(done)) throw new Error(`refused: ${done.refused}`)
    expect.soft(partition(done), "one net of three").toEqual([["R1:2", "R2:1", "R3:1"]])
    expect.soft(junctionsOf(viewOf(done)), "the dot").toEqual([at(8, 3)])
  })

  it("shortens an open end only to a lattice point of the wire", () => {
    const doc = docOf([resistor("R1", 0, 0)], [seg(at(4, 1), at(7, 2))])
    const wiring = wiringFor(doc)
    const started = startDrawing(wiring, drawEndAt(wiring, at(7, 2)))
    if (isRefusal(started)) throw new Error(`refused: ${started.refused}`)
    const cut = backAlong(started, { x: c(6), y: c(5 / 3) }, GRID / 2, GRID)
    expect.soft(cut, "the inner lattice point (5.5, 1.5), not (6, 5/3)").toEqual(at(5.5, 1.5))
    const done = drawnTo(doc, wiring, pointerAt(started, cut!), drawEndAt(wiring, cut!), newId)
    if (isRefusal(done)) throw new Error(`refused: ${done.refused}`)
    expect.soft(geometryOf(done.wires), "the wire cut back to it").toEqual(geometryOf([seg(at(4, 1), at(5.5, 1.5))]))
  })
})

describe("diagonal refusals", () => {
  it("refuse a wire along another net's diagonal", () => {
    const doc = docOf([resistor("R1", 0, 0)], [seg(at(4, 1), at(8, 3))])
    const { wiring, d } = drawing(doc, at(10, 4), "any")
    const preview = previewOf(doc, wiring, pointerAt(d, at(6, 2)))
    expect.soft(preview.points, "the straight leg, collinear with R1's wire").toEqual([at(10, 4), at(6, 2)])
    expect.soft(preview.refused?.refused, "along").toBe("along")
    expect.soft(isRefusal(drawnTo(doc, wiring, pointerAt(d, at(6, 2)), field(at(6, 2)), newId)), "the click lays nothing").toBe(true)
  })

  it("do not stop a wire at a pin it passes: it splits and joins", () => {
    const doc = docOf([resistor("R1", 0, 0)])
    const { wiring, d } = drawing(doc, at(2, 0), "any")
    const preview = previewOf(doc, wiring, pointerAt(d, at(10, 4)))
    expect.soft(preview.refused, "passing R1's pin is allowed").toBeNull()
    const after = drawnTo(doc, wiring, pointerAt(d, at(10, 4)), field(at(10, 4)), newId)
    if (isRefusal(after)) throw new Error(after.refused)
    expect.soft(geometryOf(after.wires), "split at the pin").toEqual(geometryOf([seg(at(2, 0), at(4, 1)), seg(at(4, 1), at(10, 4))]))
    expect.soft(junctionsOf(viewOf(after)), "two ends plus a pin give a dot").toEqual([at(4, 1)])
  })

  it("do not stop a wire at another's open end: they join in a T", () => {
    const doc = docOf([resistor("R1", 20, 20)], [seg(at(6, 2), at(6, 6))])
    const { wiring, d } = drawing(doc, at(2, 0), "any")
    const preview = previewOf(doc, wiring, pointerAt(d, at(10, 4)))
    expect.soft(preview.refused, "passing the stub's end is allowed").toBeNull()
    const after = drawnTo(doc, wiring, pointerAt(d, at(10, 4)), field(at(10, 4)), newId)
    if (isRefusal(after)) throw new Error(after.refused)
    expect.soft(junctionsOf(viewOf(after)), "three ends give a dot").toEqual([at(6, 2)])
    expect.soft(viewOf(after).nets.length, "the stub and diagonal are one net").toBe(1)
  })

  it("refuse a corner on another part's pin or inside another net's diagonal", () => {
    const pinned = docOf([resistor("R5", 13, 9)])
    const first = drawing(pinned, at(10, 10), "45")
    const preview = previewOf(pinned, first.wiring, pointerAt(first.d, at(15, 12)))
    expect.soft(preview.points, "set up: the corner lands on R5's pin").toEqual([at(10, 10), at(13, 10), at(15, 12)])
    expect.soft(preview.refused?.refused, "a corner on R5's pin").toBe("corner")
    const wired = docOf([resistor("R1", 40, 40)], [seg(at(20, 0), at(24, 2))])
    const second = drawing(wired, at(20, 4), "any")
    const click = withCorner(wired, second.wiring, pointerAt(second.d, at(22, 1)), at(22, 1))
    expect.soft(isRefusal(click) && click.refused, "a click inside another net's diagonal").toBe("corner")
  })

  it("refuse a wire through a body, by the line and not its box", () => {
    const doc = docOf([resistor("R2", 8, 0)])
    const across = drawing(doc, at(9, -1), "any")
    expect.soft(previewOf(doc, across.wiring, pointerAt(across.d, at(11, 3))).refused?.refused, "(9, −1)–(11, 3) through R2").toBe("body")
    const past = drawing(doc, at(7.5, 1), "any")
    expect.soft(previewOf(doc, past.wiring, pointerAt(past.d, at(9.5, 0))).refused, "(7.5, 1)–(9.5, 0): clear of R2's body, 0.31 cell from its corner").toBeNull()
  })
})

describe("diagonal under a drag", () => {
  const ids = counter("g")
  const pair = () => docOf([resistor("R1", 0, 0), resistor("R2", 10, 4)], [seg(at(4, 1), at(10, 5))])
  const dragR2 = (doc: Schematic, dx: number, dy: number) => new PartDrag(doc, wiringFor(doc), { objects: new Set(["R2"]) }).landed(c(dx), c(dy), ids)

  it("stretches between its ends as one straight wire", () => {
    const landed = dragR2(pair(), 2, 1)
    expect.soft(landed.at, "dropped where let go").toEqual(at(2, 1))
    expect.soft(geometryOf(landed.doc.wires), "one segment from R1's pin to R2's moved pin").toEqual(geometryOf([seg(at(4, 1), at(12, 6))]))
    expect.soft(partition(landed.doc), "one net").toEqual([["R1:2", "R2:1"]])
    expect.soft(normalForm(landed.doc), "normal form").toEqual([])
  })

  it("may become level, or vanish when its pins meet", () => {
    const level = dragR2(pair(), 0, -4)
    expect.soft(geometryOf(level.doc.wires), "horizontal").toEqual(geometryOf([seg(at(4, 1), at(10, 1))]))
    const butted = dragR2(pair(), -6, -4)
    expect.soft(butted.doc.wires, "no wire left").toEqual([])
    expect.soft(partition(butted.doc), "R2's pin on R1's").toEqual([["R1:2", "R2:1"]])
  })

  it("stretches while a level wire beside it bends", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4), resistor("R3", 20, 4)], [seg(at(4, 1), at(10, 5)), seg(at(14, 5), at(20, 5))])
    const landed = dragR2(doc, 0, 2)
    expect.soft(geometryOf(landed.doc.wires), "the diagonal stretched, the level wire jogged one step out of R3's pin").toEqual(geometryOf([seg(at(4, 1), at(10, 7)), seg(at(14, 7), at(19, 7)), seg(at(19, 7), at(19, 5)), seg(at(19, 5), at(20, 5))]))
    expect.soft(partition(landed.doc), "two nets").toEqual([["R1:2", "R2:1"], ["R2:2", "R3:1"]])
  })

  it("moves whole when dragged itself, and its neighbours follow", () => {
    const a = seg(at(4, 1), at(8, 2))
    const b = seg(at(8, 2), at(12, 5))
    const run = seg(at(12, 5), at(16, 5))
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 4)], [a, b, run])
    const moved = doc.wires.find((s) => geometryOf([s])[0] === geometryOf([b])[0])!
    const landed = new SegmentDrag(doc, wiringFor(doc), moved.id).landed(c(1), c(1), ids)
    expect.soft(landed.at, "moved by the whole offset, both axes").toEqual(at(1, 1))
    expect.soft(geometryOf(landed.doc.wires), "B whole, A stretched, the level run jogged at R2's pin").toEqual(
      geometryOf([seg(at(4, 1), at(9, 3)), seg(at(9, 3), at(13, 6)), seg(at(13, 6), at(15, 6)), seg(at(15, 6), at(15, 5)), seg(at(15, 5), at(16, 5))]),
    )
    expect.soft(partition(landed.doc), "one net").toEqual([["R1:2", "R2:1"]])
  })

  it("is kept off another net's pin when the part lands", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4), resistor("R5", 6, -2, 90)], [seg(at(4, 1), at(10, 5))])
    expect.soft(pinOf(doc, "R5", "2"), "set up: R5's lower pin at (7, 2), on the line (4, 1)–(10, 3)").toEqual(at(7, 2))
    const drag = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R2"]) })
    expect.soft(drag.blocked(0, c(-2)), "two cells up is blocked").toBe(true)
    const landed = drag.landed(0, c(-2), ids)
    expect.soft(landed.at, "landed elsewhere").not.toEqual(at(0, -2))
    expect.soft(partition(landed.doc).some((g) => g.includes("R5:2")), "R5 joined to nothing").toBe(false)
  })
})

describe("diagonal turned, mirrored and pasted", () => {
  const ids = counter("t")
  const pair = () => docOf([resistor("R1", 0, 0), resistor("R2", 10, 4)], [seg(at(4, 1), at(10, 5))])
  const span = (s: WireSegment) => [Math.abs(s.b.x - s.a.x) / GRID, Math.abs(s.b.y - s.a.y) / GRID]

  it("turns a quarter with its parts, rise and run swapped", () => {
    const doc = pair()
    const run = new TurnRun(doc, wiringFor(doc), new Set(["R1", "R2"]), undefined, new Set([doc.wires[0].id]))
    const turned = run.turned(1, ids)
    expect.soft(turned.doc.wires.length, "one segment").toBe(1)
    const s = turned.doc.wires[0]
    expect.soft(sortedPoints([s.a, s.b]), "from R1's pin to R2's").toEqual(sortedPoints([pinOf(turned.doc, "R1", "2"), pinOf(turned.doc, "R2", "1")]))
    expect.soft(span(s), "(6, 4) turned is (4, 6)").toEqual([4, 6])
    expect.soft(partition(turned.doc), "one net").toEqual([["R1:2", "R2:1"]])
    expect.soft(normalForm(turned.doc), "on the lattice, in normal form").toEqual([])
  })

  it("stretches past a part it clears, though their boxes overlap", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4), resistor("R9", 9, 1)], [seg(at(4, 1), at(10, 5))])
    const turned = new TurnRun(doc, wiringFor(doc), new Set(["R2"])).turned(1, ids)
    const pin = pinOf(turned.doc, "R2", "1")
    expect.soft(pin, "set up: R2's pin turned to (11, 4), the stretch passing under R9's body inside its box").toEqual(at(11, 4))
    expect.soft(geometryOf(turned.doc.wires), "one straight segment, not rerouted round R9").toEqual(geometryOf([seg(at(4, 1), pin)]))
    expect.soft(normalForm(turned.doc), "normal form").toEqual([])
  })

  it("is mirrored with its parts, rise and run the same", () => {
    const doc = pair()
    const flipped = flippedWithWires(doc, wiringFor(doc), new Set(["R1", "R2"]), "horizontal", ids, undefined, new Set([doc.wires[0].id]))
    expect.soft(flipped.doc.wires.length, "one segment").toBe(1)
    const s = flipped.doc.wires[0]
    expect.soft(sortedPoints([s.a, s.b]), "between the mirrored pins").toEqual(sortedPoints([pinOf(flipped.doc, "R1", "2"), pinOf(flipped.doc, "R2", "1")]))
    expect.soft(span(s), "(6, 4)").toEqual([6, 4])
    expect.soft(normalForm(flipped.doc), "normal form").toEqual([])
  })

  it("is pasted exactly beside its copy", () => {
    const doc = pair()
    const clip = clipOf(doc, new Set(["R1", "R2"]))!
    expect.soft(clip.wires.length, "set up: the diagonal is in the clip").toBe(1)
    const pasted = pastedInto(doc, clip, 0, c(10), (old) => `copy-${old}`, ids)
    expect.soft(geometryOf(pasted.wires), "the original and its copy ten cells lower").toEqual(geometryOf([seg(at(4, 1), at(10, 5)), seg(at(4, 11), at(10, 15))]))
    expect.soft(partition(pasted), "two nets").toEqual([["R1:2", "R2:1"], ["copy-R1:2", "copy-R2:1"]])
    expect.soft(normalForm(pasted), "normal form").toEqual([])
  })
})

describe("diagonal in the checker", () => {
  const raw = (objects: PlacedObject[], wires: WireSegment[]): Schematic => ({ objects, wires, parts: {} })
  const findings = (doc: Schematic, kind: string) => checked(doc).filter((f) => f.kind === kind).map((f) => ({ objects: [...f.objects], segments: [...f.segments], fields: f.fields ? [...f.fields] : undefined }))

  it("name a wire through a body, not one past its corner", () => {
    const through = seg(at(9, -1), at(11, 3))
    const past = seg(at(7.5, 1), at(9.5, 0))
    const doc = raw([resistor("R2", 8, 0)], [through, past])
    expect(findings(doc, "wire-through-body")).toEqual([{ objects: ["R2"], segments: [through.id], fields: undefined }])
  })

  it("name a field under a wire, not one the wire only passes", () => {
    const over = seg(at(9, 0.5), at(11, -0.5))
    const past = seg(at(9, -1), at(11, 0))
    const doc = raw([resistor("R2", 8, 0)], [over, past])
    expect(findings(doc, "field-on-wire")).toEqual([{ objects: ["R2"], segments: [over.id], fields: ["R2:ref"] }])
  })

  it("leave out two diagonals half a cell apart", () => {
    const doc = raw([], [seg(at(0, 0), at(4, 2)), seg(at(0, 0.5), at(4, 2.5))])
    expect(findings(doc, "parallel-too-close")).toEqual([])
  })
})
