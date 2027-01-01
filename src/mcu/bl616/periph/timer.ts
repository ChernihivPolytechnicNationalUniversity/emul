import { IRQ, NEVER, type Peripheral, SLOW_HZ, type Soc } from "../soc"

const WORD = 2 ** 32
const HALF = 2 ** 16
/** Counts from the one that equals a comparator to its interrupt (BL616 reference manual 0.98, figures 13.3 and 13.4). */
const PIPELINE = 2
/** Edges of a pin's clock that pass before the counter moves (Bouffalo SDK, timer_gpio_clock). */
const PIN_LAG = 2
const FROM_PIN = 4
const WDT = 2
const KEYS = [0xbaba, 0xeb10] as const
const ALL = 7

/** A counter with comparators, worked out from the time: `base` is where it last started, `n` the counts since. */
class Counter {
  readonly compare: number[]
  readonly wanted: number[]
  private readonly from: number[]
  private readonly span: number
  base = 0
  private n = 0
  since = 0
  partial = 0
  lag = 0
  source = 5
  div = 0
  on = false
  align = false
  inverted = false

  constructor(comparators: number, span: number) {
    this.span = span
    this.compare = new Array<number>(comparators).fill(span - 1)
    this.wanted = [...this.compare]
    this.from = new Array<number>(comparators).fill(0)
  }
  clear(source: number) {
    this.compare.fill(this.span - 1)
    this.wanted.fill(this.span - 1)
    this.div = 0
    this.on = this.align = this.inverted = false
    this.source = source
    this.restart(0)
    this.partial = this.lag = 0
  }
  restart(base: number) {
    this.base = base
    this.n = 0
    this.from.fill(0)
  }
  get value() {
    return (this.base + this.n) % this.span
  }
  get waits() {
    return this.compare.some((v, c) => v !== this.wanted[c])
  }
  set(c: number, v: number) {
    this.wanted[c] = v
    if (!this.align || !this.on) this.adopt()
  }
  private adopt() {
    this.wanted.forEach((v, c) => {
      if (this.compare[c] === v) return
      this.compare[c] = v
      this.from[c] = this.n
    })
  }
  private fires(c: number) {
    const first = (this.compare[c] - this.base + this.span) % this.span
    return first + Math.ceil(Math.max(0, this.from[c] - first) / this.span) * this.span + PIPELINE
  }
  until(c: number) {
    return this.fires(c) - this.n
  }
  /** Moves on by some counts, back to `preload` whenever comparator `reload` fires; gives the comparators that fired. */
  advance(counts: number, reload: number, preload: number) {
    let fired = 0
    const pass = (to: number) =>
      this.from.forEach((_, c) => {
        if (this.fires(c) > to) return
        fired |= 1 << c
        this.from[c] = to - PIPELINE + 1
      })
    for (;;) {
      const end = reload < 0 ? NEVER : this.fires(reload)
      const to = Math.min(this.n + counts, end)
      pass(to)
      counts -= to - this.n
      this.n = to
      if (to < end) break
      this.restart(preload)
      const period = this.fires(reload)
      if (counts < period) continue
      this.from.forEach((_, c) => {
        if (this.fires(c) <= period) fired |= 1 << c
      })
      counts %= period
    }
    if (fired) this.adopt()
    return fired
  }
}

type Unit = { counter: Counter; line: number; status: number; enable: number; edge: number; preload: number; reload: number; free: boolean; cleared: boolean; pulse: number; pulseEnd: number }
const unit = (counter: Counter, line: number): Unit => ({ counter, line, status: 0, enable: 0, edge: 0, preload: 0, reload: 0, free: false, cleared: false, pulse: 0, pulseEnd: NEVER })

