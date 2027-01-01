import { NEVER } from "../soc"

export const TICK = { PROC0: 0, PROC1: 1, TIMER0: 2, TIMER1: 3, WATCHDOG: 4, RISCV: 5 } as const
type Generator = { on: boolean; cycles: number; base: number; since: number }

/** Dividers of clk_ref that pace the timers (RP2350 datasheet §8.5). */
export class Ticks {
  private readonly generators: Generator[] = Array.from({ length: 6 }, () => ({ on: false, cycles: 0, base: 0, since: 0 }))
  private readonly time: () => number
  private hz: number

  constructor(time: () => number, hz: number) {
    this.time = time
    this.hz = hz
  }
  reset(hz: number) {
    this.hz = hz
    for (const g of this.generators) Object.assign(g, { on: false, cycles: 0, base: 0, since: 0 })
  }
  private rate(g: Generator) {
    return g.on && g.cycles ? this.hz / g.cycles : 0
  }
  rateOf(n: number) {
    return this.rate(this.generators[n])
  }
  /** Told of a change the program makes. */
  onWrite: () => void = () => {}
  private settle() {
    const now = this.time()
    this.generators.forEach((g) => {
      const rate = this.rate(g)
      const passed = rate ? Math.floor((now - g.since) * rate + 1e-6) : 0
      g.base += passed
      g.since = rate ? g.since + passed / rate : now
    })
  }
  reference(hz: number) {
    if (hz === this.hz) return
    this.settle()
    this.hz = hz
  }
  count(n: number) {
    const g = this.generators[n]
    return g.base + Math.floor((this.time() - g.since) * this.rate(g) + 1e-6)
  }
  timeOf(n: number, count: number) {
    const g = this.generators[n]
    const rate = this.rate(g)
    return rate ? g.since + (count - g.base) / rate : NEVER
  }
  read(offset: number) {
    const g = this.generators[Math.floor(offset / 12)]
    if (!g) return 0
    return offset % 12 === 0 ? (g.on ? 3 : 0) : offset % 12 === 4 ? g.cycles : this.left(g)
  }
  private left(g: Generator) {
    return this.rate(g) ? g.cycles - (Math.floor((this.time() - g.since) * this.hz + 1e-6) % g.cycles) : 0
  }
  write(offset: number, v: number) {
    const g = this.generators[Math.floor(offset / 12)]
    if (!g) return
    this.settle()
    if (offset % 12 === 0) g.on = (v & 1) !== 0
    else if (offset % 12 === 4) g.cycles = v & 0x1ff
    this.onWrite()
  }
}
