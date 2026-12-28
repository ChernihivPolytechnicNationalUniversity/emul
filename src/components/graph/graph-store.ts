import type { AcResponse } from "@/sim/ac"
import type { CurvePoints } from "@/sim/graph-curve"
import type { DcWarning, SweepNews } from "@/sim/dc"
import type { HeldPins } from "@/sim/loop"
import type { SweepOption } from "@/sim/sweeps"
import type { TransientNews, TransientState } from "@/sim/transient"
import type { View } from "@/components/logic/view-gesture"
import type { GraphChannel } from "./channels"
import type { Unit } from "./curve-math"
import { optionKey, usualRange, type SweepRange } from "./sweep-settings"

/** A curve as it was recorded: straight lines between its points, two of them at one instant where it jumps. NaN: a gap, where a sweep found the circuit does not come to rest. */
export class Curve {
  t = new Float64Array(1024)
  v = new Float64Array(1024)
  /** How many points it has. The last is where the run stands, until the points after it say it is needed. */
  size = 0
  /** What all of it spans. */
  low = Infinity
  high = -Infinity
  private kept = 0

  add({ t, v }: CurvePoints, tail: { t: number; v: number } | null) {
    const kept = this.kept + t.length
    if (kept + 1 > this.t.length) {
      const room = Math.max(kept + 1, this.t.length * 2)
      this.t = grown(this.t, room)
      this.v = grown(this.v, room)
    }
    this.t.set(t, this.kept)
    this.v.set(v, this.kept)
    this.kept = this.size = kept
    for (const at of v) this.span(at)
    if (!tail) return
    this.span(tail.v)
    this.t[kept] = tail.t
    this.v[kept] = tail.v
    this.size++
  }

  /** All of it anew. */
  set({ t, v }: CurvePoints) {
    this.kept = this.size = 0
    this.low = Infinity
    this.high = -Infinity
    this.add({ t, v }, null)
  }

  /** Turn its sign round. */
  turn() {
    for (let i = 0; i < this.size; i++) this.v[i] = -this.v[i]
    ;[this.low, this.high] = [-this.high, -this.low]
  }

  /** Lift all of it by so much. */
  lift(by: number) {
    for (let i = 0; i < this.size; i++) this.v[i] += by
    this.low += by
    this.high += by
  }

  private span(v: number) {
    if (v < this.low) this.low = v
    if (v > this.high) this.high = v
  }
}

function grown(old: Float64Array, room: number) {
  const next = new Float64Array(room)
  next.set(old)
  return next
}

/** `stopped`: by the user, what there was by then stays. `failed`: the run broke, `error` says how. */
export type RunState = "none" | TransientState | "stopped" | "failed"

/**
 * What the curves lie over: the time of a run, the setting that a sweep takes through its range, or
 * the frequency of a signal. `closest`: the narrowest view of it. `log`: its places, these and the
 * curves', are the decimal logarithms of what they stand for.
 */
export type Axis = { name: string; unit: string; from: number; to: number; closest: number; log?: boolean }

/** What the tab shows of the curves, as it was left. */
export type GraphLook = {
  /** Null: all of the run. */
  view: View | null
  /** Where on the axis cursors A and B are. */
  cursors: readonly [number, number] | null
  /** Curves out of sight. */
  hidden: ReadonlySet<string>
}

const PLAIN: GraphLook = { view: null, cursors: null, hidden: new Set() }

/** What a run needs to know of a channel: its curve, and whether it is shown with its sign the other way than the solver has it. */
type Asked = Pick<GraphChannel, "curve" | "turned">

/**
 * An analysis' last run and how the tab shows it. Outside React: points come ten times a second and
 * only the plot reads them; and here they stay while the tab is closed.
 */
export abstract class GraphStore {
  state: RunState = "none"
  /** Parts past a rating, and where on the axis that was, if it was at one place of it. */
  warnings: (DcWarning & { at?: number })[] = []
  /** The curves the run was asked for. */
  asked: ReadonlySet<string> = new Set()
  /** Curves whose pin or wire was not in the circuit. */
  missing: readonly string[] = []
  error = ""
  look = PLAIN
  version = 0
  abstract get axis(): Axis
  /** How far along the run is, from 0 to 1. */
  abstract get progress(): number
  protected readonly curves = new Map<string, Curve>()
  /** Curves shown with their sign the other way than the solver has it. */
  protected turned = new Set<string>()
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion = () => this.version

  get running() {
    return this.state === "running"
  }

  curve(id: string): Curve | undefined {
    return this.curves.get(id)
  }

  /** What there is to draw for a pin or a wire measured in `unit`. */
  traces(id: string, unit: Unit): { unit: Unit; curve: Curve }[] {
    const curve = this.curves.get(id)
    return curve?.size ? [{ unit, curve }] : []
  }

  /** Another bench is on the field: nothing here is of it. */
  clear() {
    this.look = PLAIN
    this.reset("none", [])
    this.changed()
  }

