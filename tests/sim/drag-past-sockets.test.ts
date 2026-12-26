import { describe, expect, it } from "vitest"
import { bodyRefusal } from "@/schematic/body-crossing"
import { GRID, objectPins } from "@/schematic/geometry"
import { SegmentDrag } from "@/schematic/rubber-band"
import type { PlacedObject, Point, Schematic } from "@/schematic/types"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { sameNets } from "@/schematic/wires/rejoin"
import { normalFormViolations } from "../lib/wire-reference"
import { contains, type WireSegment } from "@/schematic/wires/segment"
import { wirePins } from "@/schematic/migrate-wires"

const at = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const wire = (id: string, ...corners: [number, number][]): WireSegment[] => corners.slice(1).map((p, i) => ({ id: `${id}${i}`, a: at(...corners[i]), b: at(...p) }))
const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
const board: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, props: { ref: "U1" } }
const besideIcsp = (): Schematic => ({
  objects: [board],
  wires: [...wire("mosi", [54, 34], [54, 35], [90, 35]), ...wire("vcc", [55, 34], [55, 36], [77, 36]), ...wire("gnd", [53, 34], [52, 34], [52, 32], [76, 32])],
  parts: {},
})
const longRow = "gnd2"
const dragged = (doc: Schematic, rows: number) => {
  const drag = new SegmentDrag(doc, wiringFor(doc), longRow)
  return { drag, held: drag.shown(0, rows * GRID), landed: drag.landed(0, rows * GRID) }
}
const isWired = (doc: Schematic, p: Point) => doc.wires.some((w) => contains(w, p))

describe("a wire's straight run dragged onto a row of taken header sockets (the user, 2026-12-24: the Open746I-C's ICSP)", () => {
  it.each([1, 2])("%i cells down: it lies on that row past the sockets, its end goes round them, in the hand as after the release", (rows) => {
    const doc = besideIcsp()
    const { held, landed } = dragged(doc, rows)
    expect.soft(held.blocked, "not red in the hand").toBe(false)
    expect.soft(landed.refused, "not refused").toBeUndefined()
    expect.soft(landed.at, "where it was let go").toEqual(at(0, rows))
    for (const x of [58, 67.5, 76]) expect.soft(isWired(landed.doc, at(x, 32 + rows)), `on the row asked for at column ${x}`).toBe(true)
    expect.soft(sameNets(wiringFor(doc), wiringFor(landed.doc)), "joins and loses nothing").toBe(true)
    expect.soft(bodyRefusal(doc, landed.doc), "no wire through a part").toBeNull()
    expect.soft(normalFormViolations(landed.doc.wires, wirePins(landed.doc.objects)), "normal form").toEqual([])
    const shown = held.pieces.flatMap((p) => [p.a, p.b])
    expect.soft(shown.every((p) => isWired(landed.doc, p)), "the hand shows the wire the release lays").toBe(true)
    const others = objectPins(board, GRID).filter((p) => p.pin.id !== "CN5-6" && p.point.y === 34 * GRID && p.point.x >= 54 * GRID && p.point.x <= 55 * GRID)
    const gnd = landed.doc.wires.filter((w) => !doc.wires.some((o) => o.id === w.id && /^(mosi|vcc)/.test(o.id)))
    expect.soft(others.filter((p) => gnd.some((w) => contains(w, p.point))).map((p) => p.pin.id), "over no taken socket").toEqual([])
  })

  it.each([1, 2, 3, 4])("%i cells down never lands above where it was", (rows) => {
    expect(dragged(besideIcsp(), rows).landed.at.y).toBeGreaterThanOrEqual(0)
  })

  it("a run let go along another net's wire stays red in the hand: there is no row for it there", () => {
    expect(dragged(besideIcsp(), 3).held.blocked).toBe(true)
  })
})
