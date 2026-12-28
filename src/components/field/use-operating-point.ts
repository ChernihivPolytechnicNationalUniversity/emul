import * as React from "react"
import { pinKey } from "@/schematic/types"
import { posted, sameBench, type Bench } from "@/sim/bench"
import type { AtRest, OperatingPoint } from "@/sim/dc"
import { dcThread } from "@/sim/dc-thread"
import type { HeldPins, Probe } from "@/sim/loop"
import { readingsByObject, type SimReadout } from "@/sim/use-simulation"

type AskPins = () => Promise<HeldPins | null>

/** The operating point, and what the bench's boards were held at for it and how warm it was, °C; or why there is none. */
export type Answer = { point: OperatingPoint; held: HeldPins | null; celsius?: number } | { error: string }

/**
 * Solves operating points on a worker thread, one after another. Of the benches that come while one
 * is being solved only the last is: a knob turns faster than a big board is solved.
 */
class PointSolver {
  private next: { bench: Bench; heldPins: AskPins } | null = null
  /** The one being solved. */
  private job: { held: HeldPins | null; celsius?: number } | null = null
  private readonly answer: (a: Answer) => void
  private readonly thread = dcThread(
    (msg) => msg.t === "point" && this.solved({ point: msg.point, held: null, ...this.job }),
    (error) => this.solved({ error }),
  )

  constructor(answer: (a: Answer) => void) {
    this.answer = answer
  }

  solve(bench: Bench, heldPins: AskPins) {
    this.next = { bench, heldPins }
    if (!this.job) void this.begin()
  }

  private async begin() {
    const { bench, heldPins } = this.next!
    this.next = null
    const job = (this.job = { held: null as HeldPins | null, celsius: bench.celsius })
    job.held = await heldPins()
    if (this.job === job) this.thread.post({ t: "point", bench: { ...posted(bench), held: job.held } })
  }

  private solved(answer: Answer) {
    this.job = null
    this.answer(answer)
    if (this.next) void this.begin()
  }

  /** Nobody waits for an answer any more. A thread at rest is kept, with the part files it has loaded. */
  stop() {
    this.next = null
    if (this.job) this.thread.end()
    this.job = null
  }

  end() {
    this.stop()
    this.thread.end()
  }
}

/**
 * The bench's readout with the operating point's voltages and currents for its own, and with every
 * part whole, as they were calculated. What its firmware, ports and screens show stays.
 */
export function readAtRest(bench: SimReadout, reads: AtRest, probes: readonly Probe[]): SimReadout {
  const wires = Object.entries(reads.wireCurrent)
  return {
    ...bench,
    atRest: true,
    running: false,
    live: true,
    paused: true,
    converged: true,
    ac: false,
    damage: {},
    parts: reads.parts,
    pinVoltage: (object, pin) => reads.pinVoltage[pinKey(object, pin)],
    pinVoltageRms: () => undefined,
    pinCurrent: (object, pin) => reads.pinCurrent[pinKey(object, pin)],
    wireCurrent: new Map(wires),
    wireCurrentAbs: new Map(wires.map(([id, amps]) => [id, Math.abs(amps) || 0])),
    readings: readingsByObject(reads.readings),
    digital: (object) => reads.digital[object] ?? bench.digital(object),
    probe: (id) => {
      const probe = probes.find((p) => p.id === id)
      if (!probe) return undefined
      const [a, b] = [reads.pinVoltage[probe.a], probe.b === null ? 0 : reads.pinVoltage[probe.b]]
      const live = a !== undefined && b !== undefined
      const v = live ? a - b : 0
      return { v, rms: Math.abs(v), avg: v, min: v, max: v, live }
    },
  }
}

/**
 * The DC operating point shown on the field: solved when it is opened, and again whenever a part, a
 * wire, a switch or the temperature changes. `sim`: the bench as it runs or was paused. `heldPins`:
 * what its boards drive, asked for each time.
 */
export function useOperatingPoint(bench: Bench, sim: SimReadout, probes: readonly Probe[], heldPins: AskPins) {
  const [open, setOpen] = React.useState(false)
  const [answer, setAnswer] = React.useState<Answer | null>(null)
  const [solver] = React.useState(() => new PointSolver(setAnswer))
  /** The bench last handed to the solver. */
  const asked = React.useRef<Bench | null>(null)

  React.useEffect(() => {
    if (!open) return
    if (asked.current && sameBench(asked.current, bench)) return
    asked.current = bench
    solver.solve(bench, heldPins)
  }, [open, bench, solver, heldPins])

  const show = React.useCallback(() => setOpen(true), [])
  const hide = React.useCallback(() => {
    asked.current = null
    solver.stop()
    setOpen(false)
    setAnswer(null)
  }, [solver])
  React.useEffect(
    () => () => {
      asked.current = null
      solver.end()
    },
    [solver],
  )

  const point = open && answer && "point" in answer ? answer.point : null
  const shown = React.useMemo(() => (point ? readAtRest(sim, point.reads, probes) : sim), [sim, point, probes])
  return { open, answer, point, /** The bench as the field shows it: at its operating point while that is open. */ shown, show, hide }
}
