/** A drawing run the way the graph runs it (`src/sim/transient.ts`), its curves whole. */
import { circuitOf } from "@/schematic/circuit"
import { pinKey, type PartState, type PlacedObject, type Schematic } from "@/schematic/types"
import type { CurveSource, CurveSpec } from "@/sim/graph-curve"
import { TransientRun, type RatingWarning, type TransientState } from "@/sim/transient"

export type Curve = { t: number[]; v: number[] }
export type GraphRun = { state: TransientState; time: number; curves: Record<string, Curve>; missing: string[]; offline: string[]; warnings: RatingWarning[]; unsettled: { steps: number; first: number } | null; outrun: { refs: string[]; first: number } | null }

export const volts = (part: PlacedObject, pin: string, over?: [PlacedObject, string]): CurveSource => ({ kind: "voltage", a: pinKey(part.id, pin), b: over ? pinKey(over[0].id, over[1]) : null })
export const amps = (part: PlacedObject, pin: string): CurveSource => ({ kind: "pin", pin: pinKey(part.id, pin) })

/** `curves` of the drawing from power-on to `end`, handed over every `slice` milliseconds of the wall clock. */
export function graphRun(doc: Schematic, curves: Record<string, CurveSource>, end: number, { parts = doc.parts, slice = 50, maxPoints, celsius }: { parts?: Record<string, PartState>; slice?: number; maxPoints?: number; celsius?: number } = {}): GraphRun {
  const specs: CurveSpec[] = Object.entries(curves).map(([id, of]) => ({ id, of }))
  const run = new TransientRun({ circuit: circuitOf(doc), parts, curves: specs, end, celsius }, maxPoints)
  const out: GraphRun = { state: "running", time: 0, curves: {}, missing: run.missing, offline: run.offline, warnings: [], unsettled: null, outrun: null }
  for (const id in curves) if (!run.missing.includes(id)) out.curves[id] = { t: [], v: [] }
  try {
    while (out.state === "running") {
      out.state = run.advance(slice)
      const news = run.news()
      out.time = news.time
      out.unsettled = news.unsettled
      out.outrun = news.outrun
      out.warnings.push(...news.warnings)
      for (const { id, t, v } of news.curves)
        for (let i = 0; i < t.length; i++) {
          out.curves[id].t.push(t[i])
          out.curves[id].v.push(v[i])
        }
    }
  } finally {
    run.dispose()
  }
  return out
}

/** The curve's value at `t`, straight between its points; where it jumps, the value it jumps to. */
export function valueAt({ t, v }: Curve, at: number): number {
  let lo = 0
  let hi = t.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (t[mid] <= at) lo = mid
    else hi = mid - 1
  }
  if (lo === t.length - 1 || t[lo] === at) return v[lo]
  return v[lo] + ((v[lo + 1] - v[lo]) * (at - t[lo])) / (t[lo + 1] - t[lo])
}

/** Where the curve jumps: the time, the value before and the value after. */
export function jumpsOf({ t, v }: Curve): { t: number; from: number; to: number }[] {
  const out = []
  for (let i = 1; i < t.length; i++) if (t[i] === t[i - 1]) out.push({ t: t[i], from: v[i - 1], to: v[i] })
  return out
}
