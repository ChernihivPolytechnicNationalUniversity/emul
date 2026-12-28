import type { Circuit } from "@/schematic/circuit"
import { damageText } from "@/schematic/damage"
import { getDef } from "@/schematic/registry"
import type { Bench } from "./bench"
import { NOMINAL } from "./devices"
import type { CurveReader, CurveSpec } from "./graph-curve"
import { SimLoop, type HeldPins, type Probe, type Settled, type Snapshot } from "./loop"
import { fieldText, type SweepOption } from "./sweeps"

/**
 * The DC analysis: the circuit where it stays once everything that takes time is over. Capacitors
 * are open and coils are wires; a sine source stands at its offset and a pulse source at its low
 * level; a fuse that would trip has, a battery keeps the charge it was given. Logic gates answer
 * from their inputs. A microcontroller, a terminal and a chip with a memory have no DC state to
 * solve for: their pins are what the bench has them at (`HeldPins`).
 *
 * Every analysis is a bench of its own; the one on the field is not touched.
 */
export type DcBench = Bench & { held: HeldPins | null }

/** A part past a rating, were the circuit to stay there. */
export type DcWarning = { object: string; ref: string; reason: string }

/** What the bench reads at rest; NaN where it never does. `digital`: the logic chips solved with it, not those held. */
export type AtRest = Pick<Snapshot, "pinVoltage" | "pinCurrent" | "wireCurrent" | "readings" | "parts" | "digital">

export type OperatingPoint = {
  state: Settled["state"]
  /** Parts that keep switching, when it never comes to rest. */
  busy: string[]
  reads: AtRest
  /** AC and pulse sources, which stand at their DC value. */
  stilled: string[]
  /** Pins on the drawing's ground; none where it has no ground, and the voltages are against the first source's minus. */
  ground: string[]
  warnings: DcWarning[]
}

/** What a voltage and a current may still move by and count as at rest: V, A, and a share of either. */
const STILL_V = 1e-3
const STILL_A = 1e-6
const STILL_SHARE = 1e-3
const moves = (low: number, high: number, still: number) => high - low > Math.max(still, STILL_SHARE * Math.max(Math.abs(low), Math.abs(high)))

export function benchAtRest({ circuit, parts, held, celsius = NOMINAL }: DcBench, onRating: (w: DcWarning) => void): SimLoop {
  const loop = new SimLoop()
  const defs = new Map(circuit.objects.map((o) => [o.id, getDef(o.def)]))
  loop.dc = true
  loop.held = held
  loop.celsius = celsius
  loop.partsBreak = false
  loop.onFailure = (f) => onRating({ object: f.object, ref: f.ref, reason: damageText(defs.get(f.object), f.damage) })
  loop.setDoc(circuit)
  loop.setParts(parts)
  return loop
}

export const refsOf = (circuit: Circuit, ids: readonly string[]) => ids.map((id) => {
  const obj = circuit.objects.find((o) => o.id === id)
  return obj?.props?.ref || getDef(obj?.def ?? "")?.name || id
})

export function operatingPoint(bench: DcBench): OperatingPoint {
  const warnings: DcWarning[] = []
  const loop = benchAtRest(bench, (w) => warnings.push(w))
  try {
    const seen: AtRest[] = []
    const { state, busy } = loop.settle(() => seen.push(loop.snapshot(true)!))
    if (state === "rest") loop.judge()
    const { pinVoltage, pinCurrent, wireCurrent, readings, parts, digital } = loop.snapshot(true)!
    for (const key in bench.held?.pins) delete digital[key.slice(0, key.indexOf(":"))]
    const reads = { pinVoltage, pinCurrent, wireCurrent, readings, parts, digital }
    if (state !== "rest") blur(reads, seen, state === "unsolved")
    return { state, busy: refsOf(bench.circuit, busy), reads, stilled: refsOf(bench.circuit, loop.stilled()), ground: loop.groundPins(), warnings }
  } finally {
    loop.dispose()
  }
}

/** NaN for what moved while the circuit was watched, and for all of it when it has no solution. */
function blur(reads: AtRest, seen: readonly AtRest[], all: boolean) {
  const moved = (of: (r: AtRest) => number, still: number) => {
    let low = Infinity
    let high = -Infinity
    for (const r of seen) {
      const v = of(r)
      low = Math.min(low, v)
      high = Math.max(high, v)
    }
    return all || moves(low, high, still)
  }
  for (const key in reads.pinVoltage) if (moved((r) => r.pinVoltage[key], STILL_V)) reads.pinVoltage[key] = NaN
  for (const key in reads.pinCurrent) if (moved((r) => r.pinCurrent[key], STILL_A)) reads.pinCurrent[key] = NaN
  for (const key in reads.wireCurrent) if (moved((r) => r.wireCurrent[key], STILL_A)) reads.wireCurrent[key] = NaN
  reads.readings.forEach((reading, i) => {
    const amps = moved((r) => r.readings[i].current, STILL_A)
    const volts = moved((r) => r.readings[i].voltage, STILL_V)
    if (amps) reading.current = NaN
    if (volts) reading.voltage = NaN
    if (amps || volts) reading.power = NaN
  })
}

