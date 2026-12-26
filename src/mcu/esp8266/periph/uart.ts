import type { Soc } from "../soc"
import { APB_HZ } from "../soc"

const FIFO_DEPTH = 128
const RXFIFO_FULL = 1 << 0
const TXFIFO_EMPTY = 1 << 1
const PARITY_ERROR = 1 << 2
const FRAME_ERROR = 1 << 3
const RX_OVERFLOW = 1 << 4
const BREAK = 1 << 7
const RX_TIMEOUT = 1 << 8
const RESET_CLKDIV = 694
const RESET_CONF0 = 0x1c
const RESET_CONF1 = 0x6060

type Frame = { bits: number; count: number; start: number; bit: number }

export class Uart {
  readonly index: number
  private readonly soc: Soc
  private raw = 0
  private enable = 0
  private clkdiv = RESET_CLKDIV
  private conf0 = RESET_CONF0
  private conf1 = RESET_CONF1
  private readonly tx: number[] = []
  private readonly rx: number[] = []
  private frame: Frame | null = null
  private sent = 0
  txLevel = true
  private rxLevel = true
  private rxFrame: { start: number; bit: number; at: number; value: number } | null = null
  private rxQuiet = Infinity
  expiry = Infinity
  onByte: (byte: number, time: number) => void = () => {}

  constructor(soc: Soc, index: number) {
    this.soc = soc
    this.index = index
  }
  reset() {
    this.raw = 0
    this.enable = 0
    this.clkdiv = RESET_CLKDIV
    this.conf0 = RESET_CONF0
    this.conf1 = RESET_CONF1
    this.tx.length = 0
    this.rx.length = 0
    this.frame = null
    this.txLevel = true
    this.rxFrame = null
    this.rxQuiet = Infinity
    this.expiry = Infinity
  }

  get baud() {
    return APB_HZ / Math.max(1, this.clkdiv)
  }
  get txInverted() {
    return (this.conf0 & (1 << 22)) !== 0
  }
  get format() {
    return { data: this.dataBits, parity: this.conf0 & 2 ? (this.conf0 & 1 ? "odd" : "even") : "none", stop: this.stopBits } as const
  }
  private get dataBits() {
    return 5 + ((this.conf0 >> 2) & 3)
  }
  private get stopBits() {
    return [1, 1, 1.5, 2][(this.conf0 >> 4) & 3]
  }
  private status() {
    let s = this.raw
    if (this.tx.length <= ((this.conf1 >> 8) & 0x7f)) s |= TXFIFO_EMPTY
    if (this.rx.length > (this.conf1 & 0x7f)) s |= RXFIFO_FULL
    return s
  }
  get pending() {
    return (this.status() & this.enable) !== 0
  }

  send(byte: number) {
    if (this.tx.length >= FIFO_DEPTH) return
    this.tx.push(byte & 0xff)
    if (!this.frame) this.startFrame(this.soc.apb)
    this.soc.levelChanged()
  }
  busyFor() {
    if (this.tx.length < FIFO_DEPTH || !this.frame) return 0
    return Math.max(1, this.frame.start + this.frame.bit * (this.frame.count - 1 + this.stopBits) - this.soc.apb)
  }
  private startFrame(at: number) {
    const byte = this.tx.shift()!
    const n = this.dataBits
    const data = byte & ((1 << n) - 1)
    let bits = data << 1
    let count = n + 1
    if (this.conf0 & 2) {
      let ones = 0
      for (let i = 0; i < n; i++) ones += (data >> i) & 1
      bits |= ((ones & 1) ^ (this.conf0 & 1)) << count++
    }
    bits |= 1 << count++
    this.frame = { bits, count, start: at, bit: Math.max(1, this.clkdiv) }
    this.sent = 0
    this.onByte(data, at / APB_HZ)
    this.drive(false)
    this.plan()
  }
  private drive(level: boolean) {
    if (this.txInverted) level = !level
    if (level === this.txLevel) return
    this.txLevel = level
    this.soc.padsChanged(0xffff)
  }
  private plan() {
    const f = this.frame
    let next = Infinity
    if (f) {
      const last = this.sent === f.count - 1
      next = f.start + f.bit * (last ? f.count - 1 + this.stopBits : this.sent + 1)
    }
    if (this.rxFrame) next = Math.min(next, this.rxFrame.at)
    this.expiry = Math.min(next, this.rxQuiet)
    this.soc.reschedule()
  }
  expire() {
    const now = this.expiry
    const f = this.frame
    if (f) {
      const last = this.sent === f.count - 1
      const due = f.start + f.bit * (last ? f.count - 1 + this.stopBits : this.sent + 1)
      if (due <= now) {
        if (last) {
          this.frame = null
          if (this.tx.length) this.startFrame(due)
          this.soc.levelChanged()
        } else {
          this.sent++
          this.drive(((f.bits >> this.sent) & 1) === 1)
        }
      }
    }
    if (this.rxFrame && this.rxFrame.at <= now) this.sampleRx()
    if (this.rxQuiet <= now) {
      this.rxQuiet = Infinity
      if (this.rx.length && (this.conf1 >>> 31) & 1) {
        this.raw |= RX_TIMEOUT
        this.soc.levelChanged()
      }
    }
    this.plan()
  }

