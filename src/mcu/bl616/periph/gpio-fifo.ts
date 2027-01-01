import { IRQ, NEVER, type Peripheral, PINS, type Soc } from "../soc"

const DEPTH = 128
const EN = 1
const DMA = 1
const LATCHES = 1 << 1
const CLEAR = 1 << 2
const END_CLEAR = 1 << 3
const OVERFLOW = 1 << 4
const PARKED_HIGH = 1 << 7
const KEPT = 0xe3ff0083 | 0
const BUFFERED = 2
const SET_CLEAR = 3

/** What the FIFO moves on the pads. */
export interface FifoPads {
  follows(pin: number, kind: number): boolean
  setOut(pin: number, on: boolean): void
  refresh(match: (pin: number) => boolean): void
}

/** The FIFO that plays levels and coded bits on the pads (BL616 reference manual 0.98 §4.5.3-4.6). */
export class GpioFifo implements Peripheral {
  private readonly soc: Soc
  private readonly pads: FifoPads
  private wave = 0
  private config = 0
  private flags = 0
  private ended = false
  private readonly words: number[] = []
  private word: number | null = null
  private start = 0
  private passed = 0

  constructor(soc: Soc, pads: FifoPads) {
    this.soc = soc
    this.pads = pads
  }
  reset() {
    this.wave = 0xc8c8c800 | 0
    this.config = 0xe3800000 | 0
    this.flags = 0
    this.ended = false
    this.words.length = 0
    this.word = null
    this.update()
  }
  private get space() {
    return DEPTH - this.words.length
  }
  private get ready() {
    return this.space > ((this.config >> 16) & 127)
  }
  get request() {
    return (this.config & DMA) !== 0 && this.ready
  }
  private get total() {
    return Math.max(1, (this.wave >> 7) & 511)
  }
  private first(one: boolean) {
    return (this.wave >>> (one ? 24 : 16)) & 255
  }
  private get next() {
    const all = this.total
    if (this.config & LATCHES) return all
    return Math.min(all, ...[this.first(false), this.first(true)].filter((t) => t > this.passed))
  }
  get expiry() {
    return this.word === null ? NEVER : this.start + this.next / this.soc.xclkHz
  }
  expire() {
    if (this.expiry > this.soc.time) return
    const { next, total } = this
    if (next < total) {
      this.passed = next
      this.play()
    } else {
      this.word = null
      this.begin(this.start + total / this.soc.xclkHz)
      if (this.word === null) {
        this.ended = true
        this.play()
      }
    }
    this.update()
  }
  private begin(at: number) {
    if (this.word !== null || !(this.wave & EN) || !this.words.length) return
    this.word = this.words.shift()!
    this.start = at
    this.passed = 0
    this.play()
  }
  private level(one: boolean) {
    return this.passed < this.first(one) !== (((this.wave >> (one ? 2 : 1)) & 1) !== 0)
  }
  /** Sets the pins that follow the FIFO to what it plays now, or to the level they park at. */
  play() {
    const { word } = this
    const latches = (this.config & LATCHES) !== 0
    const pins: number[] = []
    for (let p = 0; p < PINS; p++) {
      if (!this.pads.follows(p, latches ? SET_CLEAR : BUFFERED)) continue
      if (word === null) this.pads.setOut(p, (this.config & PARKED_HIGH) !== 0)
      else if (!latches) this.pads.setOut(p, this.level(((word >> (p % 16)) & 1) !== 0))
      else if ((word >> (p % 8)) & 0x101) this.pads.setOut(p, ((word >> (p % 8)) & 1) !== 0)
      pins.push(p)
    }
    if (pins.length) this.pads.refresh((p) => pins.includes(p))
  }
  private get status() {
    return (this.ended ? 1 : 0) | (this.ready ? 2 : 0) | (this.flags ? 4 : 0)
  }
  private update() {
    this.soc.interrupt(IRQ.GPIO_FIFO, (this.status & ~(this.config >> 23) & (this.config >>> 29)) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  read(offset: number) {
    if (offset === 0xafc) return this.wave
    return offset === 0xb00 ? this.config | this.flags | (this.space << 8) | (this.status << 26) : 0
  }
  write(offset: number, v: number) {
    if (offset === 0xafc) {
      this.wave = v
      if (!(v & EN) && this.word !== null) {
        this.word = null
        this.play()
      }
    } else if (offset === 0xb00) {
      const parked = (this.config ^ v) & (PARKED_HIGH | LATCHES)
      this.config = v & KEPT
      if (v & CLEAR) {
        this.words.length = 0
        this.flags = 0
      }
      if (v & END_CLEAR) this.ended = false
      if (parked && this.word === null) this.play()
    } else if (this.space) this.words.push(v & 0xffff)
    else this.flags |= OVERFLOW
    this.begin(this.soc.time)
    this.update()
  }
}
