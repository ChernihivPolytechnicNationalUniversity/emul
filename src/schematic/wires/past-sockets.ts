import { GRID } from "../grid"
import type { Point, Schematic } from "../types"
import { wiringOf, withSegments, type NewId, type Wiring } from "../wire-edits"
import type { DragFrame, DragPiece } from "./drag"
import { WireGraph } from "./graph"
import { sameNets } from "./rejoin"
import { routeAround, type RouteEnd } from "./router"
import { contains, samePoint, type WireSegment } from "./segment"

export type PastSockets = { readonly doc: Schematic; readonly frame: DragFrame }

const SHORTEST_ROW_CELLS = 2

const spanOf = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

type Row = { readonly from: Point; readonly to: Point; readonly fromFree: boolean; readonly toFree: boolean }

function longestFreeRow(start: Point, end: Point, frame: DragFrame): Row | null {
  const length = spanOf(start, end)
  const along = { x: Math.sign(end.x - start.x), y: Math.sign(end.y - start.y) }
  const pointAt = (d: number) => ({ x: start.x + along.x * d, y: start.y + along.y * d })
  const taken = [...new Set(frame.conflicts.filter((c) => contains({ a: start, b: end }, c.at)).map((c) => spanOf(start, c.at)))].sort((a, b) => a - b)
  if (!taken.length) return null
  const stretches = [-GRID, ...taken].map((after, i) => ({ from: Math.max(0, after + GRID), to: i < taken.length ? taken[i] - GRID : length, fromFree: i === 0, toFree: i === taken.length }))
  const longest = stretches.reduce((best, s) => (s.to - s.from > best.to - best.from ? s : best))
  return longest.to - longest.from < SHORTEST_ROW_CELLS * GRID ? null : { from: pointAt(longest.from), to: pointAt(longest.to), fromFree: longest.fromFree, toFree: longest.toFree }
}

export function laidPastSockets(doc: Schematic, wiring: Wiring, segment: WireSegment, offset: Point, frame: DragFrame, newId: NewId): PastSockets | null {
  const run = wiring.runBySegment.get(segment.id)
  if (!run || frame.conflicts.some((c) => c.reason === "along")) return null
  const { points } = run
  const at = points.findIndex((p, i) => i > 0 && contains({ a: points[i - 1], b: p }, segment.a) && contains({ a: points[i - 1], b: p }, segment.b))
  if (at < 1) return null
  const shifted = (p: Point) => ({ x: p.x + offset.x, y: p.y + offset.y })
  const row = longestFreeRow(shifted(points[at - 1]), shifted(points[at]), frame)
  if (!row) return null
  const isOpen = (p: Point) => !wiring.sheet.pinsAt(p).length && wiring.sheet.endsAt(p).length === 1
  const last = points[points.length - 1]
  const endAt = (p: Point): RouteEnd => {
    const pin = wiring.sheet.pinsAt(p)[0]?.key
    return pin ? { pin: { object: pin.slice(0, pin.indexOf(":")), pin: pin.slice(pin.indexOf(":") + 1) } } : { at: p }
  }
  const ignore = new Set(run.segments.map((s) => s.id))
  const legTo = (end: Point, isTheRowsOwn: boolean, meets: Point, rowEndIsFree: boolean, laid: readonly WireSegment[]): readonly Point[] | null => {
    if (isTheRowsOwn && isOpen(end)) return rowEndIsFree ? [meets] : null
    return routeAround(wiring, endAt(end), { at: meets }, { ignore, extra: laid, halfCells: true, cheapest: true })
  }
  const straight: WireSegment = { id: "row", a: row.from, b: row.to }
  const before = legTo(points[0], at === 1, row.from, row.fromFree, [straight])
  const leading = before?.slice(1).map((b, i): WireSegment => ({ id: `lead${i}`, a: before[i], b }))
  const after = leading && legTo(last, at === points.length - 1, row.to, row.toFree, [straight, ...leading])
  if (!before || !after) return null
  const path = [...before, ...[...after].reverse()].filter((p, i, all) => i === 0 || !samePoint(p, all[i - 1]))
  const { color } = segment
  const laid = path.slice(1).map((b, i): WireSegment => ({ id: newId(), a: path[i], b, ...(color && { color }) }))
  const landed = withSegments(doc, laid, run.segments, [path[0], path[path.length - 1]], newId)
  if (!sameNets(wiring, wiringOf(new WireGraph(), landed))) return null
  const net = wiring.view.netOfSegment(segment.id) ?? segment.id
  const pieces = laid.map((s): DragPiece => ({ ...s, kind: "moved", net, source: segment.id }))
  return { doc: landed, frame: { ...frame, pieces, replaced: ignore, blocked: false, conflicts: [], reroutes: [], joins: [] } }
}
