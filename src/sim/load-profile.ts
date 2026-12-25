/**
 * Where the simulation's own time goes. The loop laps the clock between its phases on a tick
 * every `SAMPLE_EVERY_MS`, so a bench of 50 000 steps a second pays for the answer on few of
 * them, and an overloaded one, whose ticks are long, still has enough; how busy the thread is
 * comes from every tick. `cores` is the time spent running the MCUs, or waiting
 * for them when each has a worker of its own.
 */
export const PHASES = ["cores", "digital", "solver", "bench"] as const
export type Phase = (typeof PHASES)[number]

export type SimLoad = {
  /** Share of the wall clock the simulation thread was working, 0…1. */
  busy: number
  /** Longest single tick, ms. */
  longest: number
  /** Share of the working time per phase, and `snapshot` for the picture sent to the page; they add up to 1. */
  shares: Record<Phase | "snapshot", number>
  /** The MCU or digital part that took the most, by object id, and its share of the working time. */
  heaviest: { object: string; share: number } | null
}

const SAMPLE_EVERY_MS = 60

export class LoadProfile {
  private readonly spent: Record<Phase, number> = { cores: 0, digital: 0, solver: 0, bench: 0 }
  private readonly owners = new Map<string, number>()
  private readonly clock: () => number
  private from = 0
  private sampledAt = -Infinity
  private stepping = 0
  private picture = 0
  private longest = 0

  constructor(clock: () => number = () => performance.now()) {
    this.clock = clock
  }

  /** Called as a tick starts its steps: the profile to lap on, or null when this tick is not measured. */
  sample(): LoadProfile | null {
    const now = this.clock()
    if (now - this.sampledAt < SAMPLE_EVERY_MS) return null
    this.sampledAt = this.from = now
    return this
  }

  /** The time since the last lap went to `phase`, for `object` when one part or core took it. */
  lap(phase: Phase, object?: string) {
    const now = this.clock()
    const ms = now - this.from
    this.from = now
    this.spent[phase] += ms
    if (object !== undefined) this.owners.set(object, (this.owners.get(object) ?? 0) + ms)
  }

  worked(stepping: number, picture: number) {
    this.stepping += stepping
    this.picture += picture
    this.longest = Math.max(this.longest, stepping + picture)
  }

  /** What the last `wall` ms came to; the count starts over. */
  take(wall: number): SimLoad {
    const working = this.stepping + this.picture
    const measured = PHASES.reduce((sum, p) => sum + this.spent[p], 0)
    const ofWork = (ms: number) => (measured > 0 && working > 0 ? (ms / measured) * (this.stepping / working) : 0)
    let heaviest: SimLoad["heaviest"] = null
    for (const [object, ms] of this.owners) if (!heaviest || ofWork(ms) > heaviest.share) heaviest = { object, share: ofWork(ms) }
    const load: SimLoad = {
      busy: wall > 0 ? Math.min(1, working / wall) : 0,
      longest: this.longest,
      shares: {
        cores: ofWork(this.spent.cores),
        digital: ofWork(this.spent.digital),
        solver: ofWork(this.spent.solver),
        bench: ofWork(this.spent.bench),
        snapshot: working > 0 ? this.picture / working : 0,
      },
      heaviest,
    }
    this.reset()
    return load
  }

  reset() {
    for (const p of PHASES) this.spent[p] = 0
    this.owners.clear()
    this.sampledAt = -Infinity
    this.stepping = this.picture = this.longest = 0
  }
}
