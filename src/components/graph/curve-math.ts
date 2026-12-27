import { niceStep } from "@/components/scope/screen"
import { AMP_FLOOR, VOLT_FLOOR } from "@/sim/graph-curve"
import type { Curve } from "./graph-store"

/** What a curve is measured in: each unit has a pane of its own over the one time axis. */
export type Unit = "V" | "A"
export const UNITS: readonly Unit[] = ["V", "A"]

/** `floor`: what the solver does not tell apart. `idle`: how far a pane reaches when all in it stay at zero. */
const OF_UNIT: Record<Unit, { floor: number; idle: number }> = { V: { floor: VOLT_FLOOR, idle: 1 }, A: { floor: AMP_FLOOR, idle: 1e-3 } }

export type Range = { lo: number; hi: number }

/** Of all a curve spans, the least a pane shows: closer in, the straight lines between its points would show as corners. */
const FINEST = 5e-4
/** Free room above and below the curves. */
const PAD = 0.06

/** The first of the curve's points at `t` or after it; `past`: after it only. */
function pointFrom(c: Curve, t: number, past: boolean): number {
  let lo = 0
  let hi = c.size
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (c.t[mid] < t || (past && c.t[mid] === t)) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The curve at `t`, and after the jump when it jumps there. Null before its start and past its end. */
export function valueAt(c: Curve, t: number): number | null {
  const i = pointFrom(c, t, true) - 1
  if (i < 0) return null
  if (c.t[i] === t) return c.v[i]
  if (i + 1 === c.size) return null
  return c.v[i] + ((c.v[i + 1] - c.v[i]) * (t - c.t[i])) / (c.t[i + 1] - c.t[i])
}

/** How far `b` lies above `a`; nothing where the solver does not tell them apart. */
export const rise = (a: number, b: number, unit: Unit) => (Math.abs(b - a) < OF_UNIT[unit].floor ? 0 : b - a)

/** What the curve spans between two instants. */
export function extent(c: Curve, from: number, to: number): Range | null {
  let lo = Infinity
  let hi = -Infinity
  const take = (v: number) => {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  for (const v of [valueAt(c, from), valueAt(c, to)]) if (v !== null) take(v)
  for (let i = pointFrom(c, from, false); i < c.size && c.t[i] <= to; i++) take(c.v[i])
  return lo <= hi ? { lo, hi } : null
}

/** The scale of a pane that shows these curves from `from` to `to`: as close as they allow. */
export function paneScale(curves: readonly Curve[], from: number, to: number, unit: Unit): Range {
  const { floor, idle } = OF_UNIT[unit]
  let lo = Infinity
  let hi = -Infinity
  let least = 0
  for (const c of curves) {
    const seen = extent(c, from, to)
    if (!seen) continue
    lo = Math.min(lo, seen.lo)
    hi = Math.max(hi, seen.hi)
    const all = c.high - c.low
    if (all > floor) least = Math.max(least, all * FINEST)
  }
  if (!(lo <= hi)) return { lo: 0, hi: idle }
  // Nothing in it ever moves: a rail gets a tenth of itself either way.
  if (!least) {
    const size = Math.max(Math.abs(lo), Math.abs(hi))
    least = size > floor ? size * 0.2 : idle * 2
  }
  const middle = (lo + hi) / 2
  const half = Math.max(hi - lo, least) * (0.5 + PAD)
  return { lo: middle - half, hi: middle + half }
}

/** The round values of a scale, `most` of them at the most, and the step between them. */
export function ticks({ lo, hi }: Range, most: number): { step: number; at: number[] } {
  let step = niceStep((hi - lo) / Math.max(1, most))
  const count = () => Math.floor(hi / step + 1e-9) - Math.ceil(lo / step - 1e-9) + 1
  while (count() > Math.max(1, most)) step = niceStep(step * 1.5)
  const first = Math.ceil(lo / step - 1e-9)
  return { step, at: Array.from({ length: Math.max(0, count()) }, (_, i) => (first + i) * step) }
}

const PREFIXES = [
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
  [1e-12, "p"],
] as const

/** Writes numbers that lie `step` or more apart and reach up to `largest`: all with one prefix, each with the decimals that tell them apart. */
export function writer(step: number, largest: number, unit: string): (v: number) => string {
  // Nobody counts in kiloseconds.
  const [scale, prefix] = PREFIXES.find(([s]) => largest >= s * (1 - 1e-9) && (s <= 1 || unit !== "s")) ?? PREFIXES[PREFIXES.length - 1]
  const decimals = Math.min(12, Math.max(0, Math.ceil(-Math.log10(step / scale) - 1e-9)))
  return (v) => {
    const text = (v / scale).toFixed(decimals)
    return `${Number(text) === 0 ? "0" : text} ${prefix}${unit}`
  }
}

/** Writes instants of a view as finely as a pixel of it tells them apart. */
export const timeWriter = (from: number, to: number, pixels: number) => writer(10 ** Math.floor(Math.log10((to - from) / Math.max(1, pixels))), Math.max(Math.abs(from), Math.abs(to)), "s")

/**
 * The curve's line from `from` to `to`, that being `columns` pixels: every point while there are
 * few, and otherwise of each pixel the first, the lowest, the highest and the last, in the order
 * they come, which draws the same picture (M4: Jugel et al., 2014) with every needle in it.
 */
export function trace(c: Curve, from: number, to: number, columns: number, put: (x: number, v: number) => void) {
  if (!c.size || c.t[0] > to || c.t[c.size - 1] < from) return
  const { t, v } = c
  const scale = columns / (to - from)
  let i = pointFrom(c, from, false)
  const stop = pointFrom(c, to, true)
  if (t[0] < from) put(0, valueAt(c, from)!)
  if (stop - i <= 4 * columns) for (; i < stop; i++) put((t[i] - from) * scale, v[i])
  while (i < stop) {
    const column = Math.floor((t[i] - from) * scale)
    const first = i
    let low = i
    let high = i
    for (; i < stop && Math.floor((t[i] - from) * scale) === column; i++) {
      if (v[i] < v[low]) low = i
      if (v[i] > v[high]) high = i
    }
    const x = column + 0.5
    put(x, v[first])
    put(x, v[Math.min(low, high)])
    put(x, v[Math.max(low, high)])
    put(x, v[i - 1])
  }
  if (t[c.size - 1] > to) put(columns, valueAt(c, to)!)
}
