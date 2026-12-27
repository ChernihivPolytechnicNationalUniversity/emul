import type { CurvePoints } from "@/sim/graph-curve"
import type { RatingWarning, TransientNews, TransientState } from "@/sim/transient"
import type { View } from "@/components/logic/view-gesture"

/** A curve as it was recorded: straight lines between its points, two of them at one instant where it jumps. */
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

  /** Turn its sign round. */
  turn() {
    for (let i = 0; i < this.size; i++) this.v[i] = -this.v[i]
    ;[this.low, this.high] = [-this.high, -this.low]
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

/** What the tab shows of the curves, as it was left. */
export type GraphLook = {
  /** Null: all of the run. */
  view: View | null
  /** Cursors A and B, in seconds. */
  cursors: readonly [number, number] | null
  /** Curves out of sight. */
  hidden: ReadonlySet<string>
}

/** How far a run goes unless told otherwise: a mains half-wave, a dozen PWM periods. */
const DEFAULT_END = 10e-3

/**
 * The graph's last run and how the tab shows it. Outside React: points come ten times a second and
 * only the plot reads them; and here they stay while the tab is closed.
 */
export class GraphStore {
  state: RunState = "none"
  /** Simulated seconds the run was asked for, and where it stands. */
  end = 0
  time = 0
  warnings: RatingWarning[] = []
  unsettled: TransientNews["unsettled"] = null
  /** Curves whose pin or wire was not in the circuit. */
  missing: readonly string[] = []
  /** Boards with Wi-Fi, which find no network in a run. */
  offline: readonly string[] = []
  error = ""
  look: GraphLook = { view: null, cursors: null, hidden: new Set() }
  /** Simulated seconds the next run is to go. */
  until = DEFAULT_END
  version = 0
  private curves = new Map<string, Curve>()
  /** Curves shown with their sign the other way than the solver has it. */
  private turned = new Set<string>()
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

  /** A run to `end` begins. `turned`: the curves to show with their sign the other way than the solver has it. */
  begin(end: number, turned: Iterable<string>) {
    // Another length is another picture; the same one keeps the view, to see what a changed part does there.
    if (end !== this.end) this.look = { ...this.look, view: null, cursors: null }
    this.reset("running", end, turned)
  }

  /** Another bench is on the field: nothing here is of it. */
  clear() {
    this.look = { view: null, cursors: null, hidden: new Set() }
    this.reset("none", 0, [])
  }

  private reset(state: RunState, end: number, turned: Iterable<string>) {
    this.curves.clear()
    this.turned = new Set(turned)
    this.end = end
    this.time = 0
    this.warnings = []
    this.unsettled = null
    this.missing = []
    this.offline = []
    this.error = ""
    this.state = state
    this.changed()
  }

  /** The run has its bench; its first news follows. */
  begun({ missing, offline }: { missing: readonly string[]; offline: readonly string[] }) {
    this.missing = missing
    this.offline = offline
  }

  take(news: TransientNews, state: TransientState) {
    for (const { id, t, v, tail } of news.curves) {
      let curve = this.curves.get(id)
      if (!curve) this.curves.set(id, (curve = new Curve()))
      const back = this.turned.has(id)
      if (back) for (let i = 0; i < v.length; i++) v[i] = -v[i]
      curve.add({ t, v }, tail && back ? { t: tail.t, v: -tail.v } : tail)
    }
    this.time = news.time
    this.warnings.push(...news.warnings)
    this.unsettled = news.unsettled
    this.state = state
    this.changed()
  }

  /** Show a curve with its sign the other way than so far. */
  turn(id: string) {
    if (!this.turned.delete(id)) this.turned.add(id)
    this.curves.get(id)?.turn()
    this.changed()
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

  setUntil(until: number) {
    this.until = until
    this.changed()
  }

  private changed() {
    this.version++
    for (const l of this.listeners) l()
  }
}
