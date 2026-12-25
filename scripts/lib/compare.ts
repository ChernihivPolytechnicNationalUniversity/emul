/**
 * One circuit in εmul and in a reference simulator, compared pin by pin (scripts/tina.ts `compare`).
 * εmul runs either through the app's own loop at its timing (`runLoop`: what a user sees) or
 * through the bare solver at a fixed step (`runSolver`: no digital parts, no MCUs); each pin's
 * samples are then read against the reference curve (`comparePin`).
 */
import type { Schematic } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { SimLoop } from "@/sim/loop"
import { GROUND, type Netlist } from "@/sim/netlist"
import { DT } from "@/sim/speeds"
import type { TimingSettings } from "@/sim/timing"
import { crossings, deviation, matchEdges, type Deviation, type EdgeMatch, type Wave } from "./curves"

/** εmul's samples: `x` the times, `ys[p]` probe p's volts at them. */
export type Samples = { x: Float64Array; ys: Float64Array[]; label: string; seconds: number }

/** εmul through the app's loop: the scope's trace at `bucket`, simultaneous samples at each bucket's end. */
export async function runLoop(doc: Schematic, keys: readonly string[], end: number, timing: TimingSettings, bucket = DT): Promise<Samples> {
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setTraceBucket(bucket)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes(keys.map((a, i) => ({ id: `p${i}`, a, b: null })))
  loop.speed = 1
  loop.setRunning(true)
  while (loop.booting) await new Promise((r) => setTimeout(r, 10))
  const wall0 = performance.now()
  let clock = 0
  loop.advance(clock)
  const x: number[] = []
  const ys: number[][] = keys.map(() => [])
  let time = 0
  try {
    while (time < end) {
      // Wall milliseconds at speed 1 are simulated milliseconds; a tick at most 20 of them.
      clock += Math.max(DT, Math.min(0.02, end - time + DT)) * 1000
      loop.advance(clock)
      const s = loop.snapshot()!
      const tr = s.trace
      for (let k = 0; k < tr.count; k++) {
        const t = tr.start + (k + 1) * tr.bucket
        if (t > end + 1e-12) break
        x.push(t)
        for (let p = 0; p < keys.length; p++) ys[p].push(tr.samples ? tr.samples[k * keys.length + p] : NaN)
      }
      if (s.time <= time) throw new Error(`εmul's loop stopped at ${s.time} s`)
      time = s.time
    }
  } finally {
    loop.setRunning(false)
    loop.dispose()
  }
  const label = timing.mode === "adaptive" ? `adaptive, precision ${timing.precision}` : `fixed ${DT * 1e6} µs step`
  return { x: Float64Array.from(x), ys: ys.map((y) => Float64Array.from(y)), label: `εmul loop (${label})`, seconds: (performance.now() - wall0) / 1000 }
}

/** εmul's bare solver at a fixed step: no loop, so no digital parts, MCUs or bouncing contacts. */
export function runSolver(doc: Schematic, netlist: Netlist, nets: readonly number[], end: number, dt: number): Samples & { unconverged: number } {
  const wall0 = performance.now()
  const e = new Engine(netlist)
  const parts = doc.parts ?? {}
  const read = (key: string) => parts[key] ?? {}
  const steps = Math.ceil(end / dt - 1e-9)
  const x = new Float64Array(steps)
  const ys = nets.map(() => new Float64Array(steps))
  let unconverged = 0
  for (let k = 0; k < steps; k++) {
    e.step(dt, read)
    if (!e.converged) unconverged++
    x[k] = e.time
    for (let p = 0; p < nets.length; p++) ys[p][k] = nets[p] === GROUND ? 0 : e.v[nets[p]]
  }
  return { x, ys, label: `εmul solver (fixed ${dt * 1e6} µs step)`, seconds: (performance.now() - wall0) / 1000, unconverged }
}

export type PinComparison = {
  /** The reference's range over the span. */
  lo: number
  hi: number
  /** εmul's samples against the reference: everywhere, and away from the reference's edges. */
  dev: Deviation
  calm: Deviation
  /** The level edges were read at (NaN: the reference does not swing), and the edges paired. */
  level: number
  edges: EdgeMatch | null
}

/**
 * εmul's samples of one pin against the reference curve over [from, end]: the deviation, the
 * deviation leaving out the samples within a sample and a half of a reference edge, and the edges
 * at `level` (default: halfway through the reference's swing, when it swings over 0.1 V).
 */
export function comparePin(mine: Wave, ref: Wave, from: number, end: number, level?: number): PinComparison {
  const spacing = mine.x.length > 1 ? (mine.x[mine.x.length - 1] - mine.x[0]) / (mine.x.length - 1) : DT
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < ref.y.length; i++)
    if (ref.x[i] >= from && ref.x[i] <= end) {
      lo = Math.min(lo, ref.y[i])
      hi = Math.max(hi, ref.y[i])
    }
  const dev = deviation(mine, ref, from, end)
  const at = level ?? (hi - lo > 0.1 ? (lo + hi) / 2 : NaN)
  const after = (c: { t: number }) => c.t >= from
  const refEdges = Number.isNaN(at) ? [] : crossings(ref, at).filter(after)
  const edges = Number.isNaN(at) ? null : matchEdges(crossings(mine, at).filter(after), refEdges)
  const calm = refEdges.length ? deviation(mine, ref, from, end, refEdges.map((c) => c.t), 1.5 * spacing) : dev
  return { lo, hi, dev, calm, level: at, edges }
}