  protected reset(state: RunState, asked: readonly Asked[]) {
    this.curves.clear()
    this.asked = new Set(asked.map((c) => c.curve))
    this.turned = new Set(asked.flatMap((c) => (c.turned ? [c.curve] : [])))
    this.warnings = []
    this.missing = []
    this.error = ""
    this.state = state
  }

  /** The curve to put news in. */
  protected curveFor(id: string): Curve {
    let curve = this.curves.get(id)
    if (!curve) this.curves.set(id, (curve = new Curve()))
    return curve
  }

  /** Show a curve with its sign the other way than so far. */
  turn(id: string) {
    if (!this.turned.delete(id)) this.turned.add(id)
    this.turnCurve(id)
    this.changed()
  }

  protected turnCurve(id: string) {
    this.curves.get(id)?.turn()
  }

  stopped() {
    this.state = "stopped"
    this.changed()
  }

  fail(error: string) {
    this.state = "failed"
    this.error = error
    this.changed()
  }

  setLook(look: Partial<GraphLook>) {
    this.look = { ...this.look, ...look }
    this.changed()
  }

  protected changed() {
    this.version++
    for (const l of this.listeners) l()
  }
}

/** The values with the other sign, in place. */
function negated(v: Float64Array) {
  for (let i = 0; i < v.length; i++) v[i] = -v[i]
}

/** How far a run goes unless told otherwise: a mains half-wave, a dozen PWM periods. */
const DEFAULT_END = 10e-3

/** Zoomed in as far as this share of a run, and no further than the nanoseconds the solver steps in. */
const CLOSEST = 1e-7
const STEP = 1e-9

/** The circuit over time from power-on. */
export class TransientStore extends GraphStore {
  readonly kind = "transient"
  /** Simulated seconds the run was asked for, and where it stands. */
  end = 0
  time = 0
  unsettled: TransientNews["unsettled"] = null
  outrun: TransientNews["outrun"] = null
  /** Boards with Wi-Fi, which find no network in a run. */
  offline: readonly string[] = []
  /** Simulated seconds the next run is to go. */
  until = DEFAULT_END

  get axis(): Axis {
    return { name: "Time", unit: "s", from: 0, to: this.end, closest: Math.max(STEP, this.end * CLOSEST) }
  }

  get progress() {
    return this.end ? this.time / this.end : 0
  }

  begin(end: number, asked: readonly Asked[]) {
    // Another length is another picture; the same one keeps the view, to see what a changed part does there.
    if (end !== this.end) this.look = { ...this.look, view: null, cursors: null }
    this.reset("running", asked)
    this.end = end
    this.changed()
  }

  protected reset(state: RunState, asked: readonly Asked[]) {
    super.reset(state, asked)
    this.end = 0
    this.time = 0
    this.unsettled = null
    this.outrun = null
    this.offline = []
  }

  /** The run has its bench; its first news follows. */
  begun({ missing, offline }: { missing: readonly string[]; offline: readonly string[] }) {
    this.missing = missing
    this.offline = offline
  }

  take(news: TransientNews, state: TransientState) {
    for (const { id, t, v, tail } of news.curves) {
      const back = this.turned.has(id)
      if (back) negated(v)
      this.curveFor(id).add({ t, v }, tail && back ? { t: tail.t, v: -tail.v } : tail)
    }
    this.time = news.time
    this.warnings.push(...news.warnings)
    this.unsettled = news.unsettled
    this.outrun = news.outrun
    this.state = state
    this.changed()
  }

  setUntil(until: number) {
    this.until = until
    this.changed()
  }
}

const NOWHERE: Axis = { name: "", unit: "", from: 0, to: 0, closest: 0 }

/** An analysis of the circuit at rest that takes something chosen from a list through a range. */
export abstract class RestStore extends GraphStore {
  axis = NOWHERE
  /** What the bench's boards were held at. */
  held: HeldPins | null = null
  /** What the next run takes through its range, by its key; null: the first there is. */
  chosen: string | null = null

  /** What was chosen was of the bench that went. */
  clear() {
    this.chosen = null
    super.clear()
  }

  /** A run over this axis; the view stays on the same one. */
  protected start(axis: Axis, asked: readonly Asked[]) {
    if ((["name", "unit", "from", "to"] as const).some((k) => axis[k] !== this.axis[k])) this.look = { ...this.look, view: null, cursors: null }
    this.reset("running", asked)
    this.axis = axis
  }

  protected reset(state: RunState, asked: readonly Asked[]) {
    super.reset(state, asked)
    this.axis = NOWHERE
    this.held = null
  }

  holds(held: HeldPins | null) {
    this.held = held
  }

  choose(key: string) {
    this.chosen = key
    this.changed()
  }
}

/** A view a twentieth as wide as two points of a sweep are apart shows a straight line. */
const CLOSEST_SWEPT = 1e-4

