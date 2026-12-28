/** A drawing run through the app's own loop, its pins' voltages over the run, and where a trace crosses a level. */
import { vi } from "vitest"
import type { Schematic } from "@/schematic/types"
import { Engine } from "@/sim/engine"
import { SimLoop } from "@/sim/loop"
import { DT } from "@/sim/speeds"
import type { TimingSettings } from "@/sim/timing"

/** The probes `keys` over `end` seconds from power-on: `x` the times, `ys[p]` probe p's volts, both at each trace bucket's end. From `then.at` on, or up to 20 ms after, it runs with `then.timing`. */
export async function runLoop(doc: Schematic, keys: readonly string[], end: number, timing: TimingSettings, bucket = DT, { then, createPart }: { then?: { at: number; timing: TimingSettings }; createPart?: SimLoop["createPart"] } = {}): Promise<{ x: Float64Array; ys: Float64Array[] }> {
  const loop = new SimLoop()
  if (createPart) loop.createPart = createPart
  loop.setTiming(timing)
  loop.setTraceBucket(bucket)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes(keys.map((a, i) => ({ id: `p${i}`, a, b: null })))
  loop.speed = 1
  loop.setRunning(true)
  await vi.waitUntil(() => !loop.booting, { interval: 10, timeout: 60_000 })
  let clock = 0
  loop.advance(clock)
  const x: number[] = []
  const ys: number[][] = keys.map(() => [])
  let time = 0
  try {
    while (time < end) {
      if (then && time >= then.at) loop.setTiming(then.timing)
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
      if (s.time <= time) throw new Error(`the loop stopped at ${s.time} s`)
      time = s.time
    }
  } finally {
    loop.setRunning(false)
    loop.dispose()
  }
  return { x: Float64Array.from(x), ys: ys.map((y) => Float64Array.from(y)) }
}

/** `doc` run to `end` as fast as it goes, in the steps of the bench or, `drawn`, of the graph; `each` is called after every one. It gives up after 10 s of the wall clock: a solver that cut its steps shorter without end would never come back. */
export function runThrough(doc: Schematic, end: number, timing: TimingSettings, { drawn = false, each }: { drawn?: boolean; each?: (loop: SimLoop) => void } = {}): SimLoop {
  const loop = new SimLoop()
  loop.partsBreak = false
  loop.setTiming(timing)
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  // A loop that hands its instants over draws them, so the steps are watched from outside.
  if (drawn) loop.onInstant = () => {}
  const givenUp = performance.now() + 10_000
  const step = Engine.prototype.step
  Engine.prototype.step = function (...args) {
    if (performance.now() > givenUp) throw new Error(`only ${this.time} s of ${end} s in 10 s`)
    const took = step.apply(this, args)
    each?.(loop)
    return took
  }
  try {
    if (!loop.runTo(end, () => false)) throw new Error(`the loop stopped at ${loop.now.time} s`)
  } finally {
    Engine.prototype.step = step
  }
  return loop
}

/** Sampled points, `x` ascending. */
export type Wave = { x: ArrayLike<number>; y: ArrayLike<number> }

export type Crossing = { t: number; rising: boolean }

/** Every time the wave passes `level`, straight between the samples on either side. */
export function crossings(w: Wave, level: number): Crossing[] {
  const out: Crossing[] = []
  let side = 0
  let lastX = NaN
  let lastY = NaN
  for (let i = 0; i < w.x.length; i++) {
    const y = w.y[i]
    const now = y > level ? 1 : y < level ? -1 : 0
    if (now !== 0 && side !== 0 && now !== side) {
      const t = lastY === y ? w.x[i] : lastX + ((w.x[i] - lastX) * (level - lastY)) / (y - lastY)
      out.push({ t, rising: now > side })
    }
    if (now !== 0) {
      side = now
      lastX = w.x[i]
      lastY = y
    }
  }
  return out
}