/** Two 32-bit timers and the watchdog (BL616 reference manual 0.98 §13). */
export class Timers implements Peripheral {
  private readonly soc: Soc
  private readonly units = [unit(new Counter(3, WORD), IRQ.TIMER), unit(new Counter(3, WORD), IRQ.TIMER + 1), unit(new Counter(1, HALF), IRQ.WDT)]
  private readonly latched = [0, 0]
  private measure = 0
  private rising = false
  private force = 0
  private key = 0
  private pin = false
  private bitten = false
  private restarts = false
  onWatchdog: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.units.forEach((u, k) => {
      u.counter.clear(k === WDT ? 1 : 5)
      u.counter.since = this.soc.time
      Object.assign(u, { status: 0, enable: 0, edge: 0, preload: 0, reload: 0, free: false, cleared: false, pulse: 0, pulseEnd: NEVER })
    })
    this.latched.fill(0)
    this.measure = this.force = this.key = 0
    this.rising = this.restarts = this.bitten = false
    this.update()
  }
  /** The watchdog's mark outlives the reset it causes. */
  markWatchdog() {
    this.bitten = true
  }
  private rate(u: Unit) {
    const { on, source, div } = u.counter
    if (!on || u.cleared || source >= FROM_PIN) return 0
    return [this.soc.busHz, SLOW_HZ, SLOW_HZ / 32, this.soc.xclkHz][source] / (div + 1)
  }
  private reloadOf(u: Unit) {
    return u.free ? -1 : u.reload - 1
  }
  private advance(u: Unit, counts: number) {
    const fired = u.counter.advance(counts, this.reloadOf(u), u.preload)
    if (!fired) return
    u.status |= fired
    const pulsed = fired & u.enable & u.edge
    if (pulsed) {
      u.pulse |= pulsed
      u.pulseEnd = u.counter.since + 1 / (this.rate(u) || this.soc.busHz)
    }
    if (u.line === IRQ.WDT && this.restarts) this.onWatchdog()
  }
  private settle(u: Unit) {
    const rate = this.rate(u)
    const c = u.counter
    if (!rate) {
      c.since = this.soc.time
      return
    }
    const counts = Math.floor((this.soc.time - c.since) * rate + 1e-4)
    if (counts <= 0) return
    c.since += counts / rate
    this.advance(u, counts)
  }
  hold() {
    for (const u of this.units) this.settle(u)
  }
  private next(u: Unit) {
    const rate = this.rate(u)
    if (!rate) return u.pulseEnd
    const c = u.counter
    let counts = NEVER
    c.compare.forEach((_, k) => {
      const bit = 1 << k
      if (c.waits || (u.line === IRQ.WDT && this.restarts) || (u.enable & bit && (u.edge & bit || !(u.status & bit)))) counts = Math.min(counts, c.until(k))
    })
    return Math.min(u.pulseEnd, c.since + counts / rate)
  }
  get expiry() {
    return Math.min(...this.units.map((u) => this.next(u)))
  }
  expire() {
    const now = this.soc.time
    for (const u of this.units) {
      if (this.next(u) > now) continue
      if (u.pulseEnd <= now) {
        u.pulse = 0
        u.pulseEnd = NEVER
      }
      this.settle(u)
    }
    this.update()
  }
  private update() {
    for (const u of this.units) this.soc.interrupt(u.line, (u.status & u.enable & ~u.edge) !== 0 || u.pulse !== 0)
    this.soc.reschedule()
  }
  /** The pin that is the timers' outside clock, and what timer 0 measures. */
  setInput(level: boolean) {
    if (level === this.pin) return
    this.pin = level
    this.hold()
    for (const u of this.units) {
      const c = u.counter
      if (c.source !== FROM_PIN || !c.on || u.cleared || level === c.inverted) continue
      if (c.lag) c.lag--
      else if (++c.partial > c.div) {
        c.partial = 0
        c.since = this.soc.time
        this.advance(u, 1)
      }
    }
    if (this.measure & 2) this.latch(level !== this.units[0].counter.inverted)
    this.update()
  }
  private latch(active: boolean) {
    this.latched[active ? 0 : 1] = this.units[0].counter.value
    if (active) this.rising = true
    else if (this.rising) this.measure |= 1 << 31
  }
  private start(u: Unit) {
    const c = u.counter
    c.restart(u.free ? 0 : u.preload)
    c.partial = 0
    c.lag = c.source === FROM_PIN ? PIN_LAG : 0
    c.since = this.soc.time
  }
  private enables(v: number) {
    this.units.slice(0, WDT).forEach((u, k) => {
      const on = (v & (2 << k)) !== 0
      const clear = (v & (32 << k)) !== 0
      if (clear || (on && !u.counter.on)) this.start(u)
      u.counter.on = on
      u.cleared = clear
    })
  }
  private bits(of: (u: Unit, k: number) => boolean, first: number, count = WDT) {
    return this.units.slice(0, count).reduce((v, u, k) => v | (of(u, k) ? first << k : 0), 0)
  }
  read(offset: number) {
    this.hold()
    const [a, b, w] = this.units
    const u = offset & 4 ? b : a
    switch (offset) {
      case 0x00: return a.counter.source | (b.counter.source << 4) | (w.counter.source << 8)
      case 0x10: case 0x14: case 0x18: return a.counter.wanted[(offset - 0x10) >> 2]
      case 0x1c: case 0x20: case 0x24: return b.counter.wanted[(offset - 0x1c) >> 2]
      case 0x2c: case 0xa8: case 0xb4: return a.counter.value
      case 0x30: case 0xac: case 0xb8: return b.counter.value
      case 0x38: return a.status
      case 0x3c: return b.status
      case 0x44: return a.enable
      case 0x48: return b.enable
      case 0x50: case 0x54: return u.preload
      case 0x5c: return a.reload
      case 0x60: return b.reload
      case 0x64: return (w.counter.on ? 1 : 0) | (this.restarts ? 2 : 0)
      case 0x68: return w.counter.wanted[0] | (w.counter.align ? HALF : 0)
      case 0x6c: return w.counter.value
      case 0x70: return this.bitten ? 1 : 0
      case 0x84: return this.bits((x) => x.counter.on, 2) | this.bits((x) => x.cleared, 32)
      case 0x88: return this.bits((x) => x.free, 2) | this.bits((x) => x.counter.align, 32)
      case 0x90: case 0x94: return u.edge
      case 0xbc: return (a.counter.div << 8) | (b.counter.div << 16) | (w.counter.div << 24)
      case 0xc0: return this.measure | this.bits((x) => x.counter.inverted, 32, 3)
      case 0xc4: case 0xc8: return this.latched[(offset - 0xc4) >> 2]
      case 0xcc: return this.force
    }
    return 0
  }
  write(offset: number, v: number) {
    this.hold()
    const [a, b, w] = this.units
    const u = offset & 4 ? b : a
    switch (offset) {
      case 0x00:
        this.units.forEach((x, k) => (x.counter.source = (v >> (4 * k)) & 15))
        break
      case 0x10: case 0x14: case 0x18: a.counter.set((offset - 0x10) >> 2, v >>> 0); break
      case 0x1c: case 0x20: case 0x24: b.counter.set((offset - 0x1c) >> 2, v >>> 0); break
      case 0x44: a.enable = v & ALL; break
      case 0x48: b.enable = v & ALL; break
      case 0x50: case 0x54: u.preload = v >>> 0; break
      case 0x5c: a.reload = v & 3; break
      case 0x60: b.reload = v & 3; break
      case 0x78: a.status &= ~v; break
      case 0x7c: b.status &= ~v; break
      case 0x84: this.enables(v); break
      case 0x88:
        this.units.slice(0, WDT).forEach((x, k) => {
          x.free = (v & (2 << k)) !== 0
          x.counter.align = (v & (32 << k)) !== 0
        })
        break
      case 0x90: case 0x94: u.edge = v & ALL; break
      case 0x9c: this.key = (v & 0xffff) === KEYS[0] ? 1 : 0; break
      case 0xa0: this.key = this.key === 1 && (v & 0xffff) === KEYS[1] ? 2 : 0; break
      case 0xbc: this.units.forEach((x, k) => (x.counter.div = (v >> (8 * k + 8)) & 255)); break
      case 0xc0:
        this.units.forEach((x, k) => (x.counter.inverted = (v & (32 << k)) !== 0))
        this.measure = (this.measure & (v & 2 ? 1 << 31 : 0)) | (v & 2)
        if (!(v & 2)) this.rising = false
        break
      case 0xcc: this.force = v & 0x16; break
      case 0x64: case 0x68: case 0x70: case 0x80: case 0x98:
        if (this.key === 2) this.guarded(w, offset, v)
        this.key = 0
        break
    }
    this.update()
  }
  /** The watchdog's own registers, each write of which needs both keys before it. */
  private guarded(w: Unit, offset: number, v: number) {
    const c = w.counter
    switch (offset) {
      case 0x64:
        if (v & 1 && !c.on) c.lag = c.source === FROM_PIN ? PIN_LAG : 0
        c.on = (v & 1) !== 0
        c.since = this.soc.time
        this.restarts = (v & 2) !== 0
        w.enable = this.restarts ? 0 : 1
        break
      case 0x68:
        c.align = (v & HALF) !== 0
        c.set(0, v & 0xffff)
        break
      case 0x70: if (!(v & 1)) this.bitten = false; break
      case 0x80: if (v & 1) w.status = 0; break
      case 0x98: if (v & 1) { c.restart(0); c.partial = 0; c.since = this.soc.time } break
    }
  }
}
