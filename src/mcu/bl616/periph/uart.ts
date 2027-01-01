import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const DEPTH = 32
const TX_END = 1
const RX_END = 1 << 1
const TX_READY = 1 << 2
const RX_READY = 1 << 3
const RX_TIMEOUT = 1 << 4
const RX_PARITY = 1 << 5
const TX_ERROR = 1 << 6
const RX_ERROR = 1 << 7
const RX_COUNT = 1 << 9
const BAUD_BY_START = 1 << 10
const BAUD_BY_55 = 1 << 11
const FREE_RUN = 4
const SWAPPED = 1

type Frame = { bits: number; length: number; count: number; start: number; period: number }

/** The BL616 UART (reference manual 0.98 §10). */
export class Uart implements Peripheral {
  private readonly soc: Soc
  private readonly line: number
  private readonly clock: () => number
  private txConfig = 0
  private rxConfig = 0
  private periods = 0
  private data = 0
  private timeout = 0
  private software = 0
  private raw = 0
  private mask = 0
  private enable = 0
  private counting = 0
  private received = 0
  private dma = 0
  private levels = 0
  private errors = 0
  private readonly other = new Map<number, number>()
  private readonly tx: number[] = []
  private readonly rx: number[] = []
  private frame: Frame | null = null
  private incoming: Frame | null = null
  private sent = 0
  private gathered = 0
  private quietAt = NEVER
  private level = true
  private measured: { from: number; edges: number } | null = null
  private detected = 0
  private clearToSend = true
  out = true
  rts = false
  onOutput: () => void = () => {}

  constructor(soc: Soc, unit: number, clock: () => number) {
    this.soc = soc
    this.line = IRQ.UART + unit
    this.clock = clock
  }
  reset() {
    this.txConfig = 0x0f00
    this.rxConfig = 0x0700
    this.periods = 0x00ff00ff
    this.data = this.software = this.raw = this.counting = this.received = this.dma = this.levels = this.errors = this.detected = 0
    this.timeout = 0x0f
    this.mask = this.enable = 0xfff
    this.other.clear()
    this.tx.length = this.rx.length = 0
    this.frame = this.incoming = this.measured = null
    this.sent = this.gathered = 0
    this.quietAt = NEVER
    this.drive(true)
    this.update()
  }
  get baud() {
    return this.clock() / ((this.periods & 0xffff) + 1)
  }
  private get listeningBaud() {
    return this.clock() / ((this.periods >>> 16) + 1)
  }
  get sends() {
    return (this.txConfig & 1) !== 0
  }
  get receives() {
    return (this.rxConfig & 1) !== 0
  }
  get format() {
    const c = this.txConfig
    return { data: ((c >> 8) & 7) + 1, parity: (c & 0x10 ? (c & 0x20 ? "odd" : "even") : "none") as "none" | "even" | "odd", stop: (((c >> 11) & 3) + 1) / 2 }
  }
  private get space() {
    return DEPTH - this.tx.length
  }
  private get txReady() {
    return this.space > ((this.levels >> 16) & 31)
  }
  private get rxReady() {
    return this.rx.length > ((this.levels >> 24) & 31)
  }
  get requests() {
    return { tx: (this.dma & 1) !== 0 && this.txReady, rx: (this.dma & 2) !== 0 && this.rxReady }
  }
  private parityOf(v: number, odd: boolean) {
    let p = odd ? 1 : 0
    for (let b = v; b; b >>= 1) p ^= b & 1
    return p
  }

