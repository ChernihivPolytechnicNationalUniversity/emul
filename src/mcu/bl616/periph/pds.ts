import { IRQ, NEVER, type Peripheral, SLOW_HZ, type Soc } from "../soc"
import { PadWatch } from "./pad-watch"

const CTL = 0x00, TIME = 0x04, INT = 0x0c, CTL3 = 0x14, CTL4 = 0x18, STAT = 0x1c, CTL5 = 0x24, RAM2 = 0x28, PAD_SET = 0x30, PAD_MASK = 0x34, PAD_INT = 0x40, PAD_STAT = 0x44, RAM3 = 0x48, START_ADDRESS = 0x148
const RESET_VALUES: Record<number, number> = {
  [CTL]: 0x14006b00, [TIME]: 0xca8, [INT]: 0xffc00, [CTL3]: 0x69000000, [CTL4]: 0x0ff0f00f, 0x20: 0x180800, [CTL5]: 0x70000, [PAD_MASK]: 0x7fffffff, 0x114: 0x130, [START_ADDRESS]: 0x90000000 | 0,
  0x300: 0x1808001a, 0x304: 0x0f000000, 0x308: 0x18000000,
}
const START = 1
const FOREVER = 2
const PADS_BY_PDS = 1 << 6
const KEEP_GLB = 1 << 10
const POWER_OFF = 1 << 13
const RADIO_OFF = 1 << 12
const CORE_OFF = 1
const USB_OFF = 1 << 20
const MISC_OFF = 1 << 24
const CORE_IGNORED = 1
const KEEP_PADS = 7 << 16
const KEEP_MODE = 1 << 31
const WOKEN = 1
const MASKED = 1 << 4
const CLEAR = 1 << 8
const SOURCES = 10
/** The places of the wake-up sources in the enable and event fields of PDS_INT (Bouffalo SDK, bl616_pds.h). */
export const WAKE = { TIMER: 1 << 0, ALWAYS_ON: 1 << 1, GPIO: 1 << 2, PADS: 1 << 3, INFRARED: 1 << 4, WIFI: 1 << 5, BLUETOOTH: 1 << 6, USB: 1 << 7, USB_CONNECT: 1 << 8 } as const
/** Cycles of the slow clock from the event to a powered core (Bouffalo SDK, PDS_WARMUP_LATENCY_CNT). */
const WARM_UP = 38
const PADS = 31
const PAD_CLEAR = [1 << 2, 1 << 10, 1 << 18, 1 << 26]
const USB_CONTROL = 0x500, USB_PHY = 0x504, PLL = 0x114

export type PdsLevel = 1 | 2 | 3 | 7 | 15
export interface PdsHost {
  readonly waiting: boolean
  pad(pin: number): boolean
  inputOn(pin: number): boolean
  /** The sources outside this block that are asking now. */
  sources(): number
  asleep(off: { radio: boolean; core: boolean; usb: boolean; misc: boolean }): void
  woken(off: { core: boolean; misc: boolean }): void
  padsChanged(): void
  unsupported(what: string): void
}
/** Bits 0 to 15 are GPIO0 to 15, bits 16 to 30 are GPIO20 to 34. */
const pinOf = (n: number) => (n < 16 ? n : n + 4)
const groupOf = (n: number) => n >> 3
const halfOf = (n: number) => n >> 4

/** Power-down sleep (BL616 reference manual 0.98 §24; Bouffalo SDK, bl616_pds.c and bl616_pm.c). */
export class Pds implements Peripheral {
  private readonly soc: Soc
  private readonly host: PdsHost
  private readonly regs = new Map<number, number>()
  readonly pads: PadWatch
  private armed = false
  private wakesAt = NEVER
  private timerAt = NEVER
  private events = 0
  private woke = false
  sleeping = false

  constructor(soc: Soc, host: PdsHost) {
    this.soc = soc
    this.host = host
    const mode = (n: number) => (this.get(PAD_INT) >> (8 * groupOf(n) + 4)) & 15
    this.pads = new PadWatch(PADS, () => soc.time, (n) => this.sees(n), mode, (n) => ((this.get(PAD_MASK) >>> n) & 1) !== 0)
  }
  reset() {
    this.regs.clear()
    this.armed = this.sleeping = this.woke = false
    this.wakesAt = this.timerAt = NEVER
    this.events = 0
    this.pads.reset()
    this.pads.settle()
    this.update()
  }
  get(o: number) {
    return this.regs.get(o) ?? RESET_VALUES[o] ?? 0
  }
  private off(domain: number) {
    return (this.get(CTL) & POWER_OFF) !== 0 && (this.get(CTL4) & domain) !== 0
  }
  /** The mode the settings stand for, numbered as the domains without power: radio 1, core 2, USB 4, the rest 8. */
  get level() {
    return (this.off(RADIO_OFF) ? 1 : 0) | (this.off(CORE_OFF) ? 2 : 0) | (this.off(USB_OFF) ? 4 : 0) | (this.off(MISC_OFF) ? 8 : 0)
  }
  /** Whether this block, and not GLB, sets the pads: GLB has no power or the program wants it so. */
  get ownsPads() {
    return this.sleeping && this.off(MISC_OFF)
  }
  get keepsPads() {
    return (this.get(CTL) & KEEP_MODE) !== 0 && (this.get(CTL5) & KEEP_PADS) !== 0
  }
  get keepsRegisters() {
    return (this.get(CTL) & KEEP_GLB) !== 0
  }
  get startAddress() {
    return this.get(START_ADDRESS) >>> 0
  }
  /** Which 16 KB blocks of OCRAM, then of WRAM, hold their contents without power. */
  retained(block: number) {
    return block < 20 ? ((this.get(RAM3) >> block) & 1) !== 0 : ((this.get(RAM2) >> (10 + block - 20)) & 1) !== 0
  }
  driveOf(pin: number) {
    if (!(this.get(CTL) & PADS_BY_PDS)) return null
    const half = pin < 16 ? 0 : 1
    const v = this.get(PAD_SET)
    return (v >> (6 + half)) & 1 ? ("pullup" as const) : (v >> (3 + half)) & 1 ? ("pulldown" as const) : null
  }
  private sees(n: number) {
    const pin = pinOf(n)
    const own = this.ownsPads || (this.sleeping && (this.get(CTL) & PADS_BY_PDS) !== 0)
    return (own ? ((this.get(PAD_SET) >> halfOf(n)) & 1) !== 0 : this.host.inputOn(pin)) && this.host.pad(pin)
  }
  padsMoved() {
    if (this.get(PAD_MASK) === 0x7fffffff && !this.sleeping) return
    const { expiry } = this.pads
    this.pads.look()
    if (this.pads.expiry !== expiry) this.soc.reschedule()
  }

