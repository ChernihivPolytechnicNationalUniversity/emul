import { solveComplex } from "./complex-solve"
import { benchAtRest, refsOf, type DcBench, type DcWarning } from "./dc"
import { GMIN } from "./engine"
import type { CurveSpec } from "./graph-curve"
import type { Probe, Settled, SignalBench, SignalSum } from "./loop"

/**
 * The AC analysis: how the circuit answers a small signal of one of its sources, by frequency. It is
 * worked out about the circuit's DC operating point (`dc.ts`), with every part replaced by what it is
 * to a signal too small to move it from there; the other sources stand still, and so do logic levels.
 */
export type AcSetup = DcBench & {
  curves: readonly CurveSpec[]
  /** The objects whose sources are the input, all as one: 1 V, at a phase of 0. */
  inputs: readonly string[]
  /** Hz. */
  from: number
  to: number
}

export type AcResponse = {
  /** There is a response only about a circuit at rest. */
  state: Settled["state"]
  /** Parts that keep switching, when it never comes to rest. */
  busy: string[]
  /** Hz, rising. */
  f: Float64Array
  /** dB of the input's 1 V, for a current of 1 A for each volt, and degrees; NaN where nothing of the input arrives. */
  curves: { id: string; gain: Float64Array; phase: Float64Array }[]
  /** Curves nothing of the input arrives at, whatever the frequency. */
  silent: string[]
  /** Curves whose pin or wire is not in the circuit. */
  missing: string[]
  /** Parts the signal goes through that answer at any frequency here, where real ones do not. */
  ideal: string[]
  /** Parts past a rating at the operating point. */
  warnings: DcWarning[]
}

/** Points a decade that are always worked out, with one more between any two of them. */
const PER_DECADE = 10
/** What a straight line between two points may miss the curve by at half way, dB and degrees; past it the points come closer. */
const GAIN_MISS = 0.01
const PHASE_MISS = 0.1
/** Times the spacing is halved at most: a resonance a hundred thousandth of its frequency wide is still followed. */
const HALVINGS = 18
/**
 * The determinant turns by half a turn over a resonance, however narrow. More than this between two
 * points (rad) says there may be one that neither of them shows.
 */
const TURN = 1.5
/** What the solver's leak draws for each volt at a node that nothing else holds: anything smaller, in V or A, is no signal of the circuit's. */
const SILENT = GMIN
/** A part the signal goes through: this much of the input between two of its nodes at some frequency. */
const THROUGH = 1e-3

/** The nearest turn from one angle to another, rad. */
const turnTo = (from: number, to: number) => {
  const turn = (to - from) % (2 * Math.PI)
  return turn > Math.PI ? turn - 2 * Math.PI : turn <= -Math.PI ? turn + 2 * Math.PI : turn
}

/** The response at one frequency: its log10, the determinant's angle and every curve's gain (dB) and phase (rad). */
type Point = { x: number; turned: number; gain: Float64Array; phase: Float64Array }

/** Works out the response at 10^x Hz. `through`: takes the parts the signal was found to go through. */
function responder({ equations: { size, g, c, lags }, inputs, ideal }: SignalBench, sums: readonly SignalSum[], through: Set<string>) {
  const re = new Float64Array(size * size)
  const im = new Float64Array(size * size)
  const outRe = new Float64Array(size)
  const outIm = new Float64Array(size)
  const apart = (a: number, b: number) => Math.hypot((outRe[a] ?? 0) - (outRe[b] ?? 0), (outIm[a] ?? 0) - (outIm[b] ?? 0))
  return (x: number): Point => {
    const w = 2 * Math.PI * 10 ** x
    re.set(g)
    for (let i = 0; i < im.length; i++) im[i] = w * c[i]
    for (const { row, ohms, tau } of lags) {
      const share = ohms / (1 + (w * tau) ** 2)
      re[row * size + row] -= share
      im[row * size + row] += share * w * tau
    }
    outRe.fill(0)
    outIm.fill(0)
    for (const row of inputs) outRe[row] = 1
    const turned = solveComplex(re, im, outRe, outIm) ?? NaN
    const gain = new Float64Array(sums.length)
    const phase = new Float64Array(sums.length)
    sums.forEach((sum, i) => {
      let r = 0
      let j = 0
      for (const { at, times } of sum) {
        r += times * outRe[at]
        j += times * outIm[at]
      }
      const amplitude = Number.isNaN(turned) ? 0 : Math.hypot(r, j)
      gain[i] = amplitude > SILENT ? 20 * Math.log10(amplitude) : NaN
      phase[i] = amplitude > SILENT ? Math.atan2(j, r) : NaN
    })
    for (const { object, nodes } of ideal) if (!through.has(object) && nodes.some((node) => apart(node, nodes[0]) > THROUGH)) through.add(object)
    return { x, turned, gain, phase }
  }
}

