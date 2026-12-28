export type Clock = {
  now(): number
  after(ms: number, run: () => void): () => void
}

export const wallClock: Clock = {
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/** How long to wait by the wall for boards whose time stands still, as in a pause. */
const CEILING_MS = 15000

/** Runs once `ms` have passed on every clock, or the ceiling on the wall when one of them stands still. Without clocks, `ms` on the wall. */
export function afterOnAll(clocks: readonly Clock[], ms: number, run: () => void) {
  if (!clocks.length) return wallClock.after(ms, run)
  const stops = [wallClock.after(CEILING_MS, () => finish())]
  const stop = () => stops.forEach((f) => f())
  const finish = () => {
    stop()
    run()
  }
  let left = clocks.length
  for (const clock of clocks) stops.push(clock.after(ms, () => --left || finish()))
  return stop
}

export class BoardClock implements Clock {
  private timeUs = 0
  private told = false
  private leftAt: number | null = null
  private readonly pending = new Map<() => void, number>()

  now() {
    return this.timeUs / 1000 + (this.leftAt === null ? 0 : Date.now() - this.leftAt)
  }
  detach() {
    this.leftAt = Date.now()
  }
  after(ms: number, run: () => void) {
    this.pending.set(run, this.timeUs + ms * 1000)
    return () => this.pending.delete(run)
  }
  advance(timeUs: number) {
    // What was asked before the board first told its time counts from then.
    if (!this.told) for (const [run, deadline] of this.pending) this.pending.set(run, deadline + timeUs - this.timeUs)
    this.told = true
    this.timeUs = timeUs
    for (const [run, deadline] of this.pending) {
      if (timeUs < deadline) continue
      this.pending.delete(run)
      run()
    }
  }
}