  private get asking() {
    const v = this.get(INT) >> SOURCES
    return v & (this.host.sources() | (this.pads.status ? WAKE.PADS : 0))
  }
  /** Goes to sleep once the program has asked for it and the core waits. */
  poll() {
    if (!this.armed || this.sleeping || !(this.host.waiting || this.get(CTL5) & CORE_IGNORED)) return
    this.armed = false
    this.sleeping = true
    const { soc } = this
    this.timerAt = this.get(CTL) & FOREVER ? NEVER : soc.time + (this.get(TIME) >>> 0) / SLOW_HZ
    this.host.asleep({ radio: this.off(RADIO_OFF), core: this.off(CORE_OFF), usb: this.off(USB_OFF), misc: this.off(MISC_OFF) })
    this.pads.settle()
    this.notice(this.asking)
    soc.reschedule()
  }
  private notice(events: number) {
    if (!events || !this.sleeping) return
    this.events |= events
    if (this.wakesAt === NEVER) this.wakesAt = this.soc.time + WARM_UP / SLOW_HZ
    this.soc.reschedule()
  }
  /** Something outside may have become a reason to wake. */
  look() {
    if (this.sleeping) this.notice(this.asking)
  }
  get expiry() {
    return Math.min(this.wakesAt, this.timerAt, this.pads.expiry)
  }
  expire() {
    const now = this.soc.time
    if (this.pads.expiry <= now && this.pads.expire()) this.look()
    if (this.timerAt <= now) {
      this.timerAt = NEVER
      if ((this.get(INT) >> SOURCES) & WAKE.TIMER) this.notice(WAKE.TIMER)
    }
    if (this.wakesAt <= now) this.wake()
    this.soc.reschedule()
  }
  private wake() {
    this.wakesAt = this.timerAt = NEVER
    this.sleeping = false
    this.woke = true
    this.regs.set(CTL, this.get(CTL) & ~START)
    this.update()
    this.host.woken({ core: this.off(CORE_OFF), misc: this.off(MISC_OFF) })
    this.pads.settle()
  }
  /** The chip starts anew for another reason. */
  abandon() {
    this.armed = this.sleeping = false
    this.wakesAt = this.timerAt = NEVER
  }
  private update() {
    this.soc.interrupt(IRQ.PDS, this.woke && !(this.get(INT) & MASKED))
    this.soc.reschedule()
  }
  read(o: number) {
    if (o === INT) return (this.get(o) & 0xffcf0) | (this.woke ? WOKEN : 0) | (this.events << 21)
    if (o === PAD_STAT) return this.pads.status
    if (o === STAT) return this.sleeping ? 1 : 0
    return this.get(o)
  }
  write(o: number, v: number) {
    if (o === PAD_STAT || o === STAT) return
    const before = this.get(o)
    this.regs.set(o, v)
    switch (o) {
      case CTL:
        this.armed = (v & START) !== 0
        if (v & (1 << 30)) this.host.unsupported("sleep between the beacons of a network")
        if ((before ^ v) & KEEP_MODE) this.host.padsChanged()
        this.poll()
        break
      case INT:
        if (v & CLEAR) {
          this.woke = false
          this.events = 0
        }
        break
      case CTL5: if ((before ^ v) & KEEP_PADS) this.host.padsChanged(); break
      case PAD_INT:
        PAD_CLEAR.forEach((bit, n) => {
          if (v & bit) this.pads.clear((n === 3 ? 0x7f : 0xff) << (8 * n))
        })
        this.pads.look()
        break
      case PAD_MASK: case PAD_SET: this.pads.look(); break
    }
    this.update()
  }
  /** Whether a register belongs to another block that sits at this address. */
  owns(o: number) {
    return o !== USB_CONTROL && o !== USB_PHY && o !== PLL
  }
}