/** The circuit at rest, over one of its settings. */
export class SweepStore extends RestStore {
  readonly kind = "sweep"
  unsolved: SweepNews["unsolved"] = null
  restless: SweepNews["restless"] = null
  /** AC and pulse sources, which stood at their DC value. */
  stilled: readonly string[] = []
  /** The ranges set by hand, by option. */
  private readonly ranges = new Map<string, SweepRange>()
  /** The last sweep's: where it started, which may be the higher value, where it ends, and where it has got to. */
  range: SweepRange = { from: 0, to: 0 }
  at = 0

  get progress() {
    const { from, to } = this.range
    return to === from ? 0 : (this.at - from) / (to - from)
  }

  /** The range the next sweep takes this through. */
  rangeOf(option: SweepOption): SweepRange {
    return this.ranges.get(optionKey(option)) ?? usualRange(option)
  }

  clear() {
    this.ranges.clear()
    super.clear()
  }

  begin(name: string, unit: string, range: SweepRange, asked: readonly Asked[]) {
    const [from, to] = [Math.min(range.from, range.to), Math.max(range.from, range.to)]
    this.start({ name, unit, from, to, closest: (to - from) * CLOSEST_SWEPT }, asked)
    this.range = range
    this.at = range.from
    this.changed()
  }

  protected reset(state: RunState, asked: readonly Asked[]) {
    super.reset(state, asked)
    this.unsolved = null
    this.restless = null
    this.stilled = []
  }

  /** The sweep has its bench; its first news follows. */
  begun({ missing, stilled }: { missing: readonly string[]; stilled: readonly string[] }) {
    this.missing = missing
    this.stilled = stilled
  }

  take(news: SweepNews, state: "running" | "done") {
    for (const { id, t, v } of news.curves) {
      if (this.turned.has(id)) negated(v)
      this.curveFor(id).set({ t, v })
    }
    this.at = news.at
    this.warnings.push(...news.warnings)
    this.unsolved = news.unsolved
    this.restless = news.restless
    this.state = state
    this.changed()
  }

  setRange(option: string, range: SweepRange) {
    this.ranges.set(option, range)
    this.changed()
  }
}

/** From below what one hears to where the parts here are no longer like real ones, Hz. */
const USUAL_BAND: SweepRange = { from: 10, to: 1e6 }
/** Of a decade, the narrowest view: twice as wide as the sharpest resonance the analysis follows. */
const CLOSEST_AC = 1e-5

/** How the circuit at rest answers a small signal of one of its sources, over the signal's frequency. Gains are its `curves`. */
export class AcStore extends RestStore {
  readonly kind = "ac"
  private readonly phases = new Map<string, Curve>()
  /** Whether there was a rest to work it out about, and what kept the circuit from one. */
  rest: AcResponse["state"] = "rest"
  busy: readonly string[] = []
  /** Curves that nothing of the input arrives at. */
  silent: readonly string[] = []
  /** Parts that answer at any frequency here, where real ones do not. */
  ideal: readonly string[] = []
  /** What the last run had for its input. */
  input = ""
  /** The frequencies the next run goes through. */
  band = USUAL_BAND

  /** It is over in milliseconds. */
  get progress() {
    return this.running ? 0 : 1
  }

  traces(id: string, unit: Unit) {
    const phase = this.phases.get(id)
    return [...super.traces(id, unit === "A" ? "dBA" : "dB"), ...(phase ? [{ unit: "°" as const, curve: phase }] : [])]
  }

  begin(input: string, { from, to }: SweepRange, asked: readonly Asked[]) {
    this.start({ name: "Frequency", unit: "Hz", from: Math.log10(Math.min(from, to)), to: Math.log10(Math.max(from, to)), closest: CLOSEST_AC, log: true }, asked)
    this.input = input
    this.changed()
  }

  protected reset(state: RunState, asked: readonly Asked[]) {
    super.reset(state, asked)
    this.phases.clear()
    this.rest = "rest"
    this.busy = []
    this.silent = []
    this.ideal = []
    this.input = ""
  }

  take({ state, busy, f, curves, silent, missing, ideal, warnings }: AcResponse) {
    const t = f.map(Math.log10)
    for (const { id, gain, phase } of curves) {
      this.curveFor(id).set({ t, v: gain })
      const angle = new Curve()
      angle.set({ t, v: phase })
      this.phases.set(id, angle)
      if (this.turned.has(id)) this.turnCurve(id)
    }
    this.rest = state
    this.busy = busy
    this.silent = silent
    this.missing = missing
    this.ideal = ideal
    this.warnings = warnings
    this.state = "done"
    this.changed()
  }

  /** The other sign is half a turn of the phase, which starts between −180° and 180° as before. */
  protected turnCurve(id: string) {
    const phase = this.phases.get(id)
    const first = phase?.v.subarray(0, phase.size).find((v) => !Number.isNaN(v))
    if (first !== undefined) phase!.lift(first > 0 ? -180 : 180)
  }

  setBand(band: SweepRange) {
    this.band = band
    this.changed()
  }
}
