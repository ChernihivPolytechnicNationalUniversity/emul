/**
 * The graph's recorder (`src/sim/graph-curve.ts`) on made-up solver steps, whose curves are known:
 * which points it keeps, and where it puts what a change moved at once.
 */
import { describe, expect, it } from "vitest"
import { CurveLine, CurveRecorder, landing, spent, VOLT_FLOOR } from "@/sim/graph-curve"

/** The value a curve drawn through the points has at `t`; at a jump, what it jumps to. */
function at(points: { t: ArrayLike<number>; v: ArrayLike<number> }, t: number) {
  let i = 0
  while (i < points.t.length - 1 && points.t[i + 1] <= t) i++
  if (i === points.t.length - 1 || points.t[i] === t) return points.v[i]
  return points.v[i] + ((points.v[i + 1] - points.v[i]) * (t - points.t[i])) / (points.t[i + 1] - points.t[i])
}

/** Instants a solver might land on: `first` after each change, growing by `growth` to `most`; a change at each of `changes`. */
function instants(changes: number[], end: number, first: number, growth: number, most: number) {
  const out: { t: number; jumped: boolean }[] = []
  changes.forEach((from, k) => {
    const to = changes[k + 1] ?? end
    let h = first
    for (let t = from, jumped = true; t < to; jumped = false) {
      t = t + h * 1.5 >= to ? to : t + h
      out.push({ t, jumped })
      h = Math.min(h * growth, most)
    }
  })
  return out
}

/** Curves given as functions of time, recorded at those instants. */
function record(curves: ((t: number) => number)[], steps: { t: number; jumped: boolean; strike?: Float64Array }[]) {
  let now = 0
  const recorder = new CurveRecorder(curves.map((f, i) => ({ read: (strike?: Float64Array) => (strike ? strike[i] : f(now)), floor: VOLT_FLOOR })))
  for (const { t, jumped, strike } of steps) {
    now = t
    recorder.point(t, jumped, strike ?? null)
  }
  recorder.end()
  return recorder.lines.map((line) => line.take())
}

describe("the points a curve keeps", () => {
  it("keeps the two ends of a straight line and of a curve at rest", () => {
    const line = new CurveLine(VOLT_FLOOR)
    for (let i = 0; i <= 1000; i++) line.lineTo(i * 1e-6, 2.5)
    for (let i = 1; i <= 1000; i++) line.lineTo(1e-3 + i * 1e-6, 2.5 + i * 1e-3)
    line.end()
    const { t, v } = line.take()
    expect(v.length).toBeLessThanOrEqual(4)
    expect([t[0], v[0]]).toEqual([0, 2.5])
    expect([t[t.length - 1], v[v.length - 1]]).toEqual([2e-3, 3.5])
  })

  it("leaves out no point the line drawn misses by more than 1/100,000 of what the curve spans", () => {
    const line = new CurveLine(VOLT_FLOOR)
    const all = { t: [] as number[], v: [] as number[] }
    for (let i = 0; i <= 20_000; i++) {
      const t = i * 1e-7
      all.t.push(t)
      all.v.push(5 * Math.sin(2 * Math.PI * 1000 * t) * Math.exp(-t / 1e-3))
      line.lineTo(t, all.v[i])
    }
    line.end()
    const kept = line.take()
    expect(kept.t.length).toBeLessThan(all.t.length / 20)
    // Every point kept is one the solver gave, not one made up in between.
    for (let i = 0; i < kept.t.length; i++) expect(kept.v[i], `${i}`).toBe(all.v[all.t.indexOf(kept.t[i])])
    let worst = 0
    for (let i = 0; i < all.t.length; i++) worst = Math.max(worst, Math.abs(at(kept, all.t[i]) - all.v[i]))
    expect(worst).toBeLessThan(2 * 1e-5 * line.spanWith(0))
  })

  it("does not keep a solver's rounding on a rail at rest", () => {
    const line = new CurveLine(VOLT_FLOOR)
    for (let i = 0; i <= 5000; i++) line.lineTo(i * 1e-6, 3.3 + (i % 2) * 1e-9)
    line.end()
    expect(line.kept).toBe(2)
  })

  it("hands over the points kept since it was last asked, and where the curve has got to", () => {
    const line = new CurveLine(VOLT_FLOOR)
    line.lineTo(0, 0)
    line.lineTo(1, 1)
    line.lineTo(2, 0)
    expect([...line.take().v]).toEqual([0, 1])
    expect(line.tail).toEqual({ t: 2, v: 0 })
    line.lineTo(3, 5)
    expect([...line.take().v]).toEqual([0])
    expect(line.kept).toBe(3)
  })
})

