/**
 * IWDG: a 12-bit down-counter on LSI (32 kHz) through PR; once started by the 0xCCCC key it
 * cannot be stopped, and reaching 0 resets the chip. The 0x5555 key opens PR/RLR, 0xAAAA
 * reloads. Debug freeze (DBGMCU) is not honoured: a halted core lets the dog bite.
 *
 * WWDG: a 7-bit down-counter on PCLK1 / 4096 / 2^WDGTB; the chip resets when T6 clears
 * (0x40 → 0x3F), or when the counter is refreshed while above the window W. The early
 * wake-up interrupt fires at T = 0x40 when EWI is set.
 */
import type { Clocked } from "./clocked"
import { RegBlock, type RegDef } from "./regblock"

const LSI_HZ = 32000

export class Iwdg extends RegBlock implements Clocked {
  private readonly windowed: boolean
  private readonly updates: { index: number; value: number; flag: number; due: number }[] = []
  onStart?: () => void
  private started = false
  private unlocked = false
  private counter = 0xfff
  /** Core cycles to the next decrement. */
  private due = Infinity
  private hclkHz = 16e6
  private active = false
  onActive: (on: boolean) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  /** The counter hit zero: reset the chip. */
  onReset: () => void = () => {}

  private readonly rm0390: boolean
  standbyReset = false
  lsiRunning = false
  private pclk1Hz = 16e6
  onUnsupported: (what: string) => void = () => {}

  constructor(windowed = false, rm0390 = false) {
    super("IWDG", 0x40003000, 0x400, [
      { name: "KR", offset: 0x00, rw: 0 },
      { name: "PR", offset: 0x04, rw: 7 },
      { name: "RLR", offset: 0x08, reset: 0xfff, rw: 0xfff },
      { name: "SR", offset: 0x0c, rw: 0 },
      ...(windowed ? [{ name: "WINR", offset: 0x10, reset: 0xfff, rw: 0xfff }] : []),
    ])
    this.windowed = windowed
    this.rm0390 = rm0390
  }

  setClock(hclkHz: number, pclk1Hz = hclkHz) {
    if (this.windowed || this.rm0390) {
      this.due *= hclkHz / this.hclkHz
      for (const update of this.updates) update.due *= hclkHz / this.hclkHz
    }
    this.hclkHz = hclkHz
    this.pclk1Hz = pclk1Hz
    if (this.rm0390 && this.busTooSlowForUpdates()) this.strandUpdates("APB1 clock below twice the IWDG clock", "2.9.3, 2.9.4")
  }

  private updatesClocked() {
    return !this.rm0390 || this.started || this.lsiRunning
  }

  private busTooSlowForUpdates() {
    return this.pclk1Hz < 2 * LSI_HZ
  }

  enterStop() {
    this.strandUpdates("Stop entered during the update", "2.9.1, 2.9.2")
  }

  private strandUpdates(cause: string, sections: string) {
    for (const update of this.updates) {
      if (update.due === Infinity) continue
      update.due = Infinity
      this.onUnsupported(`IWDG ${update.index === 1 ? "PVU" : "RVU"} stays set until reset: ${cause} (silicon erratum ES0298 ${sections})`)
    }
  }

  reset() {
    super.reset()
    if (this.counter === undefined) return
    this.started = this.unlocked = false
    if (this.rm0390 && this.standbyReset) {
      for (const update of this.updates) {
        this.regs[3] |= update.flag
        update.value = this.regs[update.index]
      }
    } else this.updates.length = 0
    this.counter = 0xfff
    this.due = Infinity
    this.setActive(this.updates.length > 0)
  }

  get running(): boolean {
    return this.started
  }

  /** The hardware-watchdog option byte: the dog runs from reset with the reset PR/RLR (512 ms). */
  hardwareStart() {
    this.write(0, 0xcccc, 4)
  }

  private tickCycles() {
    const pr = this.regs[1] & 7
    return ((4 << (this.rm0390 ? Math.min(pr, 6) : pr)) * this.hclkHz) / LSI_HZ
  }

  acceptsSubword(_offset: number, size: 1 | 2) {
    return size === 2
  }

  write(offset: number, value: number, size: 1 | 2 | 4): void {
    this.sync()
    super.write(offset, value, size)
    this.reschedule()
  }

  protected onWrite(d: RegDef, next: number, _old: number, written: number): number | void {
    switch (d.name) {
      case "KR":
        if (this.rm0390) this.unlocked = false
        switch (written & 0xffff) {
          case 0x5555:
            this.unlocked = true
            break
          case 0xaaaa:
            if (this.windowed && this.started && this.counter > this.regs[4]) {
              this.onReset()
              break
            }
            this.counter = this.regs[2] & 0xfff
            if (this.started) this.due = this.tickCycles()
            break
          case 0xcccc:
            if (!this.started) {
              this.started = true
              this.onStart?.()
              this.counter = this.windowed || this.rm0390 ? 0xfff : this.regs[2] & 0xfff
              this.due = this.tickCycles()
              this.setActive(true)
            }
            break
          default:
            this.unlocked = false
        }
        return 0
      case "PR":
      case "RLR":
      case "WINR": {
        if (!this.unlocked) return _old
        if (!this.windowed && !this.rm0390) return next
        const index = d.offset >>> 2
        const flag = d.name === "WINR" ? 4 : index
        if (!(this.regs[3] & flag) && (this.rm0390 || next !== _old)) {
          this.regs[3] |= flag
          this.updates.push({ index, value: next, flag, due: 5 * this.hclkHz / LSI_HZ })
          if (this.rm0390) {
            this.setActive(true)
            if (this.busTooSlowForUpdates()) this.strandUpdates("APB1 clock below twice the IWDG clock", "2.9.3, 2.9.4")
          }
        }
        return _old
      }
    }
  }

