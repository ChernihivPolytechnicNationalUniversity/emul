/**
 * The graph's curves as they are recorded: the instants the solver accepted, joined by straight
 * lines. Two things are done to the bare points.
 *
 * A jump is put where it happened. When something changes at once (a pin, a switch, a latch) the
 * solver has the value before and the value at the end of the short step it takes the change in,
 * and what jumped was there from that step's start. What did not (a capacitor's voltage, a coil's
 * current) set off from where it was. The step after tells which: carried back over the first, it
 * says where the curve came from (`landing`).
 *
 * And a point is left out where the straight line between its neighbours passes within the
 * tolerance, so a rail at rest for a second costs two points and a curve keeps all of its bends.
 */

/** What a curve shows. Pins are `pinKey`s, a wire is its run's id. */
export type CurveSource =
  /** The voltage from `b` to `a`; against ground without `b`. */
  | { kind: "voltage"; a: string; b: string | null }
  /** The current into a part's pin. */
  | { kind: "pin"; pin: string }
  /** The current along a wire, positive from its run's first end to its last. */
  | { kind: "wire"; wire: string }

export type CurveSpec = { id: string; of: CurveSource }

/** Reads a curve off the solver as it stands; a voltage, from other node voltages when given some. */
export type CurveReader = (at?: Float64Array) => number

/** A run of a curve's points, `t` ascending; two at one instant are the ends of a jump. */
export type CurvePoints = { t: Float64Array; v: Float64Array }

/** How far a point left out may lie from the line drawn past it, as a share of what the curve spans so far. */
const TOLERANCE = 1e-5
/** What a voltage and a current are never told apart below: the solver's rounding, which would keep every point of a curve at rest. */
export const VOLT_FLOOR = 1e-6
export const AMP_FLOOR = 1e-10

/** Of the way a curve went in the step that took a change, the least it must have gone at once to count as a jump. */
const JUMP_SHARE = 0.1
/** The most of that way it is taken to have gone at once: a current through a capacitor starts above where the step ends. */
const JUMP_BEYOND = 1.25
/** A step that takes back this much of the one before it, and this much of all the curve spans, shows a charge spent before that one's end (`spent`). */
const SPENT_SHARE = 0.5
const SPENT_SPAN = 0.1
/** Less than this of all a curve spans is no jump anyone would see. */
const SEEN_SHARE = 0.01

/** One curve's points, less those the line between their neighbours stands for. */
export class CurveLine {
  private outT: number[] = []
  private outV: number[] = []
  /** The last point kept, and how many were. */
  private keptT = 0
  private keptV = 0
  kept = 0
  /** The newest point, kept only once the line from the last one kept has to bend at it. */
  private heldT = 0
  private heldV = 0
  private held = false
  /** The slopes from the last point kept that pass within the tolerance of every point left out since. */
  private low = -Infinity
  private high = Infinity
  private min = Infinity
  private max = -Infinity
  private readonly floor: number

  constructor(floor: number) {
    this.floor = floor
  }

  /** What the curve spans so far, `v` with it. */
  spanWith(v: number): number {
    return Math.max(this.max, v) - Math.min(this.min, v)
  }

  get tolerance(): number {
    return Math.max(this.floor, TOLERANCE * (this.max - this.min))
  }

  /** Straight on to `v` at `t`. */
  lineTo(t: number, v: number) {
    this.span(v)
    if (this.kept === 0) return this.keep(t, v)
    if (this.held) {
      const slope = (v - this.keptV) / (t - this.keptT)
      if (!(slope >= this.low && slope <= this.high)) this.keep(this.heldT, this.heldV)
    }
    const span = t - this.keptT
    if (!(span > 0)) return this.keep(t, v)
    const within = this.tolerance
    this.low = Math.max(this.low, (v - within - this.keptV) / span)
    this.high = Math.min(this.high, (v + within - this.keptV) / span)
    this.heldT = t
    this.heldV = v
    this.held = true
  }

  /** Up or down to `v` where the curve stands. */
  jumpTo(v: number) {
    this.span(v)
    if (this.held) this.keep(this.heldT, this.heldV)
    if (v !== this.keptV) this.keep(this.keptT, v)
  }

  /** The last point is the curve's end. */
  end() {
    if (this.held) this.keep(this.heldT, this.heldV)
  }

  /** The points kept since the last call. */
  take(): CurvePoints {
    const out = { t: Float64Array.from(this.outT), v: Float64Array.from(this.outV) }
    this.outT = []
    this.outV = []
    return out
  }

  /** Where the curve has got to past the last point kept, if it has. */
  get tail(): { t: number; v: number } | null {
    return this.held ? { t: this.heldT, v: this.heldV } : null
  }

  private span(v: number) {
    if (v < this.min) this.min = v
    if (v > this.max) this.max = v
  }

