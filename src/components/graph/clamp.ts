import type { Run } from "@/schematic/circuit"
import type { PinRef, Point } from "@/schematic/types"
import { distanceToSegment, nearestOnSegment, type WireSegment } from "@/schematic/wires/segment"

/** The current into a part at one of its pins; `turned`: out of it. */
export type PinClamp = { pin: PinRef; turned: boolean }
/** The current along a wire: past which spot of which of its segments, and the way along it that counts as positive. */
export type WireClamp = { segment: string; at: Point; toward: Point }
/** What a current on the graph is taken at, as with a clamp meter. */
export type ClampOn = PinClamp | WireClamp

export const isOnWire = (on: ClampOn): on is WireClamp => "segment" in on

export type ClampWires = {
  source: { readonly wires: readonly WireSegment[] }
  segmentsById: ReadonlyMap<string, WireSegment>
  runBySegment: ReadonlyMap<string, Run>
}

/** How far off a wire, in the sheet's units, a clamp still counts as on it: rounding on a slanted one. */
const OFF = 0.5

const dot = (p: Point, q: Point) => p.x * q.x + p.y * q.y
/** Without the negative zero, which would make two equal directions differ. */
const reversed = ({ x, y }: Point): Point => ({ x: 0 - x, y: 0 - y })

/** The way the run passes one of its segments: the way the solver counts its current. */
function heading(run: Run, segment: string): Point {
  const i = run.segments.findIndex((s) => s.id === segment)
  const [from, to] = [run.points[i], run.points[i + 1]]
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
}

/** A clamp put round a run at `at`: it counts the way the run goes, to the right or down. */
export const clampRound = (run: Run, segment: WireSegment, at: Point): WireClamp => ({ segment: segment.id, at: nearestOnSegment(segment, at), toward: heading(run, segment.id) })

/** Whether the clamp counts against the way the solver counts the run's current. */
export const countsAgainst = (clamp: WireClamp, run: Run) => dot(heading(run, clamp.segment), clamp.toward) < 0

/** Whether two clamps are on one pin or round one wire, and so read one current. */
export function readTheSame(a: ClampOn, b: ClampOn, runBySegment: ClampWires["runBySegment"]): boolean {
  if (isOnWire(a) && isOnWire(b)) return a.segment === b.segment || (runBySegment.has(a.segment) && runBySegment.get(a.segment) === runBySegment.get(b.segment))
  return !isOnWire(a) && !isOnWire(b) && a.pin.object === b.pin.object && a.pin.pin === b.pin.pin
}

export const turnedRound = (on: ClampOn): ClampOn => (isOnWire(on) ? { ...on, toward: reversed(on.toward) } : { ...on, turned: !on.turned })

/**
 * The clamp on the wires as they lie now. A wire where it was put is its wire, whatever has been
 * joined to that since; a wire that has moved away takes it along. Null when neither is there.
 */
export function followed(clamp: WireClamp, wires: ClampWires): WireClamp | null {
  const here = (s: WireSegment) => distanceToSegment(s, clamp.at) < OFF
  const own = wires.segmentsById.get(clamp.segment)
  if (own && here(own)) return clamp
  const segment = wires.source.wires.find(here) ?? own
  const run = segment && wires.runBySegment.get(segment.id)
  if (!segment || !run) return null
  const on = clampRound(run, segment, clamp.at)
  return dot(on.toward, clamp.toward) < 0 ? { ...on, toward: reversed(on.toward) } : on
}