  private setActive(on: boolean) {
    if (on === this.active) return
    this.active = on
    this.onActive(on)
  }

  tick(cycles: number) {
    if (!this.started && !this.rm0390) return
    this.due -= cycles
    while (this.due <= 0) {
      if (this.counter === 0) {
        this.started = false
        this.due = Infinity
        this.setActive(false)
        this.onReset()
        return
      }
      this.counter--
      this.due += this.tickCycles()
    }
    if (this.updatesClocked()) for (const update of this.updates) update.due -= cycles
    for (const update of this.updates.filter((u) => u.due <= 0)) {
      this.updates.splice(this.updates.indexOf(update), 1)
      const { index, value, flag } = update
      this.regs[index] = value
      this.regs[3] &= ~flag
      if (index === 4) {
        this.counter = this.regs[2]
        this.due = this.tickCycles()
      }
    }
    if (!this.started && !this.updates.length) this.setActive(false)
  }

  cyclesUntilEvent(): number {
    if (!this.active) return Infinity
    const updates = this.updatesClocked() ? this.updates.map((u) => u.due) : []
    return Math.max(1, Math.ceil(Math.min(this.due, ...updates)))
  }
}

export class Wwdg extends RegBlock implements Clocked {
  private due = Infinity
  private pclk1Hz = 16e6
  private hclkHz = 16e6
  private active = false
  onActive: (on: boolean) => void = () => {}
  sync: () => void = () => {}
  reschedule: () => void = () => {}
  raiseIrq: (irq: number) => void = () => {}
  onReset: () => void = () => {}

  private readonly rm0390: boolean

  constructor(rm0390 = false) {
    super("WWDG", 0x40002c00, 0x400, [
      { name: "CR", offset: 0x00, reset: 0x7f, rw: 0xff },
      { name: "CFR", offset: 0x04, reset: 0x7f, rw: 0x3ff },
      { name: "SR", offset: 0x08, rw: 0 },
    ])
    this.rm0390 = rm0390
  }

  acceptsSubword(_offset: number, size: 1 | 2) {
    return size === 2
  }

  setClock(pclk1Hz: number, hclkHz: number) {
    this.sync()
    const previous = this.tickCycles()
    this.pclk1Hz = pclk1Hz
    this.hclkHz = hclkHz
    if (this.due !== Infinity) this.due *= this.tickCycles() / previous
  }

  clockEnabled(enabled: boolean) {
    this.sync()
    if (enabled && this.due === Infinity) this.due = this.tickCycles()
    this.setActive(enabled)
  }

  reset() {
    super.reset()
    if (this.due === undefined) return
    this.due = Infinity
    this.setActive(false)
  }

  private running() {
    return (this.regs[0] & 0x80) !== 0
  }
  private tickCycles(cfr = this.regs[1]) {
    return ((4096 << ((cfr >>> 7) & 3)) * this.hclkHz) / this.pclk1Hz
  }

  protected onRead(d: RegDef, current: number) {
    if (d.name !== "CR" && !(this.rm0390 && d.name === "SR")) return current
    this.sync()
    return this.regs[d.offset >>> 2]
  }

  write(offset: number, value: number, size: 1 | 2 | 4): void {
    this.sync()
    super.write(offset, value, size)
    this.reschedule()
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    switch (d.name) {
      case "CR": {
        // WDGA sticks once set. A refresh above the window is a reset.
        const v = (next | (old & 0x80)) >>> 0
        if (v & 0x80) {
          if (!(v & 0x40) || (old & 0x80 && (old & 0x7f) > (this.regs[1] & 0x7f))) {
            this.onReset()
            return old
          }
          if (this.due === Infinity) this.due = this.tickCycles()
          this.setActive(true)
        }
        return v
      }
      case "CFR":
        if (this.rm0390) {
          next |= old & (1 << 9)
          if (next & ~old & (1 << 9) && this.regs[2] & 1 && this.running()) this.raiseIrq(0)
        }
        this.due *= this.tickCycles(next) / this.tickCycles(old)
        return next
      case "SR":
        // EWIF is write-zero-to-clear.
        return (old & written) >>> 0
    }
  }

  private setActive(on: boolean) {
    if (on === this.active) return
    this.active = on
    this.onActive(on)
  }

  tick(cycles: number) {
    this.due -= cycles
    if (!this.running()) {
      if (this.due > 0) return
      const period = this.tickCycles()
      const ticks = 1 + Math.floor(-this.due / period)
      if (this.rm0390 && ticks > ((this.regs[0] - 0x41) & 0x7f)) this.regs[2] |= 1
      this.regs[0] = (this.regs[0] - ticks) & 0x7f
      this.due += ticks * period
      return
    }
    while (this.due <= 0) {
      const t = ((this.regs[0] & 0x7f) - 1) & 0x7f
      this.regs[0] = (this.regs[0] & ~0x7f) | t
      // Reaching 0x40: early wake-up; T6 clearing on the next tick: reset.
      if (t === 0x40 && (this.rm0390 || this.regs[1] & (1 << 9))) {
        this.regs[2] |= 1
        if (this.regs[1] & (1 << 9)) this.raiseIrq(0)
      }
      if (!(t & 0x40)) {
        this.onReset()
        return
      }
      this.due += this.tickCycles()
    }
  }

  cyclesUntilEvent(): number {
    return this.running() ? Math.max(1, Math.ceil(this.due)) : Infinity
  }
}
