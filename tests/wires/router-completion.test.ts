import { describe, expect, it } from "vitest"
import { examples } from "@/schematic/examples"
import { GRID, type Point } from "@/schematic/geometry"
import type { Schematic } from "@/schematic/types"
import { drawEndAt, drawnTo, isRefusal, pointerAt, previewOf, startDrawing, withCorner, type LineMode } from "@/schematic/wire-draw"
import { pinsOf, wiringOf, type Wiring } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { reroutedRuns, routeBetween } from "@/schematic/wires/router"
import { contains, segmentsMeet, type WireSegment } from "@/schematic/wires/segment"
import { lineCodeOf, WireSheet } from "@/schematic/wires/sheet"
import { cells } from "../lib/route-reference"
import { board, comesBack, legsOf, loops, NUCLEO, path, pin, resistor, routed } from "../lib/route-scene"
import { at, begin, docOf, drawVia, newId, partition, pinAt, seg, wiringFor } from "../lib/wire-bench"
import { counter, geometryOf, random, sortedPoints } from "../lib/wire-reference"

type Cell = [number, number]

function drawn(doc: Schematic, from: Cell, to: Cell, { corners = [], mode = "90" }: { corners?: Cell[]; mode?: LineMode } = {}) {
  const drew = drawVia(doc, wiringFor(doc), at(...from), corners.map(([x, y]) => at(x, y)), at(...to), mode)
  if (!drew.after) throw new Error(`refused: ${drew.refused}`)
  return { ...drew, after: drew.after, cells: cells(drew.points)! }
}

/** Whether a path runs along one of the wires for any length. */
const runsAlong = (points: readonly Point[], wires: readonly WireSegment[]) => legsOf(points).some(({ a, b }) => wires.some((w) => {
  const level = a.y === b.y
  if (level !== (w.a.y === w.b.y) || (level ? a.y !== w.a.y : a.x !== w.a.x)) return false
  const along = level ? "x" : "y"
  return Math.min(Math.max(a[along], b[along]), Math.max(w.a[along], w.b[along])) > Math.max(Math.min(a[along], b[along]), Math.min(w.a[along], w.b[along]))
}))

const BETWEEN = [resistor("R1", 0, 0), resistor("R2", 10, 0), resistor("R3", 6, -3, 90)]
const JOINED_THREE = [["R1:2", "R2:1", "R3:2"]]

