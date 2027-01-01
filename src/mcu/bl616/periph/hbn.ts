import { IRQ, NEVER, type Peripheral, SLOW_HZ, type Soc } from "../soc"
import { ADC_PINS } from "./adc"
import { PadWatch } from "./pad-watch"

const WORD = 2 ** 32
const SPAN = 2 ** 40
const AON_FIRST = 16
const AON_PINS = 4
const RTC = 1 << 16, BOD = 1 << 18, ACOMP0 = 1 << 20, ACOMP1 = 1 << 22
const COMPARE = { ALL: 1, LOW24: 2, FROM13: 4 } as const
const RTC_ON = 1
const PROMPT = 1 << 4
const HIBERNATE = 1 << 7
const CORE_OFF = 1 << 9
const RTC_OFF = 1 << 11
const LATCH = 1 << 31
const DELAY = 32
const CTL = 0x00, TIME_L = 0x04, TIME_H = 0x08, RTC_L = 0x0c, RTC_H = 0x10, IRQ_MODE = 0x14, IRQ_STAT = 0x18, IRQ_CLR = 0x1c, PIR = 0x20, BOR = 0x2c, GLB = 0x30, PAD0 = 0x38, PAD1 = 0x3c
const COMPARATORS = 0x900, COMPARATOR_CONFIG = 0x908
const RESET_VALUES: Record<number, number> = {
  [CTL]: 0x01550000, [IRQ_MODE]: 0x03010005, 0x24: 0x3ff, 0x28: 0xa3d, [BOR]: 0x0a, [GLB]: 0xaa0a0020 | 0, 0x40: 0x718bb591, 0x104: -1, 0x10c: -1, 0x200: 0x4b28801b, 0x204: 0x250228,
  [COMPARATOR_CONFIG]: 3,
}
const EVENTS = 0xf80
const CLEAR_EVENTS = 1 << 13
/** The reset event bits of HBN_GLB (Bouffalo SDK, HBN_Get_Reset_Event). */
export const RESET_EVENT = { WATCHDOG: 1 << 7, POWER: 1 << 8, SOFTWARE: 1 << 9, PIN: 1 << 10, BROWN_OUT: 1 << 11 } as const
const POWER_DETECTOR = 1 << 4
const BROWN = 1 << 5
const HYSTERESIS = 0.05
const UVLO = 2
/** How long a comparator's input must hold (BL616 reference manual 0.98 §24.3.7). */
const COMPARED = 50e-6
const KEEP_PADS = 0xf0000000 | 0

export interface HbnHost {
  /** The level on a pad, whatever GLB does with its input. */
  pad(pin: number): boolean
  inputOn(pin: number): boolean
  volts(pin: number): number
  hibernate(): void
  brownOut(): void
  padsChanged(): void
  unsupported(what: string): void
}
type Comparator = { out: boolean; due: number }

/** The always-on part: the RTC, two wake-up pins, the comparators, the brown-out detector (BL616 reference manual 0.98 §24; Bouffalo SDK, bl616_hbn.c). */
export class Hbn implements Peripheral {
  private readonly soc: Soc
  private readonly host: HbnHost
  private readonly regs = new Map<number, number>()
  readonly pins: PadWatch
  private readonly comparators: [Comparator, Comparator] = [{ out: false, due: NEVER }, { out: false, due: NEVER }]
  private status = 0
  private base = 0
  private since = 0
  private latched = 0
  private rtcDue = NEVER
  private brown = false
  /** GLB, and the pads' inputs with it, has no power. */
  asleep = false
  /** How deep the hibernation is; from 1 on the comparators and the detector have no power, at 2 the RTC. */
  depth = 0
  supply = 3.3

