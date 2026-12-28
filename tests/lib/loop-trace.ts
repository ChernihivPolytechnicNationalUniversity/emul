/** A drawing run through the app's own loop, its pins' voltages over the run, and where a trace crosses a level. */
import { vi } from "vitest"
import type { Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { DT } from "@/sim/speeds"
import type { TimingSettings } from "@/sim/timing"

/** The probes `keys` over `end` seconds from power-on: `x` the times, `ys[p]` probe p's volts, both at each trace bucket's end. */
export async function runLoop(doc: Schematic, keys: readonly string[], end: number, timing: TimingSettings, bucket = DT, createPart?: SimLoop["createPart"]): Promise<{ x: Float64Array; ys: Float64Array[] }> {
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
