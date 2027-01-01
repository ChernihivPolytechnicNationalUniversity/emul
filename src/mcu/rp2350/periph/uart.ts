import { NEVER, type Peripheral, type Soc } from "../soc"

const DEPTH = 32
const LEVELS = [4, 8, 16, 24, 28]
const RX = 1 << 4
const TX = 1 << 5
const RT = 1 << 6
const FE = 1 << 7
const PE = 1 << 8
const BE = 1 << 9
const OE = 1 << 10
const TIMEOUT_BITS = 32
const LOOPBACK = 1 << 7
const RTS_FLOW = 1 << 14
const CTS_FLOW = 1 << 15

type Frame = { bits: number; count: number; start: number; at: number }

/** The PL011 UART (RP2350 datasheet §12.1). */
export class Uart implements Peripheral {
  private readonly soc: Soc
  private readonly line: number
  private ibrd = 0
  private fbrd = 0
  private latched = { ibrd: 0, fbrd: 0 }
  private lcr = 0
  private cr = 0x300
  private ifls = 0x12
  private mask = 0
  private raw = 0
  private dma = 0
  private errors = 0
  private overrun = false
  private readonly tx: number[] = []
  private readonly rx: number[] = []
  private frame: Frame | null = null
  private incoming: Frame | null = null
  private level = true
  private clearToSend = true
  private ctsWired = false
  private frozen = { out: 0, in: 0 }
  private quietAt = NEVER
  out = true
  /** The request-to-send output, low to invite the other end to send. */
  rts = true
  onOutput: () => void = () => {}
  onByte: (byte: number) => void = () => {}

  constructor(soc: Soc, line: number) {
    this.soc = soc
    this.line = line
  }
  reset() {
    this.ibrd = this.fbrd = this.lcr = this.mask = this.raw = this.dma = this.errors = 0
    this.latched = { ibrd: 0, fbrd: 0 }
    this.cr = 0x300
    this.ifls = 0x12
    this.tx.length = this.rx.length = 0
    this.frame = this.incoming = null
    this.quietAt = NEVER
    this.drive(true)
    this.update()
  }
  get baud() {
    const divider = this.latched.ibrd + this.latched.fbrd / 64
    return divider ? this.soc.peripheralHz / (16 * divider) : 0
  }
  get enabled() {
    return (this.cr & 1) !== 0
  }
  get format() {
    return { data: ((this.lcr >> 5) & 3) + 5, parity: (this.lcr & 2 ? (this.lcr & 4 ? "even" : "odd") : "none") as "none" | "even" | "odd", stop: this.lcr & 8 ? 2 : 1 }
  }
  get sends() {
    return (this.cr & 0x101) === 0x101
  }
  get receives() {
    return (this.cr & 0x201) === 0x201
  }
  private get depth() {
    return this.lcr & 0x10 ? DEPTH : 1
  }
  get requests() {
    return { tx: (this.dma & 2) !== 0 && this.tx.length < this.depth, rx: (this.dma & 1) !== 0 && this.rx.length > 0 }
  }