describe("router completion", () => {
  it("offers the router's route when the plain corner would be refused, and the click lays it", () => {
    for (const [name, doc, to, target] of [
      ["through a body", docOf([resistor("R1", 0, 0), resistor("R2", 10, 4), resistor("R9", 6, -2, 90)]), [10, 5], "R2:1"],
      ["along another net's wire", docOf([resistor("R1", 0, 0), resistor("R2", 12, 0)], path([6, 1], [10, 1])), [12, 1], "R2:1"],
      ["with its corner on another part's pin", docOf([resistor("R1", 0, 0), resistor("R5", 10, 0), resistor("R3", 9, 5, 90)]), [10, 5], "R3:1"],
    ] as [string, Schematic, Cell, string][]) {
      const drew = drawn(doc, [4, 1], to)
      expect.soft(drew.routed, name).toBe(true)
      expect.soft(drew.cells, name).toEqual(routed(doc, "R1:2", target))
      expect.soft(drew.mismatch, `${name}: laid as shown`).toBeUndefined()
    }
  })

  it("draws a clean path as it is, joining a pin it passes, in every line mode", () => {
    const doc = docOf(BETWEEN)
    for (const mode of ["90", "45", "any"] as const) {
      const drew = drawn(doc, [4, 1], [10, 1], { mode })
      expect.soft([drew.routed, drew.cells], mode).toEqual([false, [[4, 1], [10, 1]]])
      expect.soft(geometryOf(drew.after.wires), `${mode}: split at the pin`).toEqual(geometryOf(path([4, 1], [7, 1], [10, 1])))
      expect.soft(partition(drew.after), mode).toEqual(JOINED_THREE)
    }
    const open = docOf(BETWEEN, path([4, 1], [5, 1]))
    const fromOpenEnd = drawn(open, [5, 1], [10, 1])
    expect.soft(fromOpenEnd.routed, "from an open end").toBe(false)
    expect.soft(partition(fromOpenEnd.after), "from an open end").toEqual(JOINED_THREE)
  })

  it("goes on from a branch, a diagonal's open end or placed corners, and keeps them", () => {
    const blocked = [...BETWEEN, resistor("R5", 9, 2, 90)]
    for (const [name, doc, from, corners] of [
      ["a branch on a wire", docOf(blocked, path([4, 1], [4, 4])), [4, 3], []],
      ["one corner", docOf(blocked), [4, 1], [[4, 4]]],
      ["two corners", docOf(blocked), [4, 1], [[4, 4], [7, 4]]],
    ] as [string, Schematic, Cell, Cell[]][]) {
      const drew = drawn(doc, from, [10, 1], { corners })
      expect.soft(drew.routed, name).toBe(true)
      expect.soft(drew.cells.slice(0, corners.length + 1), name).toEqual([from, ...corners])
      expect.soft(drew.cells.at(-1), name).toEqual([10, 1])
      expect.soft(comesBack(drew.points), `${name}: never back over what is drawn`).toBeNull()
      expect.soft(drew.mismatch, `${name}: laid as shown`).toBeUndefined()
      expect.soft(partition(drew.after), name).toEqual([["R1:2", "R2:1"]])
      expect.soft(loops(drew.after.wires), name).toBe(0)
    }
    const slanted = drawn(docOf(BETWEEN, [seg(at(4, 1), at(6, 3))]), [6, 3], [10, 1])
    expect.soft(partition(slanted.after), "a diagonal's open end").toEqual([["R1:2", "R2:1"]])
  })

  it("passes a jumper's socket by hand but routes clear of it and its shunt", () => {
    const doc = docOf([board("open746i-c"), resistor("R2", 49, 8)])
    const byHand = drawn(doc, [41, 9], [47, 9])
    expect.soft(byHand.after.wires, "one wire over the socket").toHaveLength(1)
    expect.soft(partition(byHand.after), "joined to nothing").toEqual([])
    const drew = drawn(doc, [41, 9], [49, 9])
    const cts = pinsOf(doc.objects).find((p) => p.key === "U1:VCP-CTS")!
    const shunt = { a: cts.at, b: { x: cts.at.x + cts.shunt!.x, y: cts.at.y + cts.shunt!.y } }
    expect.soft(drew.routed).toBe(true)
    expect.soft(legsOf(drew.points).some((s) => contains(s, cts.at) || segmentsMeet(s, shunt)), JSON.stringify(drew.cells)).toBe(false)
  })

  it("leads a wire out of an inner socket past the outer one's wire to a point on the field", () => {
    const [column] = cells([pinAt(board(NUCLEO), "D23")])![0]
    const by = (x: number, y: number) => at(column + x, y)
    const d10 = seg(by(1, 20), by(11, 20))
    const doc = docOf([board(NUCLEO)], [d10, seg(by(11, 20), by(11, 26))])
    const wiring = wiringFor(doc)
    const held = [by(3, 20), by(8, 20), by(8, 18), by(8, 16)].reduce(pointerAt, begin(wiring, by(0, 20)))
    const shown = previewOf(doc, wiring, held, drawEndAt(wiring, by(8, 16)))
    expect.soft([shown.refused, shown.routed]).toEqual([null, true])
    expect.soft(runsAlong(shown.points, [d10]), JSON.stringify(cells(shown.points))).toBe(false)
    expect.soft([shown.points[0], shown.points.at(-1)]).toEqual([by(0, 20), by(8, 16)])
    expect.soft(isRefusal(drawnTo(doc, wiring, held, drawEndAt(wiring, by(8, 16)), newId)), "a wire ended there").toBe(false)
    const cornered = withCorner(doc, wiring, held, by(8, 16))
    if (isRefusal(cornered)) throw new Error(cornered.refused)
    expect.soft([cornered.from.at, ...cornered.corners], "one click places the corners shown").toEqual(shown.points)
    expect.soft(previewOf(doc, wiring, pointerAt(cornered, by(13, 16)), drawEndAt(wiring, by(13, 16))).refused, "and the drawing goes on").toBeNull()
  })

  it("reaches an inner socket whose row is closed further out", () => {
    const [column] = cells([pinAt(board(NUCLEO), "D32")])![0]
    const by = (x: number, y: number) => at(column + x, y)
    const hold = (wiring: Wiring) => [by(7, 37), by(7, 38), by(4, 38), by(0, 38)].reduce(pointerAt, begin(wiring, by(7, 36)))
    const bare = docOf([board(NUCLEO)])
    const doc = docOf([board(NUCLEO)], path([column, 39], [column, 38.5], [column + 3, 38.5], [column + 3, 38], [column + 7, 38]))
    const wiring = wiringFor(doc)
    const shown = previewOf(doc, wiring, hold(wiring), drawEndAt(wiring, by(0, 38)))
    expect.soft([shown.refused, shown.routed]).toEqual([null, true])
    expect.soft([shown.points[0], shown.points.at(-1)]).toEqual([by(7, 36), by(0, 38)])
    expect.soft(runsAlong(shown.points, doc.wires), JSON.stringify(cells(shown.points))).toBe(false)
    expect.soft(isRefusal(drawnTo(doc, wiring, hold(wiring), drawEndAt(wiring, by(0, 38)), newId))).toBe(false)
    const free = wiringFor(bare)
    expect.soft(previewOf(bare, free, hold(free), drawEndAt(free, by(0, 38))).points, "straight in while the row is free").toEqual([by(7, 36), by(7, 38), by(0, 38)])
  })

  it("keeps the wiring equal to one built afresh through wires drawn and laid again", () => {
    const groups = (entries: readonly (readonly [string, string])[]) => [...new Set(entries.map(([, root]) => root))].map((root) => entries.filter((e) => e[1] === root).map(([key]) => key).sort().join(" ")).sort()
    const shape = (w: Wiring) => ({
      runs: w.runs.map((r) => `${r.id}: ${JSON.stringify(cells(r.points))} ${r.segments.map((s) => s.id).join(" ")}`),
      bySegment: [...w.runBySegment].map(([id, run]) => `${id}>${run.id}`).sort(),
      nets: w.nets.nets.map((net) => [...w.nets.wiresOf(net)].sort().join(" ")).sort(),
      contacts: groups([...w.nets.contacts]),
      dots: sortedPoints(w.dots),
      dangling: sortedPoints(w.dangling),
    })
    const ids = (list: readonly WireSegment[]) => list.map((s) => s.id).sort().join(" ")
    const sheetOf = (sheet: WireSheet, doc: Schematic) => [
      ...doc.wires.map((s) => `${s.id}: ${ids(sheet.endsAt(s.a))}; ${ids(sheet.endsAt(s.b))}; ${ids(sheet.along(lineCodeOf(s), -1e9, 1e9))}; ${sheet.marks(lineCodeOf(s), -1e9, 1e9).map((m) => `${m.at.x},${m.at.y} ${m.segment?.id ?? m.pin!.key}`).sort().join(" ")}`),
      ...pinsOf(doc.objects).map((p) => `${p.key}: ${sheet.pinsAt(p.at).map((q) => q.key).sort().join(" ")}; ${ids(sheet.through(p.at))}`),
    ].sort()
    for (const id of ["nucleo-serial", "power-supply", "lab1-f746"]) {
      const rnd = random(id.length * 7121)
      const next = counter("k")
      const graph = new WireGraph()
      let doc = examples.find((e) => e.id === id)!.build(GRID)
      let known = wiringOf(graph, doc)
      const pins = pinsOf(doc.objects)
      let edits = 0
      for (let step = 0; step < 24; step++) {
        const [a, b] = [rnd.pick(pins), rnd.pick(pins)]
        const edit = (): Schematic => {
          if (rnd.chance(0.5)) return reroutedRuns(doc, [rnd.pick(doc.wires).id, rnd.pick(doc.wires).id], next, known).doc
          const started = startDrawing(known, drawEndAt(known, a.at))
          const laid = isRefusal(started) ? started : drawnTo(doc, known, pointerAt(started, b.at), drawEndAt(known, b.at), next)
          return isRefusal(laid) ? doc : laid
        }
        const after = edit()
        if (after !== doc) edits++
        doc = after
        known = wiringOf(graph, doc)
        const fresh = wiringFor(doc)
        const label = `${id}, step ${step}`
        expect.soft(shape(known), label).toEqual(shape(fresh))
        expect.soft(sheetOf(known.sheet, doc), label).toEqual(sheetOf(WireSheet.of(doc.wires, known.pins), doc))
        expect.soft(cells(routeBetween(doc, pin(a.key), pin(b.key), known)), `${label}: ${a.key} to ${b.key}`).toEqual(cells(routeBetween(doc, pin(a.key), pin(b.key), fresh)))
      }
      expect.soft(edits, id).toBeGreaterThan(4)
    }
  })
})
