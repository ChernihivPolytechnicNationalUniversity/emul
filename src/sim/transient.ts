import { espChipById } from "@/mcu/esp8266/chip"
import { damageText } from "@/schematic/damage"
import { getDef } from "@/schematic/registry"
import type { Bench } from "./bench"
import { refsOf } from "./dc"
import { NOMINAL } from "./devices"
import { AMP_FLOOR, CurveRecorder, VOLT_FLOOR, type CurvePoints, type CurveReader, type CurveSpec } from "./graph-curve"
import { SimLoop, type Probe } from "./loop"

/**
 * The graph's transient analysis: a bench of its own from power-on to `end`, firmware and logic
 * chips included, as fast as the thread goes. The bench on the field is not touched. Switches and
 * buttons stay where they stand for the whole run.
 */
export type TransientSetup = Bench & {
  curves: readonly CurveSpec[]
  /** Simulated seconds from power-on. */
  end: number
}

/** A part past a rating. On the bench it would have burnt out; here it works on, and is named once. */
export type RatingWarning = { object: string; ref: string; reason: string; at: number }

export type TransientNews = {
  time: number
  /** Each curve's points since the last news, and where it has got to past them. */
  curves: ({ id: string; tail: { t: number; v: number } | null } & CurvePoints)[]
  warnings: RatingWarning[]
  /** Steps the solver could not settle so far, and when the first was: the curves may be wrong there. */
  unsettled: { steps: number; first: number } | null
  /** The parts that switch faster than the solver follows, and when the first was found to: the curves may be wrong from there. */
  outrun: { refs: string[]; first: number } | null
}

/**
 * `full`: the curves hold as many points as a run may keep (`MAX_POINTS`), and it stopped there.
 * `stuck`: the solver no longer moves on from where it is.
 */
export type TransientState = "running" | "done" | "full" | "stuck"

/** Adaptive timing at Fine (timing.ts). */
const PRECISION = 2
/** What all curves of a run together may hold: 32 MB of points, more than a screen can show at any zoom worth having. */
export const MAX_POINTS = 2_000_000

export class TransientRun {
  /** Curves whose pin or wire is not in the circuit. */
  readonly missing: string[]
  /** Boards with Wi-Fi. The networks of the bench are the page's, which no run waits for: they find none. */
  readonly offline: string[]
  private readonly circuit: TransientSetup["circuit"]
  private readonly end: number
  private readonly loop = new SimLoop()
  private readonly ids: string[] = []
  private readonly recorder: CurveRecorder
  private warnings: RatingWarning[] = []
  private unsettled: { steps: number; first: number } | null = null
  private state: TransientState = "running"
  private readonly maxPoints: number

  constructor({ circuit, parts, curves, end, celsius = NOMINAL }: TransientSetup, maxPoints = MAX_POINTS) {
    this.circuit = circuit
    this.end = end
    this.maxPoints = maxPoints
    const loop = this.loop
    const defs = new Map(circuit.objects.map((o) => [o.id, getDef(o.def)]))
    this.offline = circuit.objects.filter((o) => espChipById(defs.get(o.id)?.chip ?? "")).map((o) => o.props?.ref || defs.get(o.id)!.name)
    loop.partsBreak = false
    loop.celsius = celsius
    loop.onFailure = (f) => this.warnings.push({ object: f.object, ref: f.ref, reason: damageText(defs.get(f.object), f.damage), at: loop.now.time })
    loop.onInstant = (time, jumped, strike) => {
      this.recorder.point(time, jumped, strike)
      if (loop.now.converged) return
      if (this.unsettled) this.unsettled.steps++
      else this.unsettled = { steps: 1, first: time }
    }
    loop.drawn = curves.map((c) => c.of)
    loop.setTiming({ mode: "adaptive", precision: PRECISION })
    loop.setDoc(circuit)
    loop.setParts(parts)
    // A probe brings a pin into the circuit that nothing else would (an MCU's, with nothing on it).
    loop.setProbes(curves.flatMap(({ id, of }): Probe[] => (of.kind === "voltage" ? [{ id, a: of.a, b: of.b }] : [])))
    loop.build()
    const read: { read: CurveReader; floor: number }[] = []
    this.missing = []
    for (const { id, of } of curves) {
      const reader = loop.curveReader(of)
      if (!reader) this.missing.push(id)
      else {
        this.ids.push(id)
        read.push({ read: reader, floor: of.kind === "voltage" ? VOLT_FLOOR : AMP_FLOOR })
      }
    }
    this.recorder = new CurveRecorder(read)
    loop.setRunning(true)
  }

  /** Run on for about `ms` milliseconds of the wall clock; how long that is changes nothing in the curves. */
  advance(ms: number): TransientState {
    if (this.state !== "running") return this.state
    const until = performance.now() + ms
    const from = this.loop.now.time
    const there = this.loop.runTo(this.end, () => this.recorder.kept >= this.maxPoints || performance.now() >= until)
    if (there) this.state = "done"
    else if (this.recorder.kept >= this.maxPoints) this.state = "full"
    else if (!(this.loop.now.time > from)) this.state = "stuck"
    if (this.state !== "running") this.recorder.end()
    return this.state
  }

  /** What there is to show since the last call. */
  news(): TransientNews {
    const { outrun } = this.loop
    return {
      time: this.loop.now.time,
      curves: this.recorder.lines.map((line, i) => ({ id: this.ids[i], tail: line.tail, ...line.take() })),
      warnings: this.warnings.splice(0),
      unsettled: this.unsettled && { ...this.unsettled },
      outrun: outrun.size ? { refs: refsOf(this.circuit, [...outrun.keys()]), first: Math.min(...outrun.values()) } : null,
    }
  }

  dispose() {
    this.loop.setRunning(false)
    this.loop.dispose()
  }
}
