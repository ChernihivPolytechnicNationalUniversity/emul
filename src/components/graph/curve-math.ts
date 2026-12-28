import { niceStep } from "@/components/scope/screen"
import { AMP_FLOOR, VOLT_FLOOR } from "@/sim/graph-curve"
import { formatSI } from "@/sim/units"
import type { Axis, Curve } from "./graph-store"

/**
 * What a curve is measured in: each unit has a pane of its own over the one axis. An AC response is
 * in decibels of the input, a current's in those of 1 A for each volt of it ("dBA"), and in degrees.
 */
export type Unit = "V" | "A" | "dB" | "dBA" | "°"
export const UNITS: readonly Unit[] = ["V", "A", "dB", "dBA", "°"]

/**
 * `floor`: what the solver does not tell apart. `idle`: how far a pane reaches when all in it stay at
 * zero. `least`: the least it shows where zero is a value like any other. `steps`: what its scale goes
 * up in where that is not ones, twos and fives: a decade is 20 dB, a right angle 90°. `heading`: what
 * is above it, where the unit does not say it.
 */
const OF_UNIT: Record<Unit, { floor: number; idle: number; least?: number; steps?: readonly number[]; heading?: string }> = {
  V: { floor: VOLT_FLOOR, idle: 1 },
  A: { floor: AMP_FLOOR, idle: 1e-3 },
  dB: { floor: 5e-3, idle: 1, least: 1, steps: [5, 10, 20, 40, 80, 160, 320], heading: "Gain" },
  dBA: { floor: 5e-3, idle: 1, least: 1, steps: [5, 10, 20, 40, 80, 160, 320], heading: "Current for each volt of the input, 0 dB = 1 A/V" },
  "°": { floor: 0.05, idle: 5, least: 5, steps: [5, 15, 30, 45, 90, 180, 360, 720, 1440], heading: "Phase" },
}

export const headingOf = (unit: Unit) => OF_UNIT[unit].heading ?? ""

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

/** The curve at `t`, and after the jump when it jumps there. Null before its start, past its end and in a gap. */
export function valueAt(c: Curve, t: number): number | null {
  const i = pointFrom(c, t, true) - 1
  if (i < 0 || (i + 1 === c.size && c.t[i] !== t)) return null
  const v = c.t[i] === t ? c.v[i] : c.v[i] + ((c.v[i + 1] - c.v[i]) * (t - c.t[i])) / (c.t[i + 1] - c.t[i])
  return Number.isNaN(v) ? null : v
}

/** Where the curve is as far as `t`: there, or at its end, or before the gap it ends in. */
export function lastValue(c: Curve, t: number): number | null {
  const i = pointFrom(c, t, true) - 1
  const there = valueAt(c, i + 1 === c.size ? c.t[i] : t)
  if (there !== null) return there
  for (let k = i; k >= 0; k--) if (!Number.isNaN(c.v[k])) return c.v[k]
  return null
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
  const { floor, idle, least: closest = 0 } = OF_UNIT[unit]
  let lo = Infinity
  let hi = -Infinity
  let least = closest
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

/** The multiples of a step in a range. */
function multiples({ lo, hi }: Range, step: number): number[] {
  const first = Math.ceil(lo / step - 1e-9)
  return Array.from({ length: Math.max(0, Math.floor(hi / step + 1e-9) - first + 1) }, (_, i) => (first + i) * step)
}

/** The round values of a scale, `most` of them at the most, and the step between them. */
export function ticks(range: Range, most: number, unit?: Unit): { step: number; at: number[] } {
  const own = (unit && OF_UNIT[unit].steps) ?? []
  const round = (raw: number) => (raw > own[0] ? own.find((s) => s >= raw) : undefined) ?? niceStep(raw)
  let step = round((range.hi - range.lo) / Math.max(1, most))
  while (multiples(range, step).length > Math.max(1, most)) step = round(step * 1.5)
  return { step, at: multiples(range, step) }
}

/** Round numbers of a decade, as a logarithmic axis has them closer in. */
const ROUND = [1, 2, 5]

/**
 * The values to write along a logarithmic axis from 10^from to 10^to, none closer to the next than
 * `apart` of a decade, and those to draw a line at between them. Whole decades if there are three
 * or more of them, else the round numbers in them, else, far in, what a linear axis would have,
 * `step` from one to the next.
 */
export function logTicks(from: number, to: number, apart: number): { at: number[]; between: number[]; step?: number } {
  const range = { lo: 10 ** from, hi: 10 ** to }
  const within = (v: number) => v >= range.lo * (1 - 1e-9) && v <= range.hi * (1 + 1e-9)
  const decades = multiples({ lo: Math.floor(from), hi: to }, 1)
  const every = Math.max(1, Math.ceil(apart))
  const whole = decades.filter((k) => k % every === 0).map((k) => 10 ** k).filter(within)
  const round = apart <= Math.log10(2) ? decades.flatMap((k) => ROUND.map((m) => m * 10 ** k)).filter(within) : []
  const step = niceStep(apart * Math.LN10 * range.hi)
  const even = multiples(range, step)
  const choices = [whole, round, even]
  const at = choices.find((c) => c.length > 2) ?? choices.reduce((a, b) => (b.length > a.length ? b : a))
  if (at === even) return { at, between: [], step }
  const lines = decades.flatMap((k) => (every > 1 ? [10 ** k] : [1, 2, 3, 4, 5, 6, 7, 8, 9].map((m) => m * 10 ** k)))
  return { at, between: lines.filter((v) => within(v) && !at.includes(v)) }
}

/** Units that take a prefix; a percentage or a temperature stands as it is. */
const SCALED = new Set(["s", "V", "A", "Ω", "Hz"])
/** Units written otherwise than after a space. */
const WRITTEN: Record<string, string> = { "°": "°", dBA: " dB" }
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
  const [scale, prefix] = SCALED.has(unit) ? (PREFIXES.find(([s]) => largest >= s * (1 - 1e-9) && (s <= 1 || unit !== "s")) ?? PREFIXES[PREFIXES.length - 1]) : [1, ""]
  const decimals = Math.min(12, Math.max(0, Math.ceil(-Math.log10(step / scale) - 1e-9)))
  return (v) => {
    const text = (v / scale).toFixed(decimals)
    return `${Number(text) === 0 ? "0" : text}${WRITTEN[unit] ?? ` ${prefix}${unit}`}`.trimEnd()
  }
}

