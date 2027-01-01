import { IRQ, NEVER, type Soc } from "../soc"
import type { Gpio } from "./gpio"
import { Interpolator } from "./interpolator"
import { TICK, type Ticks } from "./ticks"

const FIFO_DEPTH = 4
const WORD = 2 ** 32

type Core = { fifo: number[]; overflowed: boolean; underflowed: boolean; bells: number; low: number; high: number; due: boolean; interpolators: [Interpolator, Interpolator] }

/** The single-cycle IO block the two cores share (RP2350 datasheet §3.1). */
export class Sio {
  private readonly soc: Soc
  private readonly gpio: Gpio
  private readonly ticks: Ticks
  private readonly cores: [Core, Core]
  private locks = 0
  private timerOn = false
  private offset = 0
  private fast = false
  private pauses = 12
  private halted = 0
  private staged = 0
  onTimer: (core: number, on: boolean) => void = () => {}
  onSoftware: (core: number, on: boolean) => void = () => {}
  onFifo: (core: number) => void = () => {}
  softwareOf: (core: number) => boolean = () => false

  constructor(soc: Soc, gpio: Gpio, ticks: Ticks) {
    this.soc = soc
    this.gpio = gpio
    this.ticks = ticks
    const core = (): Core => ({ fifo: [], overflowed: false, underflowed: false, bells: 0, low: WORD - 1, high: WORD - 1, due: false, interpolators: [new Interpolator(0), new Interpolator(1)] })
    this.cores = [core(), core()]
  }
  reset() {
    for (const c of this.cores) {
      c.fifo.length = 0
      c.overflowed = c.underflowed = false
      c.bells = 0
      c.low = c.high = WORD - 1
      c.due = false
      c.interpolators.forEach((i) => i.reset())
    }
    this.locks = 0
    this.timerOn = true
    this.fast = false
    this.pauses = 12
    this.halted = 0
    this.staged = 0
    this.offset = this.counted
    this.gpio.setOut(0)
    this.gpio.setEnable(0)
    this.lines()
  }
  private get counted() {
    return this.fast ? this.soc.cycle : this.ticks.count(TICK.RISCV)
  }
  private get now() {
    return this.counts ? this.counted - this.offset : this.staged
  }
  private get counts() {
    return this.timerOn && !(this.halted & this.pauses)
  }
  private change(what: () => void) {
    const now = this.now
    what()
    this.setTime(now)
  }
  /** The cores that stand in Debug Mode, which MTIME_CTRL may hold the timer for. */
  debugging(cores: number) {
    if (this.halted === cores << 2) return
    this.change(() => (this.halted = cores << 2))
    this.lines()
  }
  private compareOf(c: Core) {
    return c.high * WORD + c.low
  }
  get expiry() {
    if (!this.counts) return NEVER
    let at = NEVER
    for (const c of this.cores) {
      if (c.due) continue
      const count = this.compareOf(c) + this.offset
      at = Math.min(at, this.fast ? this.soc.timeAt(count) : this.ticks.timeOf(TICK.RISCV, count))
    }
    return at
  }
  expire() {
    this.lines()
  }
  private lines() {
    this.cores.forEach((c, n) => {
      const due = this.now >= this.compareOf(c)
      c.due = due
      this.onTimer(n, due)
      this.soc.interrupt(IRQ.MTIMECMP, due, n)
      this.soc.interrupt(IRQ.SIO_FIFO, c.fifo.length > 0 || c.overflowed || c.underflowed, n)
      this.soc.interrupt(IRQ.SIO_BELL, c.bells !== 0, n)
    })
    this.soc.reschedule()
  }
  /** A word for a core from the other one. */
  push(core: number, v: number) {
    const c = this.cores[core]
    if (c.fifo.length < FIFO_DEPTH) c.fifo.push(v)
    else this.cores[core ^ 1].overflowed = true
    this.lines()
    this.onFifo(core)
  }
  pop(core: number) {
    const v = this.cores[core].fifo.shift()
    this.lines()
    return v
  }
  /** A read for the debugger: takes no lock and no word from a FIFO. */
  peek(offset: number, core: number): number {
    if (offset >= 0x100 && offset < 0x180) return this.locks & (1 << ((offset - 0x100) >> 2)) ? 0 : 1 << ((offset - 0x100) >> 2)
    if (offset === 0x58) return this.cores[core].fifo[0] ?? 0
    const pops = offset >= 0x80 && offset < 0x100 && (offset & 0x3f) >= 0x14 && (offset & 0x3f) < 0x20
    return this.read(pops ? offset + 12 : offset, core)
  }
  read(offset: number, core: number): number {
    const c = this.cores[core]
    const other = this.cores[core ^ 1]
    if (offset >= 0x80 && offset < 0x100) return c.interpolators[offset >= 0xc0 ? 1 : 0].read(offset & 0x3f)
    if (offset >= 0x100 && offset < 0x180) {
      const bit = 1 << ((offset - 0x100) >> 2)
      if (this.locks & bit) return 0
      this.locks |= bit
      return bit
    }
    switch (offset) {
      case 0x00: return core
      case 0x04: return this.gpio.inputs
      case 0x10: case 0x18: case 0x20: case 0x28: return this.gpio.out
      case 0x30: case 0x38: case 0x40: case 0x48: return this.gpio.enable
      case 0x50: return (c.fifo.length ? 1 : 0) | (other.fifo.length < FIFO_DEPTH ? 2 : 0) | (c.overflowed ? 4 : 0) | (c.underflowed ? 8 : 0)
      case 0x58:
        if (!c.fifo.length) {
          c.underflowed = true
          this.lines()
          return 0
        }
        return this.pop(core)!
      case 0x5c: return this.locks
      case 0x180: case 0x184: return other.bells
      case 0x188: case 0x18c: return c.bells
      case 0x1a0: return (this.softwareOf(0) ? 0x101 : 0) | (this.softwareOf(1) ? 0x202 : 0)
      case 0x1a4: return (this.timerOn ? 1 : 0) | (this.fast ? 2 : 0) | this.pauses
      case 0x1b0: return this.now % WORD
      case 0x1b4: return this.now / WORD
      case 0x1b8: return c.low
      case 0x1bc: return c.high
    }
    return 0
  }
  write(offset: number, v: number, core: number) {
    const c = this.cores[core]
    const other = this.cores[core ^ 1]
    if (offset >= 0x80 && offset < 0x100) return c.interpolators[offset >= 0xc0 ? 1 : 0].write(offset & 0x3f, v)
    if (offset >= 0x100 && offset < 0x180) {
      this.locks &= ~(1 << ((offset - 0x100) >> 2))
      return
    }
    switch (offset) {
      case 0x10: return this.gpio.setOut(v)
      case 0x18: return this.gpio.setOut(this.gpio.out | v)
      case 0x20: return this.gpio.setOut(this.gpio.out & ~v)
      case 0x28: return this.gpio.setOut(this.gpio.out ^ v)
      case 0x30: return this.gpio.setEnable(v)
      case 0x38: return this.gpio.setEnable(this.gpio.enable | v)
      case 0x40: return this.gpio.setEnable(this.gpio.enable & ~v)
      case 0x48: return this.gpio.setEnable(this.gpio.enable ^ v)
      case 0x50: c.overflowed = c.underflowed = false; break
      case 0x54: return this.push(core ^ 1, v)
      case 0x180: other.bells |= v & 255; break
      case 0x184: other.bells &= ~v; break
      case 0x188: c.bells |= v & 255; break
      case 0x18c: c.bells &= ~v; break
      case 0x1a0:
        for (const n of [0, 1]) {
          if (v & (1 << n)) this.onSoftware(n, true)
          else if (v & (256 << n)) this.onSoftware(n, false)
        }
        return
      case 0x1a4:
        this.change(() => {
          this.timerOn = (v & 1) !== 0
          this.fast = (v & 2) !== 0
          this.pauses = v & 12
        })
        break
      case 0x1b0: this.setTime(Math.floor(this.now / WORD) * WORD + (v >>> 0)); break
      case 0x1b4: this.setTime((v >>> 0) * WORD + (this.now % WORD)); break
      case 0x1b8: c.low = v >>> 0; break
      case 0x1bc: c.high = v >>> 0; break
    }
    this.lines()
  }
  private setTime(to: number) {
    this.staged = to
    this.offset = this.counted - to
  }
}