  constructor(soc: Soc, host: HbnHost) {
    this.soc = soc
    this.host = host
    this.pins = new PadWatch(AON_PINS, () => soc.time, (n) => this.sees(n), () => this.get(IRQ_MODE) & 15, (n) => ((this.get(IRQ_MODE) >> (4 + n)) & 1) !== 0)
  }
  /** Only a loss of power or CHIP_EN brings these registers back (reference manual, table 2.1). */
  reset() {
    this.regs.clear()
    this.status = this.base = this.latched = 0
    this.since = this.soc.time
    this.rtcDue = NEVER
    this.brown = this.asleep = false
    this.depth = 0
    this.pins.reset()
    this.comparators.forEach((c) => Object.assign(c, { out: false, due: NEVER }))
    this.pins.settle()
    this.update()
  }
  get(o: number) {
    return this.regs.get(o) ?? RESET_VALUES[o] ?? 0
  }
  private sees(n: number) {
    const pin = AON_FIRST + n
    const own = this.controls(pin)
    return (own ? ((this.get(PAD0) >> n) & 1) !== 0 : !this.asleep && this.host.inputOn(pin)) && this.host.pad(pin)
  }
  /** Whether a pad answers to this block and not to GLB. */
  controls(pin: number) {
    const n = pin - AON_FIRST
    return n >= 0 && n < AON_PINS && ((this.get(PAD0) >> (20 + n)) & 1) !== 0
  }
  driveOf(pin: number) {
    const n = pin - AON_FIRST
    const v = this.get(PAD1)
    if ((v >> n) & 1) this.host.unsupported("an always-on pin as an output")
    return (v >> (20 + n)) & 1 ? ("pullup" as const) : (v >> (10 + n)) & 1 ? ("pulldown" as const) : null
  }
  get keepsPads() {
    return (this.get(PAD0) & KEEP_PADS) !== 0
  }
  get adcSlow() {
    return (this.get(PIR) & 0x100) !== 0
  }
  record(event: number) {
    this.regs.set(GLB, this.get(GLB) | event)
  }

  private get counts() {
    const source = (this.get(GLB) >> 3) & 3
    return (this.get(CTL) & RTC_ON) !== 0 && source !== 1
  }
  get counter() {
    return this.counts ? (this.base + Math.floor((this.soc.time - this.since) * SLOW_HZ + 1e-6)) % SPAN : this.base
  }
  private hold() {
    const now = this.counter
    if (this.counts) this.since += Math.floor((this.soc.time - this.since) * SLOW_HZ + 1e-6) / SLOW_HZ
    else this.since = this.soc.time
    this.base = now
  }
  /** The time of the next count that equals what the comparison wants. */
  private plan() {
    this.rtcDue = NEVER
    const how = (this.get(CTL) >> 1) & 7
    if (!how || this.depth > 1 || !this.counts || this.status & RTC) return
    const { counter } = this
    const wanted = (this.get(TIME_H) & 255) * WORD + (this.get(TIME_L) >>> 0)
    const until = (unit: number, span: number) => {
      const target = Math.floor(wanted / unit) % span
      const at = Math.floor(counter / unit) % span
      const steps = (target - at + span) % span
      return steps ? steps * unit - (counter % unit) : 0
    }
    let counts = NEVER
    if (how & COMPARE.ALL) counts = until(1, SPAN)
    if (how & COMPARE.LOW24) counts = Math.min(counts, until(1, 2 ** 24))
    if (how & COMPARE.FROM13) counts = Math.min(counts, until(2 ** 13, 2 ** 27))
    const late = this.get(CTL) & PROMPT ? 0 : DELAY
    this.rtcDue = this.since + (counter - this.base + counts + late) / SLOW_HZ
  }

  /** The supply, which the brown-out detector watches. */
  setSupply(volts: number) {
    if (volts === this.supply) return
    this.supply = volts
    this.detect()
    if (this.comparing) this.compare()
  }
  private detect() {
    if (this.depth) return
    const v = this.get(BOR)
    const at = 2.05 + 0.05 * ((v >> 1) & 7) + (this.brown ? HYSTERESIS : 0)
    const low = (v & POWER_DETECTOR) !== 0 && this.supply >= UVLO && this.supply < at - 1e-9
    const rises = low && !this.brown
    this.brown = low
    if (!rises) return
    if (v & 1) {
      this.regs.delete(BOR)
      this.brown = false
      return this.host.brownOut()
    }
    if (this.get(IRQ_MODE) & (1 << 18)) this.status |= BOD
    this.update()
  }
  private inputOf(select: number, scale: number) {
    if (select < 8) return this.host.volts(ADC_PINS[select])
    if (select === 10) return this.asleep ? 0 : 1.25
    if (select < 10) this.host.unsupported("the DAC as an input of a comparator")
    return select > 10 && select < 15 ? this.supply * scale : 0
  }
  /** The result of comparator `n` for the voltages there are now. */
  private judge(n: number) {
    const v = this.get(COMPARATORS + 4 * n)
    if (!(v & 1) || !((this.get(COMPARATOR_CONFIG) >> (1 - n)) & 1)) return false
    const scale = (((v >> 16) & 3) + 1) / 4
    const difference = this.inputOf((v >> 22) & 15, scale) - this.inputOf((v >> 18) & 15, scale)
    const { out } = this.comparators[n]
    return out ? difference > -((v >> 4) & 7) * 10e-3 : difference > ((v >> 7) & 7) * 10e-3
  }
  get comparing() {
    return [0, 1].filter((n) => this.get(COMPARATORS + 4 * n) & 1).length
  }
  /** Looks at the voltages again; the results follow once they have held. */
  compare() {
    if (this.depth) return
    this.comparators.forEach((c, n) => {
      const next = this.judge(n)
      if (next === c.out) c.due = NEVER
      else if (c.due === NEVER) c.due = this.soc.time + COMPARED
    })
    this.soc.reschedule()
  }
  private settleComparators(now: number) {
    this.comparators.forEach((c, n) => {
      if (c.due > now) return
      c.due = NEVER
      c.out = this.judge(n)
      if ((this.get(IRQ_MODE) >> (n ? 22 : 20)) & (c.out ? 1 : 2)) this.status |= n ? ACOMP1 : ACOMP0
    })
  }

