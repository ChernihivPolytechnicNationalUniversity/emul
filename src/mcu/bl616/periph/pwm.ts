import { IRQ, NEVER, type Peripheral, SLOW_HZ, type Soc } from "../soc"

const CHANNELS = 4
const PERIOD_END = 1 << 8
const REPEATED = 1 << 10
const MOST = 0x7ff
const STOP_ON_REPEAT = 1 << 19
const BRAKE = 1 << 24
const EXTERNAL_BRAKE = 1 << 25
const STOP = 1 << 27
const GRACEFUL = 1 << 28
const STOPPED = 1 << 29
const AVERAGED_FROM = 20e3
const FULL = 0x10000
const RESET = { config: 0x38f00000, outputs: 0x00ff8888, edges: [0, 1, 2, 3] } as const

/** The part of a period an output is 1 for: from `rise` up to `fall`, over the end of the period where `fall` is less; or for good. */
type Shape = { rise: number; fall: number } | boolean

/** Dead time in counts (BL616 reference manual 0.98, table 12.2). */
const deadTime = (v: number) => (v < 128 ? v : v < 192 ? (64 + (v & 63)) * 2 : (32 + (v & 31)) * (v < 224 ? 8 : 16))

/** Four PWM channels with complementary outputs on one counter (BL616 reference manual 0.98 §12). Outputs are numbered 2 × channel, + 1 for the complementary one. */
export class Pwm implements Peripheral {
  private readonly soc: Soc
  private config = 0
  private outputs = 0
  private period = 0
  private repeats = 0
  private dead = 0
  private readonly edges = [0, 0, 0, 0]
  private status = 0
  private mask = 0
  private enable = 0
  private running = false
  private phase = 0
  private since = 0
  private periods = 0
  private watched = 0
  private heard = 0
  onOutput: () => void = () => {}
  /** The event chosen to start the ADC. */
  onTrigger: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.config = RESET.config & ~STOPPED
    this.outputs = RESET.outputs
    this.period = this.repeats = this.dead = this.status = this.phase = this.periods = 0
    RESET.edges.forEach((v, n) => (this.edges[n] = v))
    this.mask = this.enable = MOST
    this.running = false
    this.since = this.soc.time
    this.changed()
  }
  /** Which outputs are on a pin, and whose edges somebody follows. */
  watch(outputs: number, heard: number) {
    if (this.watched === outputs && this.heard === heard) return
    this.settle()
    this.watched = outputs
    this.heard = heard
    this.onOutput()
    this.soc.reschedule()
  }
  /** Whether an output is too fast to follow edge by edge and nobody needs it. */
  averages(output: number) {
    return !((this.heard >> output) & 1) && this.moves(output) && this.rate / this.length > AVERAGED_FROM
  }
  share(output: number) {
    const s = this.shape(output)
    if (!this.moves(output) || typeof s === "boolean") return this.output(output) ? 1 : 0
    const high = ((s.fall - s.rise + this.length) % this.length) / this.length
    return this.activeHigh(output) ? high : 1 - high
  }
  hold() {
    this.settle()
  }
  private get source() {
    return [this.soc.xclkHz, this.soc.busHz, SLOW_HZ, SLOW_HZ][this.config >>> 30]
  }
  private get rate() {
    return this.running ? this.source / ((this.config & 0xffff) || 1) : 0
  }
  private get length() {
    return this.period || FULL
  }
  /** Counts to the end of the period; a period cut below the count ends at the next one. */
  private get left() {
    return Math.max(this.length - this.phase, 1)
  }
  private get trigger() {
    const from = (this.config >> 20) & 15
    return from > 8 ? 0 : 1 << from
  }
  private activeHigh(output: number) {
    return ((this.outputs >> (16 + output)) & 1) !== 0
  }
  private counts(output: number) {
    return ((this.outputs >> (2 * output)) & 1) !== 0
  }
  private moves(output: number) {
    return this.running && !(this.config & BRAKE) && this.counts(output) && typeof this.shape(output) !== "boolean"
  }
  private shape(output: number): Shape {
    const channel = output >> 1
    const low = this.edges[channel] & 0xffff
    const high = Math.min(this.edges[channel] >>> 16, this.length)
    const complementary = (output & 1) !== 0
    if (low >= high) return complementary
    if (low === 0 && high === this.length) return !complementary
    const gap = deadTime((this.dead >>> (8 * channel)) & 255)
    const on = complementary ? this.length - (high - low) : high - low
    if (gap >= on) return false
    return complementary ? { rise: (high + gap) % this.length, fall: low } : { rise: low + gap, fall: high % this.length }
  }
  private logic(output: number) {
    if (this.config & BRAKE) return ((this.outputs >>> (24 + output)) & 1) !== 0
    if (!this.running || !this.counts(output)) return ((this.outputs >> (2 * output + 1)) & 1) !== 0
    const s = this.shape(output)
    if (typeof s === "boolean") return s
    return s.rise < s.fall ? this.phase >= s.rise && this.phase < s.fall : this.phase >= s.rise || this.phase < s.fall
  }
  /** The level of an output's pin. */
  output(output: number) {
    return this.logic(output) === this.activeHigh(output)
  }

  /** The thresholds a count after `from` and up to `to` meets. */
  private met(from: number, to: number) {
    return this.edges.reduce((v, e, n) => {
      const hit = (at: number, bit: number) => (at > from && at <= to ? bit << (2 * n) : 0)
      return v | hit(e & 0xffff, 1) | hit(e >>> 16, 2)
    }, 0)
  }
  private raise(bits: number) {
    this.status |= bits
    if (bits & this.trigger) this.onTrigger()
  }
  private start() {
    this.running = true
    this.phase = this.periods = 0
    this.since = this.soc.time
    this.raise(this.met(-1, 0))
  }
  private stop() {
    this.running = false
    this.phase = 0
  }
  /** Whether the stop bit or the repeat interrupt keeps the counter still. */
  private get stands() {
    return (this.config & STOP) !== 0 || (this.config & STOP_ON_REPEAT && this.status & REPEATED) !== 0
  }
  /** Counts up to now. */
  private settle() {
    const { rate } = this
    if (!rate) {
      this.since = this.soc.time
      return
    }
    let counts = Math.floor((this.soc.time - this.since) * rate + 1e-4)
    if (counts <= 0) return
    this.since += counts / rate
    while (this.running) {
      const { left } = this
      if (counts < left) {
        this.raise(this.met(this.phase, this.phase + counts))
        this.phase += counts
        return
      }
      counts -= left
      this.wrap()
      if (!this.running) return
      const whole = Math.floor(counts / this.length)
      if (!whole || this.stands) continue
      const over = this.repeats !== 0 && this.periods + whole >= this.repeats
      if (over && this.config & STOP_ON_REPEAT) continue
      this.periods = this.repeats ? (this.periods + whole) % this.repeats : 0
      this.raise(this.met(-1, this.length) | PERIOD_END | (over ? REPEATED : 0))
      counts -= whole * this.length
    }
  }
  private wrap() {
    let bits = this.met(this.phase, this.length) | PERIOD_END
    if (this.repeats && ++this.periods >= this.repeats) {
      this.periods = 0
      bits |= REPEATED
    }
    this.phase = 0
    this.raise(bits)
    if (this.stands) this.stop()
    else this.raise(this.met(-1, 0))
  }
  private next() {
    const { rate, length, phase, left } = this
    if (!rate) return NEVER
    let at = NEVER
    const upTo = (v: number) => {
      if (v <= length) at = Math.min(at, v > phase ? v - phase : left + v)
    }
    const wanted = (this.enable & ~this.mask & ~this.status) | this.trigger
    this.edges.forEach((e, n) => {
      if (wanted & (1 << (2 * n))) upTo(e & 0xffff)
      if (wanted & (2 << (2 * n))) upTo(e >>> 16)
    })
    if (wanted & PERIOD_END || this.stands || (this.config & STOP_ON_REPEAT && this.repeats)) upTo(length)
    if (wanted & REPEATED && this.repeats) at = Math.min(at, Math.max(this.repeats - this.periods - 1, 0) * length + left)
    for (let k = 0; k < 2 * CHANNELS; k++) {
      if (!((this.watched >> k) & 1) || !this.moves(k) || this.averages(k)) continue
      const s = this.shape(k)
      if (typeof s === "boolean") continue
      upTo(s.rise || length)
      upTo(s.fall || length)
    }
    return at === NEVER ? NEVER : this.since + at / rate
  }
  get expiry() {
    return this.next()
  }
  expire() {
    this.settle()
    this.changed()
  }
  private get pending() {
    return (this.status & this.enable & ~this.mask) !== 0
  }
  private changed() {
    this.onOutput()
    this.soc.interrupt(IRQ.PWM, this.pending)
    this.soc.reschedule()
  }
  private obey() {
    if (!this.stands) {
      if (!this.running) this.start()
    } else if (this.running && (this.config & (STOP | GRACEFUL)) === STOP) this.stop()
  }
  read(offset: number) {
    this.settle()
    switch (offset) {
      case 0x00: return this.pending ? 1 : 0
      case 0x40: return this.config | (this.running ? 0 : STOPPED)
      case 0x44: return this.outputs
      case 0x48: return this.period | (this.repeats << 16)
      case 0x4c: return this.dead
      case 0x50: case 0x54: case 0x58: case 0x5c: return this.edges[(offset - 0x50) >> 2]
      case 0x60: return this.status
      case 0x64: return this.mask
      case 0x6c: return this.enable
    }
    return 0
  }
  write(offset: number, v: number) {
    this.settle()
    switch (offset) {
      case 0x00: if (v & 0x100) this.status = 0; break
      case 0x40:
        this.config = v & 0xdff8ffff
        if (v & EXTERNAL_BRAKE) this.onUnsupported("the external brake of the PWM")
        break
      case 0x44: this.outputs = v; break
      case 0x48:
        this.period = v & 0xffff
        this.repeats = v >>> 16
        break
      case 0x4c: this.dead = v; break
      case 0x50: case 0x54: case 0x58: case 0x5c: this.edges[(offset - 0x50) >> 2] = v; break
      case 0x64: this.mask = v & MOST; break
      case 0x68: this.status &= ~v; break
      case 0x6c: this.enable = v & MOST; break
    }
    this.obey()
    this.changed()
  }
}
/** The output a pin's PWM function carries, with the pairs of GLB's PWM_CFG0 or without (BL616 reference manual 0.98 §4). */
export const outputOf = (pin: number, pairs: boolean) => (pairs ? pin & 7 : 2 * (pin & 3))
