import type { PadDrive } from "../../periph/gpio"
import { BONDED, IRQ, NEVER, PINS, SLOW_HZ, type Soc } from "../soc"

export const FUNC = { SDH: 0, SPI: 1, I2S: 3, I2C0: 5, I2C1: 6, UART: 7, ANALOG: 10, GPIO: 11, SDIO: 12, PWM: 16, JTAG: 26, CLOCK_OUT: 31 } as const
const IE = 1
const PU = 1 << 4
const PD = 1 << 5
const OE = 1 << 6
const CLEAR = 1 << 20
const STATUS = 1 << 21
const MASKED = 1 << 22
const OUT = 1 << 24
const SET = 1 << 25
const CLR = 1 << 26
const IN = 1 << 28
const KEPT = 0xc0c01f7f | 0 | (15 << 16)
const RESET = 0x00400b02
const CONFIG = 0x8c4
const CONFIG_END = CONFIG + 4 * PINS
const SLOW_EDGES = 2.5

export type PinOutput = { level: boolean; enabled: boolean }
const bonded = new Set<number>(BONDED)

/** The pads and the software GPIO of GLB (BL616 reference manual 0.98 §4). */
export class Gpio {
  private readonly soc: Soc
  private readonly cfg = new Int32Array(PINS)
  private readonly status = new Uint8Array(PINS)
  private readonly out = new Uint8Array(PINS)
  private readonly external = new Array<boolean>(PINS).fill(false)
  private readonly sampledUnder = new Array<PadDrive | undefined>(PINS).fill(undefined)
  private readonly level = new Array<boolean>(PINS).fill(false)
  private readonly noticed = new Array<boolean>(PINS).fill(false)
  private readonly dueAt = new Float64Array(PINS).fill(NEVER)
  readonly drive = new Array<PadDrive>(PINS).fill(null)
  readonly wired = new Uint8Array(PINS)
  version = 0
  alternate: (pin: number, func: number) => PinOutput | null = () => null
  onDrive: (pin: number, drive: PadDrive) => void = () => {}
  onLevel: (pin: number) => void = () => {}
  onFunction: (pin: number) => void = () => {}
  onFifo: () => void = () => {}
  /** A pad has another level, whether or not its input is on. */
  onPad: (pin: number) => void = () => {}
  /** The drive of the pads that something above GLB holds; undefined for the others. */
  own: ((pin: number) => PadDrive | undefined) | null = null
  private readonly pads = new Array<boolean>(PINS).fill(false)

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.cfg.fill(RESET)
    for (const p of [10, 11, 12]) this.cfg[p] |= IE
    this.status.fill(0)
    this.out.fill(0)
    this.dueAt.fill(NEVER)
    this.onFunction(0)
    this.refresh()
    this.interrupts()
  }
  func(p: number) {
    return (this.cfg[p] >> 8) & 31
  }
  toggles(p: number) {
    const f = this.func(p)
    return f === FUNC.PWM || f === FUNC.SPI || f === FUNC.UART || f === FUNC.CLOCK_OUT
  }
  private decide(p: number): PadDrive {
    const own = this.own?.(p)
    if (own !== undefined) return own
    const c = this.cfg[p]
    const f = (c >> 8) & 31
    const from = f === FUNC.GPIO ? { level: this.out[p] !== 0, enabled: (c & OE) !== 0 } : f === FUNC.ANALOG ? null : this.alternate(p, f)
    if (from?.enabled) return from.level ? "high" : "low"
    return c & PU ? "pullup" : c & PD ? "pulldown" : null
  }
  refresh(match?: (pin: number, func: number) => boolean) {
    for (let p = 0; p < PINS; p++) {
      if (match && !match(p, this.func(p))) continue
      const d = this.decide(p)
      if (d !== this.drive[p]) {
        this.drive[p] = d
        this.version++
        this.onDrive(p, d)
      }
      this.updateLevel(p)
    }
  }
  setExternal(p: number, level: boolean, under: PadDrive | undefined = this.drive[p]) {
    this.external[p] = level
    this.sampledUnder[p] = under
    this.updateLevel(p)
  }
  private pinLevel(p: number) {
    const d = this.drive[p]
    const under = this.sampledUnder[p]
    const driven = d === "high" || d === "low"
    return !this.wired[p] || under === undefined || (driven && under !== d) ? d === "high" || d === "pullup" : this.external[p]
  }
  private updateLevel(p: number) {
    const pad = this.pinLevel(p)
    if (pad !== this.pads[p]) {
      this.pads[p] = pad
      this.onPad(p)
    }
    const level = (this.cfg[p] & IE) !== 0 && pad
    if (level === this.level[p]) return
    this.level[p] = level
    this.onLevel(p)
    this.watch(p)
  }
  input(p: number) {
    return this.level[p]
  }
  padLevel(p: number) {
    return this.pads[p]
  }
  inputOn(p: number) {
    return (this.cfg[p] & IE) !== 0
  }
  private mode(p: number) {
    return (this.cfg[p] >> 16) & 15
  }
  /** Follows an input for its interrupt: at once for the asynchronous edges, by the 32 kHz clock for the rest. */
  private watch(p: number) {
    const mode = this.mode(p)
    const level = this.level[p]
    if (mode === 8 || mode === 9) {
      if (level === (mode === 9)) this.raise(p)
      return
    }
    this.dueAt[p] = this.soc.time + SLOW_EDGES / SLOW_HZ
    this.soc.reschedule()
  }
  get expiry() {
    let at = NEVER
    for (const p of BONDED) if (this.dueAt[p] < at) at = this.dueAt[p]
    return at
  }
  expire() {
    for (const p of BONDED) {
      if (this.dueAt[p] > this.soc.time) continue
      this.dueAt[p] = NEVER
      const level = this.level[p]
      const moved = level !== this.noticed[p]
      this.noticed[p] = level
      const mode = this.mode(p)
      if (mode & 8 ? mode < 12 && mode > 9 && level === ((mode & 1) !== 0) : mode > 3 ? moved : mode > 1 ? level === (mode === 3) : moved && level === (mode === 1)) this.raise(p)
    }
    this.soc.reschedule()
  }
  private raise(p: number) {
    this.status[p] = 1
    this.interrupts()
  }
  private interrupts() {
    this.soc.interrupt(IRQ.GPIO, this.asks)
  }
  get asks() {
    return BONDED.some((p) => this.status[p] !== 0 && !(this.cfg[p] & MASKED))
  }
  get listened() {
    return BONDED.filter((p) => !(this.cfg[p] & MASKED))
  }
  private configure(p: number, v: number) {
    const before = this.cfg[p]
    this.cfg[p] = v & KEPT
    if (v & CLEAR) {
      this.status[p] = 0
      const mode = this.mode(p)
      if (mode === 2 || mode === 3 || mode === 10 || mode === 11) this.watch(p)
    }
    const kind = (v >>> 30) & 3
    if (kind === 0) this.out[p] = v & OUT ? 1 : 0
    else if (kind === 1 && v & (SET | CLR)) this.out[p] = v & SET ? 1 : 0
    if (kind > 1) this.onFifo()
    if ((before ^ v) & 0x1f00) this.onFunction(p)
    this.refresh((q) => q === p)
    if ((before ^ v) & (15 << 16)) {
      this.noticed[p] = this.level[p]
      if (((v >> 16) & 15) > 1) this.watch(p)
    }
    this.interrupts()
  }
  private setMany(first: number, v: number, to: (p: number, on: boolean) => void) {
    for (let k = 0; k < 32 && first + k < PINS; k++) to(first + k, ((v >>> k) & 1) !== 0)
    this.refresh((_, f) => f === FUNC.GPIO)
  }
  owns(offset: number) {
    return (offset >= CONFIG && offset < CONFIG_END) || (offset >= 0xac4 && offset < 0xafc)
  }
  read(offset: number) {
    if (offset < CONFIG_END) {
      const p = (offset - CONFIG) >> 2
      if (!bonded.has(p)) return this.cfg[p]
      return this.cfg[p] | (this.status[p] ? STATUS : 0) | (this.out[p] ? OUT : 0) | (this.level[p] ? IN : 0)
    }
    const word = (at: (p: number) => boolean, first: number) => {
      let v = 0
      for (let k = 0; k < 32 && first + k < PINS; k++) if (at(first + k)) v |= 1 << k
      return v
    }
    if (offset === 0xac4 || offset === 0xac8) return word((p) => this.level[p], offset === 0xac4 ? 0 : 32)
    return offset === 0xae4 || offset === 0xae8 ? word((p) => this.out[p] !== 0, offset === 0xae4 ? 0 : 32) : 0
  }
  write(offset: number, v: number) {
    if (offset < CONFIG_END) return this.configure((offset - CONFIG) >> 2, v)
    const first = offset & 4 ? 0 : 32
    switch (offset) {
      case 0xae4: case 0xae8: return this.setMany(first, v, (p, on) => void (this.out[p] = on ? 1 : 0))
      case 0xaec: case 0xaf0: return this.setMany(offset === 0xaec ? 0 : 32, v, (p, on) => void (on && (this.out[p] = 1)))
      case 0xaf4: case 0xaf8: return this.setMany(offset === 0xaf4 ? 0 : 32, v, (p, on) => void (on && (this.out[p] = 0)))
    }
  }
  /** What the pads' FIFO puts on the pins that follow it. */
  setOut(p: number, on: boolean) {
    this.out[p] = on ? 1 : 0
  }
  follows(p: number, kind: number) {
    return this.func(p) === FUNC.GPIO && this.cfg[p] >>> 30 === kind
  }
  driveOf(p: number) {
    return (this.cfg[p] >> 2) & 3
  }
}
