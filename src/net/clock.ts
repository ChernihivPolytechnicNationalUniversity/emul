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

export class BoardClock implements Clock {
  private timeUs = 0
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
    this.timeUs = timeUs
    for (const [run, deadline] of this.pending) {
      if (timeUs < deadline) continue
      this.pending.delete(run)
      run()
    }
  }
}