  setRx(level: boolean, at: number) {
    if (this.conf0 & (1 << 19)) level = !level
    if (level === this.rxLevel) return
    this.rxLevel = level
    if (level || this.rxFrame) return
    const bit = Math.max(1, this.clkdiv)
    this.rxFrame = { start: at, bit: 0, at: at + bit / 2, value: 0 }
    this.rxQuiet = Infinity
    this.plan()
  }
  private sampleRx() {
    const f = this.rxFrame!
    const bit = Math.max(1, this.clkdiv)
    const data = this.dataBits
    const parity = this.conf0 & 2 ? 1 : 0
    const level = this.rxLevel ? 1 : 0
    if (f.bit === 0 && level) {
      this.rxFrame = null
      return
    }
    if (f.bit > 0) f.value |= level << (f.bit - 1)
    if (f.bit === data + parity + 1) {
      this.rxFrame = null
      this.received(f.value, data, parity === 1, level === 1)
      this.rxQuiet = f.start + bit * (data + parity + 2) + ((this.conf1 >> 24) & 0x7f) * 8 * bit
      return
    }
    f.bit++
    f.at = f.start + bit * (f.bit + 0.5)
  }
  private received(value: number, data: number, parity: boolean, stop: boolean) {
    const byte = value & ((1 << data) - 1)
    if (!stop) this.raw |= value === 0 ? BREAK | FRAME_ERROR : FRAME_ERROR
    if (parity) {
      let ones = this.conf0 & 1
      for (let i = 0; i <= data; i++) ones ^= (value >> i) & 1
      if (ones) this.raw |= PARITY_ERROR
    }
    this.push(byte)
  }
  push(byte: number) {
    if (this.rx.length >= FIFO_DEPTH) this.raw |= RX_OVERFLOW
    else this.rx.push(byte)
    this.soc.levelChanged()
  }

  read(offset: number, effect: boolean) {
    switch (offset) {
      case 0x00: {
        const v = effect ? this.rx.shift() : this.rx[0]
        if (effect) this.soc.levelChanged()
        return v ?? 0
      }
      case 0x04: return this.status()
      case 0x08: return this.status() & this.enable
      case 0x0c: return this.enable
      case 0x14: return this.clkdiv
      case 0x1c: return this.rx.length | (this.rxLevel ? 1 << 15 : 0) | (this.tx.length << 16) | (this.txLevel ? 1 << 31 : 0)
      case 0x20: return this.conf0
      case 0x24: return this.conf1
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00: return this.send(v)
      case 0x0c:
        this.enable = v & 0x1ff
        break
      case 0x10:
        this.raw &= ~v
        break
      case 0x14:
        this.clkdiv = v & 0xfffff
        break
      case 0x20:
        this.conf0 = v
        if (this.txInverted) this.soc.unsupported(`UART${this.index} inverted TX at the terminal`)
        if (v & (1 << 17)) this.rx.length = 0
        if (v & (1 << 18)) this.tx.length = 0
        break
      case 0x24:
        this.conf1 = v
        break
    }
    this.soc.levelChanged()
  }
}