  padsMoved() {
    const { expiry } = this.pins
    this.pins.look()
    if (this.pins.expiry !== expiry) this.soc.reschedule()
  }
  get expiry() {
    const [a, b] = this.comparators
    return Math.min(this.rtcDue, this.pins.expiry, a.due, b.due)
  }
  expire() {
    const now = this.soc.time
    if (this.rtcDue <= now) {
      this.status |= RTC
      this.rtcDue = NEVER
    }
    if (this.pins.expiry <= now) this.pins.expire()
    this.settleComparators(now)
    this.update()
  }
  /** What asks for the core, or for the end of its sleep, as HBN_IRQ_STAT shows it. */
  get asks() {
    return this.status | this.pins.status
  }
  private update() {
    this.soc.interrupt(IRQ.HBN0, (this.asks & (RTC | 15)) !== 0)
    this.soc.interrupt(IRQ.HBN1, (this.asks & (BOD | ACOMP0 | ACOMP1)) !== 0)
    this.soc.interrupt(IRQ.BOD, (this.status & BOD) !== 0)
    this.soc.reschedule()
  }
  /** The end of hibernation: what lost its power starts anew, the rest stays. */
  woken() {
    const level = this.depth
    this.asleep = false
    this.depth = 0
    this.regs.set(CTL, this.get(CTL) & ~(HIBERNATE | CORE_OFF | RTC_OFF | (level > 1 ? 15 : 0)))
    if (level > 1) {
      this.base = 0
      this.since = this.soc.time
    }
    this.plan()
    this.compare()
  }
  read(o: number) {
    switch (o) {
      case RTC_L: return this.latched | 0
      case RTC_H: return Math.floor(this.latched / WORD) | (this.get(RTC_H) & LATCH)
      case IRQ_STAT: return this.asks
      case BOR: return this.get(o) | (this.brown ? BROWN : 0)
      case COMPARATOR_CONFIG: return this.get(o) | (this.comparators[1].out ? 1 << 17 : 0) | (this.comparators[0].out ? 1 << 19 : 0)
    }
    return this.get(o)
  }
  write(o: number, v: number) {
    if (o === IRQ_STAT || o === RTC_L) return
    if (o === CTL || o === GLB) this.hold()
    const before = this.get(o)
    if (o === GLB) v = (v & ~(EVENTS | CLEAR_EVENTS)) | (v & CLEAR_EVENTS ? 0 : before & EVENTS)
    this.regs.set(o, v)
    switch (o) {
      case CTL:
        if (!(v & RTC_ON)) this.base = 0
        this.plan()
        if (v & HIBERNATE && !(before & HIBERNATE)) {
          this.asleep = true
          this.depth = v & RTC_OFF ? 2 : v & CORE_OFF ? 1 : 0
          if (this.depth) this.comparators.forEach((c) => (c.due = NEVER))
          this.plan()
          this.host.hibernate()
        }
        break
      case TIME_L: case TIME_H: this.plan(); break
      case RTC_H: if (v & LATCH && !(before & LATCH)) this.latched = this.counter; break
      case IRQ_CLR:
        this.status &= ~v
        this.pins.clear(v & 15)
        this.plan()
        break
      case IRQ_MODE: this.pins.look(); break
      case PIR: if (v & 0x80) this.host.unsupported("the passive infrared detector"); break
      case BOR:
        this.regs.set(o, v & 0x1f)
        this.detect()
        break
      case GLB:
        if (((v >> 3) & 3) === 1) this.host.unsupported("the 32.768 kHz crystal, which the module does not have")
        this.plan()
        break
      case PAD0: case PAD1:
        this.host.padsChanged()
        this.pins.settle()
        break
      case COMPARATORS: case COMPARATORS + 4: case COMPARATOR_CONFIG: this.compare(); break
    }
    this.update()
  }
}
