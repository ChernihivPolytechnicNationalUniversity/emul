import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const PASSWORD = 0x5afe
const WORD = 2 ** 32
const RESETS: Record<number, number> = { 0x04: 0x8050, 0x0c: 0xb0, 0x10: 0xb4, 0x14: 0xb0, 0x1c: 0xb1, 0x20: 0xb0, 0x24: 0xb1, 0x28: 0x203, 0x34: 0x1011f0, 0x3c: 0x40, 0x40: 0x2011, 0x44: 0x3f, 0x48: 0x3f, 0x50: 0x20, 0x54: 0xc49c, 0x58: 0x2ee0, 0x8c: 0x3f, 0x90: 0x3f, 0x94: 0x3f, 0x98: 0x3f }
const PLAIN = 0xb0
const TIMER_RUN = 2
const TIMER_ALARM = 1 << 6
const ALARM_ON = 1 << 4
const WAKE_ON_ALARM = 1 << 5
const CORE_OFF = 8
const CACHE_OFF = 4
const REFUSED = 1 << 10
export const RESET_CAUSE = { POWER_ON: 1 << 16, BROWN_OUT: 1 << 17, RUN: 1 << 18, DEBUGGER: 1 << 19, RESCUE: 1 << 21, CORE_POWER: 1 << 25, SYSTEM_REQUEST: 1 << 27, WATCHDOG: 1 << 28 } as const

