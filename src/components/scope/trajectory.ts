import { brightness, type BeamSettings, type Phosphor } from "./phosphor"

type Point = { x: number; y: number }

function sinc(x: number) {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
}

// Normalised 16-tap, squared Lanczos window. Reuse the sub-sample phases
// across channels. Never wrap samples at the ends of a live recording.
function kernel(factor: number) {
  return Array.from({ length: factor }, (_, phase) => {
    const weights = Float64Array.from({ length: 16 }, (_, j) => {
      const d = j - 7 - phase / factor
      return sinc(d) * sinc(d / 8) ** 2
    })
    const sum = weights.reduce((a, b) => a + b, 0)
    return weights.map((w) => w / sum)
  })
}

const kernels = { 1: [], 4: kernel(4), 6: kernel(6) }

function interpolate(points: Point[], i: number, phase: number, factor: BeamSettings["factor"], xy: boolean) {
  const a = points[i],
    b = points[i + 1]
  if (phase === 0) return a
  if (phase === factor) return b
  const t = phase / factor
  let x = a.x + (b.x - a.x) * t
  let y = a.y + (b.y - a.y) * t
  if (i >= 7 && i + 8 < points.length) {
    const weights = kernels[factor][phase]
    let u = 0,
      v = 0
    for (let j = 0; j < weights.length; j++) {
      const p = points[i - 7 + j]
      if (xy) u += p.x * weights[j]
      v += p.y * weights[j]
    }
    if (xy) x = u
    // Do not invent a voltage peak on a pulse or a flat digital trace.
    if (xy || (v - a.y) * (v - b.y) <= 0) y = v
  } else if (xy && points.length >= 3) {
    // One-sided tangents at the live head, without reading future samples.
    const c = points[i - 1],
      d = points[i + 2]
    const p = (t * (1 - t) * (1 - t)) / 2,
      q = (t * t * (1 - t)) / 2
    if (c) {
      x += p * (2 * a.x - b.x - c.x)
      y += p * (2 * a.y - b.y - c.y)
    }
    if (d) {
      x += q * (2 * b.x - a.x - d.x)
      y += q * (2 * b.y - a.y - d.y)
    }
  }
  return { x, y }
}

/** Reconstruct only contiguous runs and clip the last chord at the fractional
 * reveal position. Subdividing a chord also divides its dwell time. */
export function drawTrail(
  beam: Phosphor,
  from: number,
  head: number,
  n: number,
  pitch: number,
  persistence: number,
  sweep: boolean,
  point: (i: number, light: number) => Point | null,
  factor: BeamSettings["factor"] = 1,
  history = 1,
  dot = true,
) {
  const xy = !sweep && !!persistence
  const start = history < 1 ? Math.max(from, head - n * history) : from
  const run: Point[] = []
  let spot: Point | null = null
  let first = 0
  function trace() {
    for (let i = 0; i + 1 < run.length; i++) {
      const j = first + i
      const a = run[i],
        b = run[i + 1]
      const begin = Math.max(0, start - j),
        stop = Math.min(1, head - j)
      const parts = !xy && a.y === b.y ? 1 : factor
      let left = a
      for (let k = 0; k < parts; k++) {
        const right = interpolate(run, i, k + 1, parts, xy)
        const lo = Math.max(0, begin * parts - k),
          hi = Math.min(1, stop * parts - k)
        if (hi >= 0 && j + (k + 1) / parts >= head && j + k / parts <= head) {
          spot = { x: left.x + hi * (right.x - left.x), y: left.y + hi * (right.y - left.y) }
        }
        if (hi > lo) {
          const x = left.x + lo * (right.x - left.x),
            y = left.y + lo * (right.y - left.y)
          const u = left.x + hi * (right.x - left.x),
            v = left.y + hi * (right.y - left.y)
          const dt = (hi - lo) / parts
          const age = Math.max(0, head - j - (k + hi) / parts) / n
          const light = persistence ? brightness(age, persistence) : 1
          beam.line(x, y, u, v, pitch * dt, light, age)
        }
        left = right
      }
    }
    run.length = 0
  }
  for (let i = Math.floor(start); i <= Math.ceil(head); i++) {
    const light = persistence ? brightness(Math.max(0, head - i) / n, persistence) : 1
    const p = point(i, light)
    if (!p || (sweep && run.length && p.x <= run[run.length - 1].x)) trace()
    if (i === Math.floor(head)) spot = p
    if (p) {
      if (!run.length) first = i
      run.push(p)
    }
  }
  trace()
  if (dot && spot && persistence) beam.spot(spot.x, spot.y)
}