/** `points` values evenly spaced, the same ones either way, `from` the first. A circuit that remembers (a Schmitt trigger) is solved at each from where the last one left it, so the direction shows. */
export type Sweep = Pick<SweepOption, "objects" | "field"> & { from: number; to: number; points: number }

export type SweepSetup = DcBench & { curves: readonly CurveSpec[]; sweep: Sweep }

export type SweepNews = {
  /** The value it stands at. */
  at: number
  /** Every curve so far, by rising value; NaN where the circuit does not come to rest. */
  curves: { id: string; t: Float64Array; v: Float64Array }[]
  /** Ratings passed since the last news, and the first value each was. */
  warnings: (DcWarning & { at: number })[]
  /** Points without a solution so far, and at which value the first was. */
  unsolved: { points: number; first: number } | null
  /** Points the circuit did not come to rest at, the first value of them, and what kept switching. */
  restless: { points: number; first: number; busy: string[] } | null
}

export class SweepRun {
  /** Curves whose pin or wire is not in the circuit. */
  readonly missing: string[] = []
  /** AC and pulse sources, which stand at their DC value. */
  readonly stilled: string[]
  private readonly loop: SimLoop
  private readonly circuit: Circuit
  private readonly sweep: Sweep
  private readonly read: CurveReader[] = []
  private readonly ids: string[] = []
  private readonly at: Float64Array
  private readonly values: Float64Array[]
  private done = 0
  private warnings: SweepNews["warnings"] = []
  private unsolved: SweepNews["unsolved"] = null
  private restless: SweepNews["restless"] = null
  private readonly voltage: boolean[] = []

  constructor({ curves, sweep, ...bench }: SweepSetup) {
    this.sweep = sweep
    this.circuit = bench.circuit
    const [low, high, last] = [Math.min(sweep.from, sweep.to), Math.max(sweep.from, sweep.to), sweep.points - 1]
    this.at = Float64Array.from({ length: sweep.points }, (_, k) => low + ((high - low) * (sweep.to < sweep.from ? last - k : k)) / last)
    this.loop = benchAtRest(bench, (w) => this.warnings.push({ ...w, at: this.at[this.done] }))
    this.loop.setProbes(curves.flatMap(({ id, of }): Probe[] => (of.kind === "voltage" ? [{ id, a: of.a, b: of.b }] : [])))
    this.loop.build()
    this.stilled = refsOf(this.circuit, this.loop.stilled())
    for (const { id, of } of curves) {
      const reader = this.loop.curveReader(of)
      if (!reader) this.missing.push(id)
      else {
        this.ids.push(id)
        this.read.push(reader)
        this.voltage.push(of.kind === "voltage")
      }
    }
    this.values = this.ids.map(() => new Float64Array(sweep.points))
  }

  /** Sweep on for about `ms` milliseconds of the wall clock. */
  advance(ms: number): "running" | "done" {
    const until = performance.now() + ms
    while (this.done < this.at.length) {
      this.point(this.done)
      this.done++
      if (performance.now() >= until) break
    }
    return this.done < this.at.length ? "running" : "done"
  }

  private point(k: number) {
    const { loop, read, values } = this
    const at = this.at[k]
    for (const object of this.sweep.objects) loop.retune(object, { [this.sweep.field.key]: fieldText(this.sweep.field, at) })
    const low = read.map(() => Infinity)
    const high = read.map(() => -Infinity)
    const { state, busy } = loop.settle(() =>
      read.forEach((r, i) => {
        const v = r()
        low[i] = Math.min(low[i], v)
        high[i] = Math.max(high[i], v)
      }),
    )
    if (state === "rest") loop.judge()
    else if (state === "unsolved") this.unsolved = { points: (this.unsolved?.points ?? 0) + 1, first: this.unsolved?.first ?? at }
    else this.restless = { points: (this.restless?.points ?? 0) + 1, first: this.restless?.first ?? at, busy: this.restless?.busy ?? refsOf(this.circuit, busy) }
    read.forEach((r, i) => {
      const still = state === "rest" || (state === "restless" && !moves(low[i], high[i], this.voltage[i] ? STILL_V : STILL_A))
      values[i][k] = still ? r() : NaN
    })
  }

  /** The curves as they stand, and what else there is to say since the last call. */
  news(): SweepNews {
    const n = this.done
    const rising = this.sweep.to >= this.sweep.from
    const upTo = (a: Float64Array) => {
      const out = a.slice(0, n)
      return rising ? out : out.reverse()
    }
    return {
      at: this.at[Math.max(0, n - 1)],
      curves: this.ids.map((id, i) => ({ id, t: upTo(this.at), v: upTo(this.values[i]) })),
      warnings: this.warnings.splice(0),
      unsolved: this.unsolved,
      restless: this.restless,
    }
  }

  dispose() {
    this.loop.dispose()
  }
}
