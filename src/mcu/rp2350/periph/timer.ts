import { NEVER, type Peripheral, type Soc } from "../soc"
import type { Ticks } from "./ticks"

const WORD = 2 ** 32

/** A 64-bit microsecond timer with four alarms (RP2350 datasheet §12.8). */
export class Timer implements Peripheral {
  private readonly alarms = new Float64Array(4)
  private readonly targets = new Float64Array(4)
  private armed = 0
  private raw = 0
  private enable = 0
  private force = 0
  private paused = false
  private halted = 0
  private held = false
  private locked = false
  private fast = false
  private debug = 7
  private latched = 0
  private staged = 0
  private still = 0
  private offset = 0
  private readonly soc: Soc
  private readonly ticks: Ticks
  private readonly source: number
  private readonly line: number

  constructor(soc: Soc, ticks: Ticks, source: number, line: number) {
    this.soc = soc
    this.ticks = ticks
    this.source = source
    this.line = line
  }
  reset() {
    this.alarms.fill(0)
    this.armed = this.raw = this.enable = this.force = this.latched = this.staged = 0
    this.halted = 0
    this.paused = this.held = this.locked = this.fast = false
    this.debug = 7
    this.offset = this.counted
    this.update()
  }
  private get counted() {
    return this.fast ? this.soc.cycle : this.ticks.count(this.source)
  }
  private timeOf(count: number) {
    return this.fast ? this.soc.timeAt(count) : this.ticks.timeOf(this.source, count)
  }
  get now() {
    return this.stands ? this.still : this.counted - this.offset
  }
  private get stands() {
    return this.paused || (this.halted & this.debug & 6) !== 0
  }
  private change(what: () => void) {
    const now = this.now
    what()
    this.still = now
    if (!this.stands) this.offset = this.counted - now
  }
  /** The cores that stand in Debug Mode, which DBGPAUSE may hold the timer for. */
  debugging(cores: number) {
    if (this.halted === cores << 1) return
    this.change(() => (this.halted = cores << 1))
    this.soc.reschedule()
  }
  private aim(n: number) {
    const now = this.now
    this.targets[n] = now + ((((this.alarms[n] - now) % WORD) + WORD) % WORD)
  }
  private aimAll() {
    for (let n = 0; n < 4; n++) this.aim(n)
  }
  get expiry() {
    if (!this.armed || this.stands) return NEVER
    let at = NEVER
    for (let n = 0; n < 4; n++) if (this.armed & (1 << n)) at = Math.min(at, this.timeOf(this.targets[n] + this.offset))
    return at
  }
  expire() {
    const now = this.now
    for (let n = 0; n < 4; n++)
      if (this.armed & (1 << n) && this.targets[n] <= now) {
        this.armed &= ~(1 << n)
        this.raw |= 1 << n
      }
    this.update()
  }
  private update() {
    const on = (this.raw & this.enable) | this.force
    for (let n = 0; n < 4; n++) this.soc.interrupt(this.line + n, (on & (1 << n)) !== 0)
    this.soc.reschedule()
  }
  peek(offset: number) {
    return offset === 0x08 ? (this.held ? this.latched : this.now) / WORD : offset === 0x0c ? this.now % WORD : this.read(offset)
  }
  read(offset: number) {
    switch (offset) {
      case 0x08: {
        const high = (this.held ? this.latched : this.now) / WORD
        this.held = false
        return high
      }
      case 0x0c:
        this.latched = this.now
        this.held = true
        return this.latched % WORD
      case 0x10: case 0x14: case 0x18: case 0x1c: return this.alarms[(offset - 0x10) >> 2]
      case 0x20: return this.armed
      case 0x24: return this.now / WORD
      case 0x28: return this.now % WORD
      case 0x2c: return this.debug
      case 0x30: return this.paused ? 1 : 0
      case 0x34: return this.locked ? 1 : 0
      case 0x38: return this.fast ? 1 : 0
      case 0x3c: return this.raw
      case 0x40: return this.enable
      case 0x44: return this.force
      case 0x48: return (this.raw & this.enable) | this.force
    }
    return 0
  }
  private set(to: number) {
    if (this.stands) this.still = to
    else this.offset = this.counted - to
    this.aimAll()
  }
  write(offset: number, v: number) {
    if (this.locked) return
    switch (offset) {
      case 0x00: this.set((v >>> 0) * WORD + this.staged); break
      case 0x04: this.staged = v >>> 0; return
      case 0x10: case 0x14: case 0x18: case 0x1c: {
        const n = (offset - 0x10) >> 2
        this.alarms[n] = v >>> 0
        this.armed |= 1 << n
        this.aim(n)
        break
      }
      case 0x20: this.armed &= ~v; break
      case 0x2c: this.change(() => (this.debug = v & 6)); break
      case 0x30: this.change(() => (this.paused = (v & 1) !== 0)); break
      case 0x38: this.change(() => (this.fast = (v & 1) !== 0)); break
      case 0x34: this.locked = (v & 1) !== 0; return
      case 0x3c: this.raw &= ~v; break
      case 0x40: this.enable = v & 15; break
      case 0x44: this.force = v & 15; break
    }
    this.update()
  }
}