describe("where a change put a curve", () => {
  const tau = 100e-6
  const first = 0.004 * tau

  it("draws what jumped as a jump, to the value it jumped to, and what did not without one", () => {
    // A 5 V step into R and C at 0.2 ms, back at 0.7 ms: the current jumps and decays, the voltage bends.
    const changes = [0, 0.2e-3, 0.7e-3]
    const drive = (t: number) => (t > changes[1] && t <= changes[2] ? 5 : 0)
    const volts = (t: number) => (t <= changes[1] ? 0 : t <= changes[2] ? 5 * (1 - Math.exp(-(t - changes[1]) / tau)) : 5 * (1 - Math.exp(-5)) * Math.exp(-(t - changes[2]) / tau))
    const amps = (t: number) => (drive(t) - volts(t)) / 1000
    const [u, v, i] = record([drive, volts, amps], instants(changes, 1.2e-3, first, 1.4, 0.05 * tau))
    const jumps = (p: { t: Float64Array; v: Float64Array }) => [...p.t.keys()].filter((k) => k > 0 && p.t[k] === p.t[k - 1]).map((k) => [p.t[k], p.v[k - 1], p.v[k]])
    expect(jumps(v), "a capacitor's voltage never jumps").toEqual([])
    expect(jumps(u)).toEqual([[changes[1], 0, 5], [changes[2], 5, 0]])
    expect(jumps(i).map((j) => j[0])).toEqual([changes[1], changes[2]])
    expect(jumps(i)[0][1]).toBeNear(0, 1e-9)
    expect(jumps(i)[0][2], "5 V over 1 kΩ").toBeNearRel(5e-3, 1e-4)
    expect(jumps(i)[1][2], "the charge comes back").toBeNearRel(-5e-3 * (1 - Math.exp(-5)), 1e-4)
  })

  it("starts with what power brought, not with the dead bench before it", () => {
    const [rail, cap] = record([() => 5, (t) => 5 * (1 - Math.exp(-t / tau))], instants([0], 1e-3, first, 1.4, 0.05 * tau))
    expect([rail.t[0], rail.v[0]]).toEqual([0, 5])
    expect(rail.t).toHaveLength(2)
    expect(cap.t[0]).toBe(0)
    expect(cap.v[0]).toBeNear(0, 1e-3)
  })

  it("shows a charge spent within one step as a needle, not as a slope to the next point", () => {
    // 1 mA of rail current; for the 10 ns step after the change the solver holds a pin's charge level at 30 mA.
    const step = [{ t: 1e-3, jumped: true }, { t: 2e-3, jumped: false }, { t: 2e-3 + 10e-9, jumped: true }, { t: 2.1e-3, jumped: false }, { t: 3e-3, jumped: false }]
    const [i] = record([(t) => (t === step[2].t ? 30e-3 : 1e-3)], step)
    expect([...i.t]).toEqual([0, 2e-3, 2e-3, step[2].t, step[2].t, 3e-3])
    expect([...i.v]).toEqual([1e-3, 1e-3, 30e-3, 30e-3, 1e-3, 1e-3])
  })

  it("draws a gap's breakdown up to the voltage it broke down at", () => {
    // A coil let go: 12 V, a strike at 380 V within the step, the arc's 20 V after it.
    const steps = [{ t: 1e-3, jumped: true }, { t: 2e-3, jumped: false }, { t: 2e-3 + 50e-9, jumped: true, strike: Float64Array.of(380) }, { t: 2.01e-3, jumped: false }, { t: 3e-3, jumped: false }]
    const [v] = record([(t) => (t > 2e-3 ? 20 : 12)], steps)
    expect([...v.v]).toEqual([12, 12, 380, 20, 20])
    expect(v.t[2]).toBe(2e-3)
  })

  it("keeps each of two changes a step apart", () => {
    const steps = [{ t: 1e-3, jumped: true }, { t: 2e-3, jumped: false }, { t: 2e-3 + 1e-9, jumped: true }, { t: 2e-3 + 11e-9, jumped: true }, { t: 2.1e-3, jumped: false }, { t: 3e-3, jumped: false }]
    const [v] = record([(t) => (t <= 2e-3 ? 0 : t <= steps[2].t ? 3 : 1)], steps)
    expect([...v.t]).toEqual([0, 2e-3, 2e-3, steps[2].t, steps[2].t, 3e-3])
    expect([...v.v]).toEqual([0, 0, 3, 3, 1, 1])
  })
})

describe("the two rules of a jump", () => {
  it("carries the next step's slope back over the first", () => {
    expect(landing(0, 5, 5, 1, 1, 1e-6), "all of it at once").toBe(5)
    expect(landing(0, 1, 2, 1, 1, 1e-6), "a ramp from where it was").toBeNull()
    expect(landing(0, 4, 5, 1, 1, 1e-6), "3 at once, then a ramp").toBeNear(3, 1e-12)
    expect(landing(0, 1e-9, 5, 1, 1, 1e-6), "moved by less than can be told").toBeNull()
    expect(landing(0, 1, -9, 1, 1, 1e-6), "never far beyond where the step ends").toBe(1.25)
  })

  it("takes a charge as spent only where the next step takes back a good part of all there is to see", () => {
    expect(spent(0, 1, 0, 1)).toBe(true)
    expect(spent(0, 1, 0.8, 1), "a decay in progress").toBe(false)
    expect(spent(0, 1, 0, 100), "a ripple on a large curve").toBe(false)
    expect(spent(1, 0, 1, 1), "downward too").toBe(true)
  })
})
