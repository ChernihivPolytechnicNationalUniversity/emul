import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const DEPTH = 64
const LONGEST = 0xffff
const MODE = { NEC: 0, RC5: 1, WIDTHS: 2 } as const
const END = 1
const READY = 2
const ERROR = 4
const OVERFLOW = 1 << 6
const UNDERFLOW = 1 << 7

/** The infrared receiver (BL616 reference manual 0.98 §8). */
export class Infrared implements Peripheral {
  private readonly soc: Soc
  private readonly clock: () => number
  private config = 0
  private interrupt = 0
  private widths = 0
  private threshold = 0
  private errors = 0
  private ended = false
  private count = 0
  private readonly words = [0, 0]
  private readonly fifo: number[] = []
  private pin = false
  private level = false
  private settlesAt = NEVER
  private changedAt = 0
  private since = NEVER
  /** Edges of the frame that have passed. */
  private edges = 0
  private half = false
  private mark = 0

  constructor(soc: Soc, clock: () => number) {
    this.soc = soc
    this.clock = clock
  }
  reset() {
    this.config = 2
    this.interrupt = 0x07000700
    this.widths = 0x23270d47
    this.threshold = this.errors = this.count = 0
    this.ended = false
    this.words.fill(0)
    this.fifo.length = 0
    this.level = this.active
    this.settlesAt = NEVER
    this.idle()
    this.update()
  }
  private idle() {
    this.since = NEVER
    this.edges = this.mark = 0
    this.half = false
  }
  private get mode() {
    return (this.config >> 2) & 3
  }
  private get on() {
    return (this.config & 1) !== 0 && this.clock() > 0
  }
  private get active() {
    return this.pin !== ((this.config & 2) !== 0)
  }
  setInput(level: boolean) {
    if (level === this.pin) return
    this.pin = level
    this.follow()
  }
  private follow() {
    const { active } = this
    this.changedAt = this.soc.time
    if (active === this.level) this.settlesAt = NEVER
    else if (!(this.config & 16)) this.edge(active, this.changedAt)
    else this.settlesAt = this.changedAt + (((this.config >> 8) & 15) + 1) / this.clock()
    this.soc.reschedule()
  }
  private get endsAt() {
    if (this.since === NEVER || (this.mode === MODE.NEC && this.edges < 3)) return NEVER
    return this.since + ((this.widths >>> 16) + 1) / this.clock()
  }
  get expiry() {
    return this.on ? Math.min(this.settlesAt, this.endsAt) : NEVER
  }
  expire() {
    const { time } = this.soc
    if (this.settlesAt <= time) {
      this.settlesAt = NEVER
      this.edge(this.active, this.changedAt)
    } else if (this.endsAt <= time) {
      this.idle()
      this.ended = true
    }
    this.update()
    this.soc.reschedule()
  }
  private push(bit: boolean) {
    if (this.count >= 64) return
    if (bit) this.words[this.count >> 5] |= 1 << (this.count & 31)
    this.count++
  }
  private edge(level: boolean, at: number) {
    this.level = level
    if (!this.on || (this.since === NEVER && !level)) return
    const width = this.since === NEVER ? 0 : Math.min(LONGEST, Math.max(0, Math.round((at - this.since) * this.clock()) - 1))
    const long = (ticks: number) => ticks > (this.widths & LONGEST)
    if (this.mode === MODE.WIDTHS && this.edges) {
      if (this.fifo.length < DEPTH) this.fifo.push(width)
      else this.errors |= OVERFLOW
      this.count = (this.count + 1) & 127
    } else if (this.mode === MODE.NEC && this.edges > 2) {
      if (level) this.push(long(this.mark + width + 1))
      else this.mark = width
    } else if (this.mode === MODE.RC5) {
      if (!this.edges || long(width) || this.half) {
        this.push(level)
        this.half = false
      } else this.half = true
    }
    if (this.mode === MODE.NEC && this.edges === 2) this.mark = 0
    this.edges++
    this.since = at
    this.update()
  }
  private get status() {
    return (this.ended ? END : 0) | (this.fifo.length > this.threshold ? READY : 0) | (this.errors ? ERROR : 0)
  }
  get asks() {
    return (this.status & ~(this.interrupt >> 8) & (this.interrupt >> 24) & 7) !== 0
  }
  private update() {
    this.soc.interrupt(IRQ.IR_RX, this.asks)
  }
  read(o: number) {
    switch (o) {
      case 0x40: return this.config
      case 0x44: return this.interrupt | this.status
      case 0x48: return this.widths
      case 0x50: return this.count
      case 0x54: case 0x58: return this.words[(o - 0x54) >> 2]
      case 0x80: return this.errors
      case 0x84: return (this.fifo.length << 8) | (this.threshold << 24)
      case 0x8c: {
        const v = this.fifo.shift()
        if (v === undefined) this.errors |= UNDERFLOW
        this.update()
        return v ?? 0
      }
    }
    return 0
  }
  write(o: number, v: number) {
    switch (o) {
      case 0x40: {
        const starts = (v & 1) !== 0 && !(this.config & 1)
        this.config = v & 0xf1f
        if (starts) {
          this.words.fill(0)
          this.count = 0
        }
        if (starts || !(v & 1)) {
          this.level = this.active
          this.settlesAt = NEVER
          this.idle()
        } else this.follow()
        break
      }
      case 0x44:
        this.interrupt = v & 0x07000700
        if (v & (1 << 16)) this.ended = false
        break
      case 0x48: this.widths = v; break
      case 0x80:
        if (!(v & 8)) break
        this.fifo.length = 0
        this.errors = 0
        break
      case 0x84: this.threshold = (v >> 24) & 63; break
    }
    this.update()
    this.soc.reschedule()
  }
}