  get expiry() {
    return Math.min(this.frame ? this.frame.at : NEVER, this.incoming ? this.incoming.at : NEVER, this.quietAt)
  }
  expire() {
    const now = this.soc.time
    if (this.frame && this.frame.at <= now) this.shiftOut(this.frame)
    if (this.incoming && this.incoming.at <= now) this.sample(this.incoming)
    if (this.quietAt <= now) {
      this.quietAt = NEVER
      if (this.rx.length) this.raw |= RT
      this.update()
    }
  }
  private drive(level: boolean) {
    if (level === this.out) return
    this.out = level
    this.onOutput()
    if (this.cr & LOOPBACK) this.hear(level)
  }
  private get frameBits() {
    const { data, parity, stop } = this.format
    return 1 + data + (parity === "none" ? 0 : 1) + stop
  }
  private parityOf(v: number) {
    let odd = 0
    for (let b = v; b; b >>= 1) odd ^= b & 1
    return this.lcr & 0x80 ? (this.lcr & 4 ? 0 : 1) : this.lcr & 4 ? odd : odd ^ 1
  }
  private begin(at: number) {
    if (this.frame || !this.tx.length || !this.sends || !this.baud || (this.cr & CTS_FLOW && !this.clearToSend)) return
    const { data, parity, stop } = this.format
    const v = this.tx.shift()! & (2 ** data - 1)
    let bits = v << 1
    let n = 1 + data
    if (parity !== "none") bits |= this.parityOf(v) << n++
    for (let k = 0; k < stop; k++) bits |= 1 << n++
    this.frame = { bits, count: 0, start: at, at }
    this.onByte(v)
    this.shiftOut(this.frame)
    if (this.tx.length <= this.txLevel) this.raw |= TX
  }
  private shiftOut(f: Frame) {
    if (f.count < this.frameBits) {
      this.drive((f.bits & (1 << f.count)) !== 0)
      f.count++
      f.at = f.start + f.count / this.baud
    } else {
      this.frame = null
      this.begin(f.at)
      if (!this.frame) this.drive((this.lcr & 1) === 0)
    }
    this.update()
  }
  private get txLevel() {
    return this.depth === 1 ? 0 : DEPTH - (LEVELS[4 - (this.ifls & 7)] ?? 16)
  }
  private get rxLevel() {
    return this.depth === 1 ? 1 : (LEVELS[(this.ifls >> 3) & 7] ?? 16)
  }
  /** Keeps how far along the characters are over a change of clk_peri. */
  freeze() {
    const { baud } = this
    if (!baud) return
    this.frozen.out = this.frame ? (this.frame.at - this.soc.time) * baud : 0
    this.frozen.in = this.incoming ? (this.incoming.at - this.soc.time) * baud : 0
  }
  thaw() {
    const { baud } = this
    const set = (f: Frame | null, bits: number, half: number) => {
      if (!f) return
      f.at = baud ? this.soc.time + bits / baud : NEVER
      if (baud) f.start = f.at - (f.count + half) / baud
    }
    set(this.frame, this.frozen.out, 0)
    set(this.incoming, this.frozen.in, 0.5)
    if (baud) this.begin(this.soc.time)
  }
  setClearToSend(low: boolean) {
    this.ctsWired = true
    if (low === this.clearToSend) return
    this.clearToSend = low
    this.begin(this.soc.time)
    this.update()
  }
  setInput(level: boolean) {
    if (!(this.cr & LOOPBACK)) this.hear(level)
  }
  private hear(level: boolean) {
    if (level === this.level) return
    this.level = level
    if (level || this.incoming || !this.receives || !this.baud) return
    const start = this.soc.time
    this.incoming = { bits: 0, count: 0, start, at: start + 0.5 / this.baud }
    this.soc.reschedule()
  }
  private sample(f: Frame) {
    const { data, parity } = this.format
    if (f.count === 0 && this.level) {
      this.incoming = null
      return this.soc.reschedule()
    }
    if (this.level) f.bits |= 1 << f.count
    f.count++
    f.at = f.start + (f.count + 0.5) / this.baud
    if (f.count < 2 + data + (parity === "none" ? 0 : 1)) return this.soc.reschedule()
    this.incoming = null
    let v = (f.bits >> 1) & (2 ** data - 1)
    if (parity !== "none" && ((f.bits >> (1 + data)) & 1) !== this.parityOf(v)) v |= 0x200
    if (!this.level) v |= f.bits === 0 ? 0x500 : 0x100
    this.receive(v)
  }
  private receive(v: number) {
    if (this.rx.length >= this.depth) {
      this.raw |= OE
      this.errors |= 8
      this.overrun = true
    } else this.rx.push(v)
    if (v & 0x100) this.raw |= FE
    if (v & 0x200) this.raw |= PE
    if (v & 0x400) this.raw |= BE
    if (this.rx.length >= this.rxLevel) this.raw |= RX
    this.quietAt = this.soc.time + TIMEOUT_BITS / this.baud
    this.update()
  }
  private update() {
    const rts = this.cr & RTS_FLOW ? this.rx.length >= this.rxLevel : (this.cr & (1 << 11)) === 0
    if (rts !== this.rts) {
      this.rts = rts
      this.onOutput()
    }
    this.soc.interrupt(this.line, (this.raw & this.mask) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }

  peek(offset: number) {
    return offset === 0 ? (this.rx[0] ?? 0) | (this.overrun ? 0x800 : 0) : this.read(offset)
  }
  read(offset: number) {
    switch (offset) {
      case 0x00: {
        const v = (this.rx.shift() ?? 0) | (this.overrun ? 0x800 : 0)
        this.overrun = false
        this.errors = (this.errors & 8) | ((v >> 8) & 15)
        if (this.rx.length < this.rxLevel) this.raw &= ~RX
        if (!this.rx.length) {
          this.raw &= ~RT
          this.quietAt = NEVER
        }
        this.update()
        return v
      }
      case 0x04: return this.errors
      case 0x18: return (this.tx.length ? 0 : 0x80) | (this.rx.length >= this.depth ? 0x40 : 0) | (this.tx.length >= this.depth ? 0x20 : 0) | (this.rx.length ? 0 : 0x10) | (this.frame || this.tx.length ? 8 : 0) | (this.ctsWired && this.clearToSend ? 1 : 0)
      case 0x24: return this.ibrd
      case 0x28: return this.fbrd
      case 0x2c: return this.lcr
      case 0x30: return this.cr
      case 0x34: return this.ifls
      case 0x38: return this.mask
      case 0x3c: return this.raw
      case 0x40: return this.raw & this.mask
      case 0x48: return this.dma
      case 0xfe0: return 0x11
      case 0xfe4: return 0x10
      case 0xfe8: return 0x34
      case 0xff0: return 0x0d
      case 0xff4: return 0xf0
      case 0xff8: return 0x05
      case 0xffc: return 0xb1
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00:
        if (this.tx.length < this.depth) this.tx.push(v & 255)
        if (this.tx.length > this.txLevel) this.raw &= ~TX
        this.begin(this.soc.time)
        break
      case 0x04: this.errors = 0; break
      case 0x24: this.ibrd = v & 0xffff; break
      case 0x28: this.fbrd = v & 63; break
      case 0x2c:
        this.lcr = v & 255
        this.latched = { ibrd: this.ibrd, fbrd: this.fbrd }
        if (!this.frame) this.drive((v & 1) === 0)
        break
      case 0x30:
        this.cr = v & 0xff87
        if (v & LOOPBACK) this.hear(this.out)
        this.begin(this.soc.time)
        break
      case 0x34: this.ifls = v & 63; break
      case 0x38: this.mask = v & 0x7ff; break
      case 0x44: this.raw &= ~v; break
      case 0x48: this.dma = v & 7; break
    }
    this.update()
  }
}
