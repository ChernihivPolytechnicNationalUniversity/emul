/**
 * Waveforms as sampled points (`x` ascending), and how two of them differ: a value read between
 * samples, where a level is crossed, and the deviation of one from a reference over a span.
 */

export type Wave = { x: ArrayLike<number>; y: ArrayLike<number> }

/** The value at `t`, straight between the samples around it; the end value past either end. */
export function valueAt(w: Wave, t: number): number {
  const n = w.x.length
  if (!n) return NaN
  if (t <= w.x[0]) return w.y[0]
  if (t >= w.x[n - 1]) return w.y[n - 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (w.x[mid] <= t) lo = mid
    else hi = mid
  }
  const span = w.x[hi] - w.x[lo]
  return span > 0 ? w.y[lo] + ((w.y[hi] - w.y[lo]) * (t - w.x[lo])) / span : w.y[hi]
}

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

export type Deviation = {
  /** The largest |a − ref| over the span, and where. */
  max: number
  at: number
  rms: number
  /** Samples of `a` it was taken at. */
  samples: number
}

/**
 * How far `a` lies from `ref`, read at `a`'s own samples in [from, to]; `ref` between its samples.
 * Samples within `margin` of a time in `skip` (ascending; the edges, say) are left out.
 */
export function deviation(a: Wave, ref: Wave, from = -Infinity, to = Infinity, skip: readonly number[] = [], margin = 0): Deviation {
  let max = 0
  let at = NaN
  let sum = 0
  let samples = 0
  for (let i = 0; i < a.x.length; i++) {
    const t = a.x[i]
    if (t < from || t > to) continue
    if (skip.length) {
      const k = nearest(skip, t)
      if (Math.abs(skip[k] - t) <= margin) continue
    }
    const d = a.y[i] - valueAt(ref, t)
    if (Math.abs(d) > max || Number.isNaN(at)) {
      max = Math.abs(d)
      at = t
    }
    sum += d * d
    samples++
  }
  return { max, at, rms: samples ? Math.sqrt(sum / samples) : NaN, samples }
}

export type EdgeMatch = {
  /** Crossings in each wave. */
  count: number
  refCount: number
  /** Matched pairs: `delta` is a − ref, seconds. */
  pairs: { ref: number; t: number; rising: boolean; delta: number }[]
  /** The largest |delta| and the mean delta over the pairs. */
  worst: number
  mean: number
}

/** The index of the time in `ts` (ascending) nearest `t`; -1 when there is none. */
function nearest(ts: readonly number[], t: number): number {
  if (!ts.length) return -1
  let lo = 0
  let hi = ts.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= t) lo = mid
    else hi = mid
  }
  return Math.abs(ts[hi] - t) < Math.abs(ts[lo] - t) ? hi : lo
}

/**
 * Pairs crossings of `a` and `ref` in the same direction that are each other's nearest, no further
 * apart than `reach` seconds. An edge one of them has and the other lacks (a source that starts
 * high in one and rises at t = 0+ in the other) stays unpaired instead of shifting every pair after
 * it by a period; it shows as the difference between the counts.
 */
export function matchEdges(a: readonly Crossing[], ref: readonly Crossing[], reach = Infinity): EdgeMatch {
  const pairs: EdgeMatch["pairs"] = []
  for (const rising of [true, false]) {
    const as = a.filter((c) => c.rising === rising).map((c) => c.t)
    const rs = ref.filter((c) => c.rising === rising).map((c) => c.t)
    for (let k = 0; k < rs.length; k++) {
      const i = nearest(as, rs[k])
      if (i < 0 || nearest(rs, as[i]) !== k || Math.abs(as[i] - rs[k]) > reach) continue
      pairs.push({ ref: rs[k], t: as[i], rising, delta: as[i] - rs[k] })
    }
  }
  pairs.sort((p, q) => p.ref - q.ref)
  const worst = pairs.reduce((m, p) => Math.max(m, Math.abs(p.delta)), 0)
  const mean = pairs.length ? pairs.reduce((s, p) => s + p.delta, 0) / pairs.length : NaN
  return { count: a.length, refCount: ref.length, pairs, worst, mean }
}