/** Whether a line between two points misses one of the curves half way. */
function bends(a: Point, half: Point, b: Point): boolean {
  return half.gain.some(
    (gain, i) =>
      Math.abs(gain - (a.gain[i] + b.gain[i]) / 2) > GAIN_MISS ||
      Math.abs(turnTo(a.phase[i], half.phase[i]) - turnTo(half.phase[i], b.phase[i])) / 2 > (PHASE_MISS * Math.PI) / 180,
  )
}

/** The points between `from` and `to` (log10 of Hz), as close together as the curves need them. */
function sweep(at: (x: number) => Point, from: number, to: number): Point[] {
  const steps = Math.max(1, Math.ceil((to - from) * PER_DECADE))
  const points = [at(from)]
  const between = (a: Point, b: Point, halvings: number) => {
    const half = at((a.x + b.x) / 2)
    const bent = halvings > 0 && bends(a, half, b)
    if (bent || (halvings > 0 && Math.abs(turnTo(a.turned, half.turned)) > TURN)) between(a, half, halvings - 1)
    points.push(half)
    if (bent || (halvings > 0 && Math.abs(turnTo(half.turned, b.turned)) > TURN)) between(half, b, halvings - 1)
  }
  for (let k = 1; k <= steps; k++) {
    const last = points[points.length - 1]
    const next = at(from + ((to - from) * k) / steps)
    between(last, next, HALVINGS)
    points.push(next)
  }
  return points
}

/** Degrees that go on from point to point, starting between −180 and 180. */
function unrolled(phases: Float64Array): Float64Array {
  let last = NaN
  let total = 0
  return phases.map((phase) => {
    if (Number.isNaN(phase)) return NaN
    // Of the two ends an inverting amplifier could start at, the upper.
    total = Number.isNaN(last) ? (phase < -Math.PI + 1e-6 ? phase + 2 * Math.PI : phase) : total + turnTo(last, phase)
    last = phase
    return (total * 180) / Math.PI
  })
}

export function frequencyResponse({ curves, inputs, from, to, ...bench }: AcSetup): AcResponse {
  const warnings: DcWarning[] = []
  const loop = benchAtRest(bench, (w) => warnings.push(w))
  try {
    loop.setProbes(curves.flatMap(({ id, of }): Probe[] => (of.kind === "voltage" ? [{ id, a: of.a, b: of.b }] : [])))
    const { state, busy } = loop.settle()
    const none = { state, busy: refsOf(bench.circuit, busy), f: new Float64Array(0), curves: [], silent: [], missing: [], ideal: [], warnings }
    if (state !== "rest") return none
    loop.judge()
    const signal = loop.smallSignal(inputs, curves.map(({ of }) => of))
    if (!signal) return none
    const there = curves.flatMap(({ id }, i) => (signal.sums[i] ? [{ id, sum: signal.sums[i] }] : []))
    const through = new Set<string>()
    const points = sweep(responder(signal, there.map(({ sum }) => sum), through), Math.log10(from), Math.log10(to))
    const answers = there.map(({ id }, i) => ({ id, gain: Float64Array.from(points, (p) => p.gain[i]), phase: unrolled(Float64Array.from(points, (p) => p.phase[i])) }))
    const silent = answers.filter(({ gain }) => gain.every(Number.isNaN))
    return {
      ...none,
      f: Float64Array.from(points, (p) => 10 ** p.x),
      curves: answers.filter((a) => !silent.includes(a)),
      silent: silent.map(({ id }) => id),
      missing: curves.flatMap(({ id }, i) => (signal.sums[i] ? [] : [id])),
      ideal: refsOf(bench.circuit, [...through]),
    }
  } finally {
    loop.dispose()
  }
}
