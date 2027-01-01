import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const SLICES = 12
const ALL = (1 << SLICES) - 1
const EN = 1
const PHASE_CORRECT = 2
const AVERAGED_FROM = 20e3
const FULL = 0x10000

type Slice = { csr: number; div: number; cc: number; top: number; liveCc: number; liveTop: number; phase: number; since: number; partial: number; input: boolean; watched: number; heard: number }
const fresh = (): Slice => ({ csr: 0, div: 16, cc: 0, top: 0xffff, liveCc: 0, liveTop: 0xffff, phase: 0, since: 0, partial: 0, input: false, watched: 0, heard: 0 })

/** Twelve PWM slices (RP2350 datasheet §12.5). A slice's count is worked out from the time; only what somebody sees is an event. */
export class Pwm implements Peripheral {
  private readonly soc: Soc
  private readonly slices = Array.from({ length: SLICES }, fresh)
  private raw = 0
  private readonly enables = [0, 0]
  private readonly forces = [0, 0]
  private paced = 0
  onOutput: (slice: number) => void = () => {}
  onWrap: (slice: number) => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.slices.forEach((s, n) => {
      Object.assign(s, { ...fresh(), since: this.soc.time, watched: s.watched, heard: s.heard, input: s.input })
      this.onOutput(n)
    })
    this.raw = 0
    this.enables.fill(0)
    this.forces.fill(0)
    this.update()
  }
  /** Which outputs are on a pin, bit 0 for A and bit 1 for B, and whose edges somebody follows. */
  watch(slice: number, channels: number, heard: number) {
    const s = this.slices[slice]
    if (s.watched === channels && s.heard === heard) return
    this.settle(slice)
    s.watched = channels
    s.heard = heard
    this.onOutput(slice)
    this.soc.reschedule()
  }
  /** Whether an output is too fast to follow edge by edge and nobody needs it. */
  averages(n: number, channel: number) {
    const s = this.slices[n]
    return !(s.heard & (1 << channel)) && (channel === 0 || this.mode(s) === 0) && this.rate(s) / this.period(s) > AVERAGED_FROM
  }
  share(n: number, channel: number) {
    const s = this.slices[n]
    const high = Math.min(1, this.compare(s, channel) / (s.liveTop + 1))
    return s.csr & (4 << channel) ? 1 - high : high
  }
  hold() {
    for (let n = 0; n < SLICES; n++) this.settle(n)
  }
  /** The slices whose wrap paces a DMA channel. */
  pace(slices: number) {
    if (this.paced === slices) return
    this.paced = slices
    this.soc.reschedule()
  }
  private mode(s: Slice) {
    return (s.csr >> 4) & 3
  }
  private rate(s: Slice) {
    const counts = this.mode(s) === 0 || (this.mode(s) === 1 && s.input)
    return s.csr & EN && counts ? this.soc.systemHz / ((s.div & 0xfff) / 16 || 256) : 0
  }
  private period(s: Slice) {
    return (s.liveTop + 1) * (s.csr & PHASE_CORRECT ? 2 : 1)
  }
  /** Where the count goes back to 0: one that is past TOP runs on through all sixteen bits. */
  private end(s: Slice) {
    const period = this.period(s)
    return s.phase < period ? period : FULL
  }
  private countAt(s: Slice) {
    return s.csr & PHASE_CORRECT && s.phase > s.liveTop && s.phase < this.period(s) ? 2 * s.liveTop + 1 - s.phase : s.phase
  }
  private compare(s: Slice, channel: number) {
    return (channel ? s.liveCc >>> 16 : s.liveCc & 0xffff)
  }
  private latch(s: Slice) {
    if (s.top !== s.liveTop) s.phase = this.countAt(s)
    s.liveCc = s.cc
    s.liveTop = s.top
  }
  /** Counts a slice up to now. */
  private settle(n: number) {
    const s = this.slices[n]
    const now = this.soc.time
    const rate = this.rate(s)
    if (!rate) {
      s.since = now
      return
    }
    let counts = Math.floor((now - s.since) * rate + 1e-4)
    if (counts <= 0) return
    s.since += counts / rate
    const end = this.end(s)
    if (s.phase + counts >= end) {
      counts -= end - s.phase
      s.phase = 0
      this.wrapped(n)
      counts %= this.period(s)
    }
    s.phase += counts
  }
  private wrapped(n: number) {
    this.latch(this.slices[n])
    this.raw |= 1 << n
    this.onWrap(n)
  }
  private settleAll() {
    for (let n = 0; n < SLICES; n++) if (this.slices[n].csr & EN) this.settle(n)
  }
  private next(n: number): number {
    const s = this.slices[n]
    const rate = this.rate(s)
    if (!rate) return NEVER
    const period = this.end(s)
    const past = s.phase >= this.period(s)
    const listens = ((this.enables[0] | this.enables[1] | this.paced) >> n) & 1
    let at = listens || s.cc !== s.liveCc || s.top !== s.liveTop ? period : NEVER
    for (const channel of [0, 1]) {
      if (!(s.watched & (1 << channel)) || this.averages(n, channel)) continue
      const cc = this.compare(s, channel)
      if (!past && (cc === 0 || cc > s.liveTop)) continue
      if (cc > s.phase) at = Math.min(at, cc)
      else if (!past && s.csr & PHASE_CORRECT && period - cc > s.phase) at = Math.min(at, period - cc)
      else at = Math.min(at, period)
    }
    return at === NEVER ? NEVER : s.since + (at - s.phase) / rate
  }
  get expiry() {
    let at = NEVER
    for (let n = 0; n < SLICES; n++) if (this.slices[n].csr & EN) at = Math.min(at, this.next(n))
    return at
  }
  expire() {
    const now = this.soc.time
    for (let n = 0; n < SLICES; n++) {
      if (this.next(n) > now) continue
      this.settle(n)
      this.onOutput(n)
    }
    this.update()
  }
  output(n: number, channel: number) {
    const s = this.slices[n]
    const level = this.countAt(s) < this.compare(s, channel)
    return { level: level !== ((s.csr & (4 << channel)) !== 0), enabled: channel === 0 || this.mode(s) === 0 }
  }
  /** The level on a slice's B pin when it is an input. */
  setInput(n: number, level: boolean) {
    const s = this.slices[n]
    if (s.input === level) return
    this.settle(n)
    s.input = level
    if (!(s.csr & EN) || this.mode(s) !== (level ? 2 : 3)) return this.soc.reschedule()
    s.partial += 16
    const step = (s.div & 0xfff) || 4096
    if (s.partial >= step) {
      s.partial -= step
      this.step(n, 1)
    }
    this.update()
  }
  private step(n: number, by: number) {
    const s = this.slices[n]
    const end = this.end(s)
    s.phase += by
    if (s.phase >= end) {
      s.phase = 0
      this.wrapped(n)
    } else if (s.phase < 0) s.phase = end - 1
    this.onOutput(n)
  }
  private update() {
    for (const k of [0, 1]) this.soc.interrupt(IRQ.PWM_WRAP + k, ((this.raw & this.enables[k]) | this.forces[k]) !== 0)
    this.soc.reschedule()
  }
  read(offset: number) {
    if (offset < 0xf0) {
      const s = this.slices[Math.floor(offset / 20)]
      switch (offset % 20) {
        case 0: return s.csr
        case 4: return s.div
        case 8:
          this.settle(Math.floor(offset / 20))
          return this.countAt(s)
        case 12: return s.cc
      }
      return s.top
    }
    if (offset !== 0xf0) this.settleAll()
    switch (offset) {
      case 0xf0: return this.slices.reduce((v, s, n) => v | ((s.csr & EN) << n), 0)
      case 0xf4: return this.raw
      case 0xf8: case 0x104: return this.enables[offset === 0xf8 ? 0 : 1]
      case 0xfc: case 0x108: return this.forces[offset === 0xfc ? 0 : 1]
      case 0x100: case 0x10c: {
        const k = offset === 0x100 ? 0 : 1
        return (this.raw & this.enables[k]) | this.forces[k]
      }
    }
    return 0
  }
  private control(n: number, v: number) {
    const s = this.slices[n]
    this.settle(n)
    if (v & 0x80 && s.csr & EN) this.step(n, 1)
    if (v & 0x40 && s.csr & EN) this.step(n, -1)
    if ((v ^ s.csr) & PHASE_CORRECT) s.phase = this.countAt(s)
    s.csr = v & 0x3f
    if (!(s.csr & EN)) this.latch(s)
    this.onOutput(n)
  }
  write(offset: number, v: number) {
    if (offset < 0xf0) {
      const n = Math.floor(offset / 20)
      const s = this.slices[n]
      this.settle(n)
      switch (offset % 20) {
        case 0: this.control(n, v); break
        case 4: s.div = v & 0xfff; break
        case 8: s.phase = v & 0xffff; break
        case 12: s.cc = v; break
        case 16: s.top = v & 0xffff; break
      }
      if (!(s.csr & EN)) this.latch(s)
      if (offset % 20 >= 8) this.onOutput(n)
      return this.update()
    }
    this.settleAll()
    switch (offset) {
      case 0xf0:
        this.slices.forEach((s, n) => {
          if (((v >> n) & 1) !== (s.csr & EN)) this.control(n, (s.csr & ~EN) | ((v >> n) & 1))
        })
        break
      case 0xf4: this.raw &= ~v; break
      case 0xf8: case 0x104: this.enables[offset === 0xf8 ? 0 : 1] = v & ALL; break
      case 0xfc: case 0x108: this.forces[offset === 0xfc ? 0 : 1] = v & ALL; break
    }
    this.update()
  }
}
export const sliceOf = (pin: number) => (pin >> 1) & 7
