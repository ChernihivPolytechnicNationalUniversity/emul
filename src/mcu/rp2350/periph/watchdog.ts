import { NEVER, type Peripheral, type Soc } from "../soc"
import { TICK, type Ticks } from "./ticks"

/** The watchdog and the scratch registers that outlive a reset (RP2350 datasheet §12.9). */
export class Watchdog implements Peripheral {
  private readonly soc: Soc
  private readonly ticks: Ticks
  private on = false
  private pauses = 7
  private halted = 0
  private left = 0
  private since = 0
  reason = 0
  readonly scratch = new Int32Array(8)
  onExpire: (forced: boolean) => void = () => {}

  constructor(soc: Soc, ticks: Ticks) {
    this.soc = soc
    this.ticks = ticks
  }
  reset() {
    this.on = false
    this.pauses = 7
    this.halted = 0
    this.left = this.since = 0
    this.soc.reschedule()
  }
  clear() {
    this.reason = 0
    this.scratch.fill(0)
  }
  private get count() {
    return this.ticks.count(TICK.WATCHDOG)
  }
  private get time() {
    return this.counts ? Math.max(0, this.left - (this.count - this.since)) : this.left
  }
  private get counts() {
    return this.on && !(this.halted & this.pauses)
  }
  private change(what: () => void) {
    const left = this.time
    what()
    this.left = left
    this.since = this.count
    this.soc.reschedule()
  }
  /** The cores that stand in Debug Mode, which may hold the watchdog. */
  debugging(cores: number) {
    if (this.halted !== cores << 1) this.change(() => (this.halted = cores << 1))
  }
  get expiry() {
    return this.counts ? this.ticks.timeOf(TICK.WATCHDOG, this.since + this.left) : NEVER
  }
  expire() {
    if (!this.counts || this.time > 0) return this.soc.reschedule()
    this.on = false
    this.reason = 1
    this.onExpire(false)
  }
  read(offset: number) {
    if (offset === 0) return this.time | (this.pauses << 24) | (this.on ? 1 << 30 : 0)
    if (offset === 8) return this.reason
    return offset >= 12 && offset < 0x2c ? this.scratch[(offset - 12) >> 2] : 0
  }
  write(offset: number, v: number) {
    if (offset === 0) {
      this.change(() => {
        this.pauses = (v >>> 24) & 7
        this.on = (v & (1 << 30)) !== 0
      })
      if (v < 0) {
        this.reason = 2
        this.on = false
        return this.onExpire(true)
      }
    } else if (offset === 4) {
      this.left = v & 0xffffff
      this.since = this.count
    } else if (offset >= 12 && offset < 0x2c) this.scratch[(offset - 12) >> 2] = v
    this.soc.reschedule()
  }
}
