import type { Soc } from "../soc"
import { APB_HZ } from "../soc"

const MASK = 0xc18
const STATUS = 0xc20
const CLEAR = 0xc24
const TIME_LOW = 0x1048
const TIME_HIGH = 0x104c
const TIMER1_CONTROL = 0x10c8
const TIMER1_LOW = 0x10cc
const TIMER1_HIGH = 0x10d0
const TIMER1_INTERRUPT = 1 << 26
const ARM = 1 << 31
const TICKS_PER_US = APB_HZ / 1e6

export class Mac {
  private readonly soc: Soc
  private mask = 0
  private status = 0
  private control = 0
  private readonly target = [0, 0]
  expiry = Infinity
  onInterrupt: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.mask = 0
    this.status = 0
    this.control = 0
    this.target.fill(0)
    this.expiry = Infinity
  }
  get pending() {
    return (this.status & this.mask) !== 0
  }
  private get now() {
    return Math.floor(this.soc.apb / TICKS_PER_US)
  }
  expire() {
    this.expiry = Infinity
    this.raise(TIMER1_INTERRUPT)
  }
  raise(bits: number) {
    this.status |= bits
    if (this.pending) this.onInterrupt()
  }
  get raised() {
    return this.status
  }
  read(offset: number): number | null {
    switch (offset) {
      case MASK: return this.mask
      case STATUS: return this.status & this.mask
      case TIME_LOW: return this.now | 0
      case TIME_HIGH: return Math.floor(this.now / 2 ** 32) | 0
      case TIMER1_CONTROL: return this.control
      case TIMER1_LOW: return this.target[0]
      case TIMER1_HIGH: return this.target[1]
    }
    return null
  }
  write(offset: number, v: number): boolean {
    switch (offset) {
      case MASK:
        this.mask = v
        if (this.pending) this.onInterrupt()
        return true
      case CLEAR:
        this.status &= ~v
        return true
      case TIMER1_LOW:
        this.target[0] = v
        return true
      case TIMER1_HIGH:
        this.target[1] = v
        return true
      case TIMER1_CONTROL:
        this.control = v
        this.expiry = v & ARM ? Math.max(this.soc.apb, ((this.target[0] >>> 0) + (this.target[1] >>> 0) * 2 ** 32) * TICKS_PER_US) : Infinity
        this.soc.reschedule()
        return true
    }
    return false
  }
}