  get expiry() {
    const due = (f: Frame | null, half: number) => (f ? f.start + Math.min(f.length, f.count + half) * f.period : NEVER)
    return Math.min(due(this.frame, 0), due(this.incoming, 0.5), this.quietAt)
  }
  expire() {
    const now = this.soc.time
    if (this.frame && this.frame.start + Math.min(this.frame.length, this.frame.count) * this.frame.period <= now) this.shiftOut(this.frame)
    if (this.incoming && this.incoming.start + (this.incoming.count + 0.5) * this.incoming.period <= now) this.sample(this.incoming)
    if (this.quietAt <= now) {
      this.quietAt = NEVER
      this.raw |= RX_TIMEOUT
      this.update()
    }
    this.soc.reschedule()
  }
  private drive(level: boolean) {
    if (this.software & 1) level = (this.software & 2) !== 0
    if (level === this.out) return
    this.out = level
    this.onOutput()
  }
  private begin(at: number) {
    if (this.frame || !this.tx.length || !this.sends || !this.clock() || (this.txConfig & 2 && !this.clearToSend)) return
    if (!(this.txConfig & FREE_RUN) && this.sent > this.txConfig >>> 16) return
    const { data, parity, stop } = this.format
    let v = this.tx.shift()! & (2 ** data - 1)
    if (this.data & SWAPPED) v = Array.from({ length: data }, (_, n) => ((v >> n) & 1) << (data - 1 - n)).reduce((a, b) => a | b, 0)
    let bits = v << 1
    let n = 1 + data
    if (parity !== "none") bits |= this.parityOf(v, parity === "odd") << n++
    bits |= 3 << n
    this.frame = { bits, length: n + stop, count: 0, start: at, period: 1 / this.baud }
    this.sent++
    this.shiftOut(this.frame)
  }
  private shiftOut(f: Frame) {
    if (f.count < f.length) {
      const level = (f.bits >> f.count) & 1
      this.drive(level !== 0)
      do f.count++
      while (f.count < f.length && ((f.bits >> f.count) & 1) === level)
      return this.update()
    }
    this.frame = null
    if (!(this.txConfig & FREE_RUN) && this.sent === (this.txConfig >>> 16) + 1) {
      this.raw |= TX_END
      this.sent++
    }
    this.begin(f.start + f.length * f.period)
    this.update()
  }
  setClearToSend(low: boolean) {
    if (low === this.clearToSend) return
    this.clearToSend = low
    this.begin(this.soc.time)
    this.update()
  }
  setInput(level: boolean) {
    if (level === this.level) return
    this.level = level
    if (this.rxConfig & 2) this.measure(level)
    if (level || this.incoming || !this.receives || !this.clock()) return
    this.incoming = { bits: 0, length: NEVER, count: 0, start: this.soc.time, period: 1 / this.listeningBaud }
    this.quietAt = NEVER
    this.soc.reschedule()
  }
  /** Works out the bit time from the start bit, and from the five falling edges of a 0x55. */
  private measure(level: boolean) {
    const now = this.soc.time
    const ticks = (seconds: number) => Math.max(0, Math.round(seconds * this.clock()) - 1) & 0xffff
    if (!level && !this.measured) {
      this.measured = { from: now, edges: 0 }
      return
    }
    const m = this.measured
    if (!m) return
    m.edges++
    if (m.edges === 1) {
      this.detected = (this.detected & ~0xffff) | ticks(now - m.from)
      this.raw |= BAUD_BY_START
    } else if (m.edges === 9) {
      this.detected = (this.detected & 0xffff) | (ticks((now - m.from) / 9) << 16)
      this.raw |= BAUD_BY_55
      this.measured = null
    }
    this.update()
  }
  private sample(f: Frame) {
    if (f.count === 0 && this.level) {
      this.incoming = null
      return
    }
    if (this.level) f.bits |= 1 << f.count
    f.count++
    const data = ((this.rxConfig >> 8) & 7) + 1
    const checked = (this.rxConfig & 0x10) !== 0
    if (f.count < 2 + data + (checked ? 1 : 0)) return
    this.incoming = null
    let v = (f.bits >> 1) & (2 ** data - 1)
    if (checked && ((f.bits >> (1 + data)) & 1) !== this.parityOf(v, (this.rxConfig & 0x20) !== 0)) this.raw |= RX_PARITY
    if (this.data & SWAPPED) v = Array.from({ length: data }, (_, n) => ((v >> n) & 1) << (data - 1 - n)).reduce((a, b) => a | b, 0)
    this.receive(v)
  }
  private receive(v: number) {
    if (this.rx.length < DEPTH) this.rx.push(v)
    else this.errors |= 0x40
    if (this.gathered++ === this.rxConfig >>> 16) {
      this.raw |= RX_END
      this.gathered = 0
    }
    this.received = (this.received + 1) & 0xffff
    if (this.received > (this.counting & 0xffff)) this.raw |= RX_COUNT
    this.quietAt = this.soc.time + (this.timeout + 1) / this.listeningBaud
    this.update()
  }
  private get status() {
    return this.raw | (this.txReady ? TX_READY : 0) | (this.rxReady ? RX_READY : 0) | (this.errors & 0x30 ? TX_ERROR : 0) | (this.errors & 0xc0 ? RX_ERROR : 0)
  }
  private update() {
    const rts = this.software & 4 ? (this.software & 8) !== 0 : this.rx.length >= DEPTH - 1
    if (rts !== this.rts) {
      this.rts = rts
      this.onOutput()
    }
    this.soc.interrupt(this.line, (this.status & ~this.mask & this.enable) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  read(offset: number) {
    switch (offset) {
      case 0x00: return this.txConfig
      case 0x04: return this.rxConfig
      case 0x08: return this.periods
      case 0x0c: return this.data
      case 0x18: return this.timeout
      case 0x1c: return this.software
      case 0x20: return this.status
      case 0x24: return this.mask
      case 0x2c: return this.enable
      case 0x30: return (this.frame ? 1 : 0) | (this.incoming ? 2 : 0)
      case 0x34: return this.detected
      case 0x50: return (this.counting & 0xffff) | (this.received << 16)
      case 0x80: return this.dma | this.errors
      case 0x84: return this.space | (this.rx.length << 8) | (this.levels & 0x1f1f0000)
      case 0x8c: {
        const v = this.rx.shift()
        if (v === undefined) this.errors |= 0x80
        this.update()
        return v ?? 0
      }
    }
    return this.other.get(offset) ?? 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00:
        if (!(this.txConfig & 1) && v & 1) this.sent = 0
        this.txConfig = v
        this.begin(this.soc.time)
        break
      case 0x04:
        if (!(v & 1)) this.incoming = null
        if (v & 2 && !(this.rxConfig & 2)) this.measured = null
        this.rxConfig = v
        break
      case 0x08: this.periods = v; break
      case 0x0c: this.data = v & 1; break
      case 0x18: this.timeout = v & 255; break
      case 0x1c:
        this.software = v & 15
        if (v & 1 || !this.frame) this.drive(true)
        break
      case 0x24: this.mask = v & 0xfff; break
      case 0x28: this.raw &= ~v; break
      case 0x2c: this.enable = v & 0xfff; break
      case 0x50:
        this.counting = v & 0xffff
        if (v & (1 << 16)) this.received = 0
        break
      case 0x80:
        this.dma = v & 3
        if (v & 4) {
          this.tx.length = 0
          this.errors &= ~0x30
        }
        if (v & 8) {
          this.rx.length = 0
          this.errors &= ~0xc0
        }
        break
      case 0x84: this.levels = v & 0x1f1f0000; break
      case 0x88:
        if (this.tx.length < DEPTH) this.tx.push(v & 255)
        else this.errors |= 0x10
        this.begin(this.soc.time)
        break
      default: this.other.set(offset, v)
    }
    this.update()
  }
}
/** What the signal selector of a pin puts on it. */
export const UART_SIGNALS = ["0rts", "0cts", "0tx", "0rx", "1rts", "1cts", "1tx", "1rx"] as const