  private keep(t: number, v: number) {
    this.outT.push(t)
    this.outV.push(v)
    this.keptT = t
    this.keptV = v
    this.kept++
    this.held = false
    this.low = -Infinity
    this.high = Infinity
  }
}

/**
 * Where a curve was right after a jump at a step's start: `from` before it, `to` at the end of the
 * step (`span` long) and `next` at the end of the one after it (`nextSpan`), which nothing
 * interrupted; that one's slope carried back over the first. Null when the curve did not jump and
 * went on from `from`.
 */
export function landing(from: number, to: number, next: number, span: number, nextSpan: number, tolerance: number): number | null {
  const moved = to - from
  if (Math.abs(moved) <= tolerance) return null
  const share = (to - ((next - to) / nextSpan) * span - from) / moved
  return share < JUMP_SHARE ? null : from + Math.min(share, JUMP_BEYOND) * moved
}

/**
 * Whether what moved a curve `from` → `to` was over before the step that did: a charge too quick
 * for the solver to resolve, whose current it holds level for that step. The next one is without
 * it, and a line down to there would show it lingering for as long as that one happens to be.
 */
export function spent(from: number, to: number, next: number, span: number): boolean {
  const back = (to - next) * Math.sign(to - from)
  return back > SPENT_SHARE * Math.abs(to - from) && back > SPENT_SPAN * span
}

/** Every curve of a run, fed at each instant the solver accepts. */
export class CurveRecorder {
  readonly lines: readonly CurveLine[]
  private readonly readers: readonly CurveReader[]
  /** The last instant, and each curve there: at time 0 a bench without power. */
  private at = 0
  private readonly was: Float64Array
  /** A step that began with a jump, until the next one tells what jumped: its start, each curve there, and at a gap's breakdown in it. */
  private open = false
  private from = 0
  private readonly before: Float64Array
  private readonly spike: Float64Array
  /** Power has come on, the first jump of all. */
  private powered = false

  constructor(readers: readonly { read: CurveReader; floor: number }[]) {
    this.readers = readers.map((r) => r.read)
    this.lines = readers.map((r) => new CurveLine(r.floor))
    this.was = new Float64Array(readers.length)
    this.before = new Float64Array(readers.length)
    this.spike = new Float64Array(readers.length).fill(NaN)
  }

  /** How many points all the curves keep. */
  get kept(): number {
    return this.lines.reduce((n, l) => n + l.kept, 0)
  }

  /**
   * The solver stands at `t`. `jumped`: what lies between the last instant and this one began with
   * a jump. `strike`: every node as a gap broke down on the way, if one did.
   */
  point(t: number, jumped: boolean, strike: Float64Array | null) {
    if (!(t > this.at)) return
    const { lines, readers, was } = this
    const jumps = jumped || strike !== null || !this.powered
    this.powered = true
    for (let i = 0; i < lines.length; i++) {
      const now = readers[i]()
      if (this.open && this.settle(i, jumps ? null : { t, v: now })) lines[i].jumpTo(now)
      if (jumps) {
        this.before[i] = was[i]
        this.spike[i] = strike ? readers[i](strike) : NaN
      } else lines[i].lineTo(t, now)
      was[i] = now
    }
    this.open = jumps
    this.from = this.at
    this.at = t
  }

  /** The run is over: what is still open is drawn as it stands. */
  end() {
    for (let i = 0; i < this.lines.length; i++) {
      if (this.open) this.settle(i, null)
      this.lines[i].end()
    }
    this.open = false
  }

  /**
   * Draw the step that began with a jump, now that the one after it is known. That is null when it
   * began with a jump too and says nothing of this one, which was short then: it is drawn as if all
   * of it jumped, unless that is too little to be seen. True when the curve is to jump again at the
   * step's end (`spent`).
   */
  private settle(i: number, next: { t: number; v: number } | null): boolean {
    const line = this.lines[i]
    const from = this.before[i]
    const to = this.was[i]
    const span = line.spanWith(to)
    const over = next !== null && spent(from, to, next.v, span)
    let landed: number | null = to
    if (next && !over) landed = landing(from, to, next.v, this.at - this.from, next.t - this.at, line.tolerance)
    else if (!next && Math.abs(to - from) < SEEN_SHARE * span) landed = null
    const edge = landed ?? from
    // The curves start with what power brings, not with the dead bench before it.
    if (line.kept === 0) line.lineTo(this.from, edge)
    else {
      const spike = this.spike[i]
      const needle = spike > Math.max(from, edge) + line.tolerance || spike < Math.min(from, edge) - line.tolerance
      if (needle) line.jumpTo(spike)
      if (needle || landed !== null) line.jumpTo(edge)
    }
    line.lineTo(this.at, to)
    return over
  }
}