/** Writes a round value by itself: "20 Hz", "5 kHz". */
export const roundText = (v: number, unit: string) => writer(10 ** Math.floor(Math.log10(v) + 1e-9), v, unit)(v)

/** The power of ten in it. */
const power = (raw: number) => 10 ** Math.floor(Math.log10(raw))

/** Writes places on the axis of a view as finely as a pixel of it tells them apart. */
export const placeWriter = (from: number, to: number, pixels: number, unit: string) => writer(power((to - from) / Math.max(1, pixels)), Math.max(Math.abs(from), Math.abs(to)), unit)

/** What a place on the axis stands for: on a logarithmic one, the number it is the logarithm of. */
export const standsFor = ({ log }: Pick<Axis, "log">, place: number) => (log ? 10 ** place : place)

/** Writes what places in a view of the axis stand for, and how far apart two of them are, as finely as a pixel tells. */
export function axisWriter({ unit, log }: Pick<Axis, "unit" | "log">, from: number, to: number, pixels: number): { at: (place: number) => string; apart: (a: number, b: number) => string } {
  if (!log) {
    const write = placeWriter(from, to, pixels, unit)
    return { at: write, apart: (a, b) => write(b - a) }
  }
  const pixel = (v: number) => power((v * Math.LN10 * (to - from)) / Math.max(1, pixels))
  return {
    at: (place) => writer(pixel(10 ** place), 10 ** place, unit)(10 ** place),
    apart: (a, b) => {
      const [step, far] = [pixel(10 ** Math.max(a, b)), 10 ** b - 10 ** a]
      return writer(step, Math.max(step, Math.abs(far)), unit)(far)
    },
  }
}

/** A reading of a curve: "4.700 V", "-3.01 dB", "-45.0°". */
export function readingText(v: number, unit: Unit): string {
  if (unit === "V" || unit === "A") return formatSI(v, unit, 3)
  return writer(unit === "°" ? 0.1 : 0.01, Math.abs(v), unit)(v)
}

/** A gain as the plain number it is: "708 mV/V", "1.00 mA/V"; nothing for what is no gain. */
export function plainText(v: number, unit: Unit): string {
  if (unit !== "dB" && unit !== "dBA") return ""
  const plain = 10 ** (v / 20)
  return `${writer(power(plain) / 100, plain, unit === "dB" ? "V" : "A")(plain)}/V`
}

/** Points a curve may have and be drawn through all of them, however narrow the plot. */
const FEW = 1000

/**
 * The curve's line from `from` to `to`, that being `columns` pixels: every point while there are
 * few, and otherwise of each pixel the first, the lowest, the highest and the last, in the order
 * they come, which draws the same picture (M4: Jugel et al., 2014) with every needle in it. NaN
 * where it breaks off: only a sweep's do, which never have more than a few points.
 */
export function trace(c: Curve, from: number, to: number, columns: number, put: (x: number, v: number) => void) {
  if (!c.size || c.t[0] > to || c.t[c.size - 1] < from) return
  const { t, v } = c
  const scale = columns / (to - from)
  let i = pointFrom(c, from, false)
  const stop = pointFrom(c, to, true)
  if (t[0] < from) put(0, valueAt(c, from) ?? NaN)
  if (stop - i <= Math.max(FEW, 4 * columns)) for (; i < stop; i++) put((t[i] - from) * scale, v[i])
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
  if (t[c.size - 1] > to) put(columns, valueAt(c, to) ?? NaN)
}
