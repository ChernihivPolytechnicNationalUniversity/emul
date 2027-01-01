import type { PadDrive } from "../../periph/gpio"
import { IRQ, PINS, type Soc } from "../soc"

export const FUNC = { HSTX: 0, SPI: 1, UART: 2, I2C: 3, PWM: 4, SIO: 5, PIO0: 6, PIO1: 7, PIO2: 8, GPCK: 9, USB: 10, UART_AUX: 11, NULL: 31 } as const
const PAD_RESET = 0x16
const FIRST_DEBUG_PAD = 0xc4
const CTRL_RESET = 0x1f
const ISO = 1 << 8
const OD = 1 << 7
const IE = 1 << 6
const PUE = 1 << 3
const PDE = 1 << 2

export type PinOutput = { level: boolean; enabled: boolean }

/** IO_BANK0, PADS_BANK0 and the SIO's view of the pins (RP2350 datasheet §9). */
export class Gpio {
  private readonly soc: Soc
  private readonly ctrl = new Int32Array(PINS)
  private readonly pad = new Int32Array(PINS)
  private readonly edges = new Uint8Array(PINS)
  private readonly enables = [new Uint8Array(PINS), new Uint8Array(PINS), new Uint8Array(PINS)]
  private readonly forces = [new Uint8Array(PINS), new Uint8Array(PINS), new Uint8Array(PINS)]
  private readonly external = new Array<boolean>(PINS).fill(false)
  private readonly sampledUnder = new Array<PadDrive | undefined>(PINS).fill(undefined)
  private readonly level = new Array<boolean>(PINS).fill(false)
  readonly drive = new Array<PadDrive>(PINS).fill(null)
  /** What a pad's isolation latch holds, null while it is open. */
  private readonly latched = new Array<{ drive: PadDrive; input: boolean; keeps: boolean; strength: number } | null>(PINS).fill(null)
  private readonly kept = new Array<boolean>(PINS).fill(false)
  private outs = 0
  private oes = 0
  private readonly otherPads = new Map<number, number>()
  private armed = false
  out = 0
  enable = 0
  wired = 0
  version = 0
  /** Pins that end at a chip on the board and are no part of the circuit, and what that chip puts on each. */
  inner = 0
  /** Pins a part moves while the PIO shifts a word. */
  shifted = 0
  innerLevel: (pin: number) => boolean | null = () => null
  onInner: (pins: number) => void = () => {}
  alternate: (pin: number, func: number) => PinOutput | null = () => null
  onDrive: (pin: number, drive: PadDrive) => void = () => {}
  onLevel: (pin: number, level: boolean) => void = () => {}
  onFunction: (pin: number) => void = () => {}
  onDebugPad: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  resetBank() {
    this.ctrl.fill(CTRL_RESET)
    this.edges.fill(0)
    for (const e of [...this.enables, ...this.forces]) e.fill(0)
    this.interrupts()
    this.armed = false
    for (let p = 0; p < PINS; p++) this.onFunction(p)
    this.refresh()
    this.interrupts()
  }
  resetPads() {
    for (let p = 0; p < PINS; p++) this.pad[p] = PAD_RESET | (this.pad[p] & ISO)
    this.otherPads.clear()
    this.onDebugPad()
    this.refresh()
  }
  /** The control register of SWCLK (0) or SWDIO (1). */
  debugPad(n: 0 | 1) {
    return this.readPad(FIRST_DEBUG_PAD + 4 * n)
  }
  /** A reset of the whole chip, after which the pads stand isolated as pulled-down inputs. */
  isolate() {
    this.pad.fill(PAD_RESET | ISO)
    for (let p = 0; p < PINS; p++) this.latched[p] = { drive: "pulldown", input: false, keeps: false, strength: (PAD_RESET >> 4) & 3 }
    this.refresh()
  }
  func(p: number) {
    return this.ctrl[p] & 31
  }
  toggles(p: number) {
    const f = this.func(p)
    return f !== FUNC.SIO && f !== FUNC.NULL && f !== FUNC.I2C
  }
  private decide(p: number): PadDrive {
    const pad = this.pad[p]
    const c = this.ctrl[p]
    const f = c & 31
    const from = f === FUNC.SIO ? { level: ((this.out >>> p) & 1) !== 0, enabled: ((this.enable >>> p) & 1) !== 0 } : f === FUNC.NULL ? null : this.alternate(p, f)
    let level = from?.level ?? false
    let enabled = from?.enabled ?? false
    const outover = (c >> 12) & 3
    const oeover = (c >> 14) & 3
    if (outover) level = outover === 1 ? !level : outover === 3
    if (oeover) enabled = oeover === 1 ? !enabled : oeover === 3
    const bit = 1 << p
    this.outs = level ? this.outs | bit : this.outs & ~bit
    this.oes = enabled ? this.oes | bit : this.oes & ~bit
    const held = this.latched[p]
    if (held) return held.drive
    return enabled && !(pad & OD) ? (level ? "high" : "low") : this.pull(pad)
  }
  private pull(pad: number): PadDrive {
    if ((pad & (PUE | PDE)) === (PUE | PDE)) return null
    return pad & PUE ? "pullup" : pad & PDE ? "pulldown" : null
  }
  refresh(mask = -1) {
    let inner = 0
    for (let p = 0; p < PINS; p++) {
      if (!((mask >>> p) & 1)) continue
      const d = this.decide(p)
      if (d !== this.drive[p]) {
        const was = this.shown(p)
        this.drive[p] = d
        if ((this.inner >>> p) & 1) {
          inner |= 1 << p
          if ((this.wired >>> p) & 1 && this.shown(p) !== was) this.version++
        }
        else {
          this.version++
          this.onDrive(p, d)
        }
      }
      this.updateLevel(p)
    }
    if (inner) this.onInner(inner)
  }
  /** What a pad does to the circuit: an output that ends at a chip on the board is no part of it. */
  shown(p: number): PadDrive {
    const d = this.drive[p] ?? null
    return (this.inner >>> p) & 1 && (d === "high" || d === "low") ? null : d
  }
  setExternal(p: number, level: boolean, under: PadDrive | undefined = this.drive[p]) {
    this.external[p] = level
    this.sampledUnder[p] = under
    this.updateLevel(p)
  }
  /** The level on the pin itself, whether or not the input buffer is on. */
  private pinLevel(p: number) {
    const d = this.drive[p]
    const keeps = this.latched[p]?.keeps ?? (this.pad[p] & (PUE | PDE)) === (PUE | PDE)
    const own = d === "high" || d === "pullup" || (d === null && keeps && this.kept[p])
    const under = this.sampledUnder[p]
    const driven = d === "high" || d === "low"
    if ((this.inner >>> p) & 1) return driven ? own : (this.innerLevel(p) ?? own)
    return !((this.wired >>> p) & 1) || under === undefined || (driven && under !== d) ? own : this.external[p]
  }
  private updateLevel(p: number) {
    const at = this.pinLevel(p)
    this.kept[p] = at
    const level = (this.latched[p]?.input ?? (this.pad[p] & IE) !== 0) && at
    if (level === this.level[p]) return
    this.level[p] = level
    this.edges[p] |= this.seen(p) ? 8 : 4
    this.onLevel(p, this.seen(p))
    if (this.enables[0][p] | this.enables[1][p]) this.interrupts()
  }
  /** The chip behind an inner pin has moved it. */
  innerMoved(p: number) {
    this.updateLevel(p)
  }
  /** What the peripherals and the SIO read, after the input override. */
  input(p: number) {
    return this.seen(p)
  }
  private seen(p: number) {
    const over = (this.ctrl[p] >> 16) & 3
    return over === 0 ? this.level[p] : over === 1 ? !this.level[p] : over === 3
  }
  get inputs() {
    let v = 0
    for (let p = 0; p < PINS; p++) if (this.seen(p)) v |= 1 << p
    return v
  }
  /** Whether a pin set to end the dormant state does so now. */
  get wakes() {
    for (let p = 0; p < PINS; p++) if ((this.raw(p) & this.enables[2][p]) | this.forces[2][p]) return true
    return false
  }
  /** Pins whose edges the program itself listens to. */
  get listened() {
    let v = 0
    for (let p = 0; p < PINS; p++) if (this.enables[0][p] | this.enables[1][p] | this.enables[2][p]) v |= 1 << p
    return v
  }
  private raw(p: number) {
    return this.edges[p] | (this.seen(p) ? 2 : 1)
  }
  private pending(core: number, p: number) {
    const on = ((this.raw(p) & this.enables[core][p]) | this.forces[core][p]) !== 0
    const over = (this.ctrl[p] >> 28) & 3
    return over === 0 ? on : over === 1 ? !on : over === 3
  }
  private interrupts() {
    for (let core = 0; core < 2; core++) {
      let on = false
      if (this.armed) for (let p = 0; p < PINS && !on; p++) on = this.pending(core, p)
      this.soc.interrupt(IRQ.IO_BANK0, on, core)
    }
  }
  setOut(v: number) {
    const changed = v ^ this.out
    this.out = v
    if (changed) this.refresh(changed)
  }
  setEnable(v: number) {
    const changed = v ^ this.enable
    this.enable = v
    if (changed) this.refresh(changed)
  }
  private packed(at: (p: number) => number, word: number) {
    let v = 0
    for (let k = 0; k < 8; k++) if (word * 8 + k < PINS) v |= at(word * 8 + k) << (4 * k)
    return v
  }
  read(offset: number) {
    if (offset < 8 * PINS) {
      const p = offset >> 3
      if (offset & 4) return this.ctrl[p]
      return ((this.outs >>> p) & 1 ? 1 << 9 : 0) | ((this.oes >>> p) & 1 ? 1 << 13 : 0) | (this.level[p] ? 1 << 17 : 0) | (this.pending(0, p) || this.pending(1, p) ? 1 << 26 : 0)
    }
    if (offset >= 0x200 && offset < 0x230) {
      if (offset & 12) return 0
      let v = 0
      for (let p = 0; p < PINS; p++) if (this.pending((offset - 0x200) >> 4, p)) v |= 1 << p
      return v
    }
    if (offset >= 0x230 && offset < 0x240) return this.packed((p) => this.raw(p), (offset - 0x230) >> 2)
    if (offset >= 0x248 && offset < 0x320) {
      const [core, kind, word] = [Math.floor((offset - 0x248) / 0x48), Math.floor(((offset - 0x248) % 0x48) / 0x18), ((offset - 0x248) % 0x18) >> 2]
      return this.packed((p) => (kind === 0 ? this.enables[core][p] : kind === 1 ? this.forces[core][p] : (this.raw(p) & this.enables[core][p]) | this.forces[core][p]), word)
    }
    return 0
  }
  write(offset: number, v: number) {
    if (offset < 8 * PINS) {
      if (!(offset & 4)) return
      const p = offset >> 3
      const over = (this.ctrl[p] ^ v) >>> 28
      this.ctrl[p] = v & 0x3003f01f
      this.armed ||= v >>> 28 !== 0
      this.onFunction(p)
      this.refresh(1 << p)
      if (over) this.interrupts()
      return
    }
    const each = (word: number, fn: (p: number, nibble: number) => void) => {
      for (let k = 0; k < 8; k++) if (word * 8 + k < PINS) fn(word * 8 + k, (v >>> (4 * k)) & 15)
      this.interrupts()
    }
    if (offset >= 0x230 && offset < 0x240) return each((offset - 0x230) >> 2, (p, n) => void (this.edges[p] &= ~(n & 12)))
    if (offset >= 0x248 && offset < 0x320) {
      const [core, kind, word] = [Math.floor((offset - 0x248) / 0x48), Math.floor(((offset - 0x248) % 0x48) / 0x18), ((offset - 0x248) % 0x18) >> 2]
      if (kind > 1) return
      this.armed ||= v !== 0
      each(word, (p, n) => void ((kind ? this.forces : this.enables)[core][p] = n))
      this.onFunction(0)
    }
  }
  readPad(offset: number) {
    const p = (offset >> 2) - 1
    if (p >= 0 && p < PINS) return this.pad[p]
    return this.otherPads.get(offset) ?? (offset === FIRST_DEBUG_PAD || offset === FIRST_DEBUG_PAD + 4 ? 0x5a : 0)
  }
  writePad(offset: number, v: number) {
    const p = (offset >> 2) - 1
    if (p < 0 || p >= PINS) {
      this.otherPads.set(offset, offset ? v & 0xff : v & 1)
      return this.onDebugPad()
    }
    const was = this.strength(p)
    if (v & ISO) this.latched[p] ??= { drive: this.drive[p], input: (this.pad[p] & IE) !== 0, keeps: (this.pad[p] & (PUE | PDE)) === (PUE | PDE), strength: this.strength(p) }
    else this.latched[p] = null
    this.pad[p] = v & 0x1ff
    if (this.strength(p) !== was) this.version++
    this.refresh(1 << p)
  }
  /** The DRIVE field: 2, 4, 8 or 12 mA. */
  strength(p: number) {
    return this.latched[p]?.strength ?? (this.pad[p] >> 4) & 3
  }
}