/** The always-on power manager: its timer, scratch and power states (RP2350 datasheet §6). */
export class PowerManager implements Peripheral {
  private readonly soc: Soc
  private readonly regs = new Map<number, number>()
  private wrong = 0
  private base = 0
  private since = 0
  private timer = 0
  private crystal = false
  private alarm = false
  private flags = 0
  private lastWake = 0
  private state = 0
  waiting: number | null = null
  private wanted = false
  cause: number = RESET_CAUSE.POWER_ON
  onState: () => void = () => {}
  onWake: () => void = () => {}
  pin: (n: number) => boolean = () => false
  private readonly wakes = [false, false, false, false]
  private readonly levels = [false, false, false, false]

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.regs.clear()
    this.wrong = this.base = this.timer = this.flags = this.lastWake = this.state = 0
    this.since = this.soc.time
    this.alarm = this.crystal = false
    this.waiting = null
    this.wakes.fill(false)
    this.update()
  }
  /** A reset of the switched core, which this block lives through. */
  restarted(cause: number) {
    this.cause = cause
    this.waiting = null
  }
  private reg(offset: number) {
    return this.regs.get(offset) ?? RESETS[offset] ?? 0
  }
  scratch(n: number) {
    return this.reg(PLAIN + 4 * n)
  }
  get off() {
    return (this.state & CORE_OFF) !== 0
  }
  /** The domains without power: 0 SRAM1, 1 SRAM0, 2 the XIP memory, 3 the switched core. */
  get domains() {
    return this.state
  }
  /** Which memories lose what they hold in the state the chip is in: bit 0 for SRAM banks 4 to 9, bit 1 for 0 to 3. */
  get lost() {
    return this.state & 3
  }
  private get rate() {
    if (!(this.timer & TIMER_RUN)) return 0
    const { crystal } = this
    const khz = crystal ? this.reg(0x58) + this.reg(0x5c) / 65536 : this.reg(0x50) + this.reg(0x54) / 65536
    return khz ? (crystal ? 12e6 : 32768) / khz : 0
  }
  private get now() {
    return this.base + Math.floor((this.soc.time - this.since) * this.rate + 1e-6)
  }
  private settle() {
    this.base = this.now
    this.since = this.soc.time
  }
  private wide(offset: number) {
    return [0, 4, 8, 12].reduce((v, o) => v * 65536 + (this.reg(offset + o) & 0xffff), 0)
  }
  get expiry() {
    if (!(this.timer & ALARM_ON) || this.alarm || !this.rate) return NEVER
    return this.since + Math.max(0, this.wide(0x78) - this.base) / this.rate
  }
  expire() {
    this.alarm = true
    if (this.timer & WAKE_ON_ALARM) this.wake(1 << 6)
    this.onWake()
    this.update()
  }
  private wake(source: number) {
    if (this.off) {
      this.lastWake = source
      this.state = 0
      this.waiting = null
      this.cause = RESET_CAUSE.CORE_POWER
      this.onState()
    } else if (this.waiting !== null) {
      this.waiting = null
      this.flags |= 1 << 9
    }
  }
  /** The debugger asks for power (CDBGPWRUPREQ), or no longer does. */
  debugPower(on: boolean) {
    this.wanted = on
    if (on && this.off && !this.ignoring) this.wake(1 << 5)
  }
  private get ignoring() {
    return (this.reg(0xa4) & 1) !== 0
  }
  /** The number the debug port answers to on a line it shares. */
  get instance() {
    return this.reg(0xac) & 15
  }
  /** The cores have gone to sleep, which a state they asked for waits for. */
  settleState() {
    if (this.waiting === null || (this.wanted && !this.ignoring)) return
    this.state = this.waiting
    this.waiting = null
    if (this.off) this.onState()
  }
  /** The pins a wake-up may come from. */
  pins() {
    for (let k = 0; k < 4; k++) {
      const c = this.reg(0x8c + 4 * k)
      const level = this.pin(c & 63)
      const was = this.levels[k]
      this.levels[k] = level
      if (!(c & (1 << 6))) continue
      const high = (c & (1 << 7)) !== 0
      const hit = c & (1 << 8) ? level === high && was !== level : level === high
      if (!hit) continue
      this.wakes[k] = true
      this.wake(1 << (k + 1))
    }
  }
  private update() {
    const raw = this.raw
    this.soc.interrupt(IRQ.POWMAN_POWER, ((raw & this.reg(0xe4)) | this.reg(0xe8)) !== 0)
    this.soc.interrupt(IRQ.POWMAN_TIMER, ((raw & this.reg(0xe4)) & 2) !== 0)
    this.soc.reschedule()
  }
  private get raw() {
    return (this.alarm ? 2 : 0) | (this.flags & (1 << 8) ? 4 : 0) | (this.flags & (1 << 9) ? 8 : 0)
  }
  read(offset: number) {
    switch (offset) {
      case 0x00: return this.wrong
      case 0x08: return 1 << 4
      case 0x2c: return this.cause | (this.reg(0x2c) & 0x11)
      case 0x38: return this.state | (this.reg(0x38) & 0xf0) | this.flags | (this.waiting === null ? 0 : 1 << 12)
      case 0x70: return Math.floor(this.now / WORD)
      case 0x74: return this.now % WORD
      case 0x88: return this.timer | (this.alarm ? TIMER_ALARM : 0) | (this.timer & TIMER_RUN ? (this.crystal ? 1 << 16 : 1 << 17) : 0)
      case 0x8c: case 0x90: case 0x94: case 0x98: {
        const k = (offset - 0x8c) >> 2
        return this.reg(offset) | (this.wakes[k] ? 1 << 9 : 0) | (this.levels[k] ? 1 << 10 : 0)
      }
      case 0xa0: return this.lastWake
      case 0xe0: return this.raw
      case 0xec: return (this.raw & this.reg(0xe4)) | this.reg(0xe8)
    }
    return this.reg(offset)
  }
  /** `raw` is the word on the bus, which carries the password whichever alias it went to. */
  write(offset: number, value: number, raw = value) {
    if (offset === 0) {
      if (raw & 1) this.wrong = 0
      return
    }
    if (offset >= PLAIN && offset < 0xe0) return void this.regs.set(offset, value)
    if (offset < 0xe0 && raw >>> 16 !== PASSWORD) {
      this.wrong = 1
      return
    }
    const v = offset < 0xe0 ? value & 0xffff : value
    switch (offset) {
      case 0x38: {
        this.flags &= ~(v & 0x300)
        const wanted = (v >> 4) & 15
        this.regs.set(offset, wanted << 4)
        this.flags &= ~REFUSED
        if (wanted === this.state) break
        if ((wanted & CACHE_OFF && !(wanted & CORE_OFF)) || (wanted & CORE_OFF && this.state & ~wanted & 7)) this.flags |= REFUSED
        else if (wanted & CORE_OFF) this.waiting = wanted
        else this.state = wanted
        this.onState()
        break
      }
      case 0x88:
        this.settle()
        if (v & TIMER_RUN && !(this.timer & TIMER_RUN)) this.base = this.wide(0x60)
        this.timer = v & 0x2433
        if (raw & 0x100) this.crystal = false
        if (raw & 0x200) this.crystal = true
        if (v & 4) {
          this.base = 0
          this.since = this.soc.time
        }
        if (v & TIMER_ALARM) this.alarm = false
        break
      case 0x50: case 0x54: case 0x58: case 0x5c:
        this.settle()
        this.regs.set(offset, v)
        break
      case 0x60: case 0x64: case 0x68: case 0x6c:
        this.regs.set(offset, v)
        if (!(this.timer & TIMER_RUN)) {
          this.base = this.wide(0x60)
          this.since = this.soc.time
        }
        break
      case 0x8c: case 0x90: case 0x94: case 0x98:
        if (v & (1 << 9)) this.wakes[(offset - 0x8c) >> 2] = false
        this.regs.set(offset, v & 0x1ff)
        this.levels[(offset - 0x8c) >> 2] = this.pin(v & 63)
        this.pins()
        break
      case 0xe4: case 0xe8: this.regs.set(offset, value & 15); break
      default: this.regs.set(offset, v)
    }
    this.update()
  }
}
