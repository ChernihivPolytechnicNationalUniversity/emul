/**
 * GPIO port (RM0090 §8) and EXTI (§12).
 *
 * Each pin has an outward face for the analog world: what the pad drives (`driveOf`) and a
 * way for the outside to set the sampled input level (`setInput`). Alternate-function pins
 * are driven by whichever peripheral claims them through `afOutputs`.
 */
import { RegBlock, type RegDef } from "./regblock"
import type { Syscfg } from "./misc"
import { PORT_NAMES } from "../pads"

export const GPIO_BASE = 0x40020000
export const GPIO_PORTS = 11 // A..K

/**
 * What a pad presents to the circuit. `high`/`low` are the push-pull driver (or an open-drain
 * pulled low); `pullup`/`pulldown` the weak internal resistors of an undriven pin; a number
 * is a voltage the pad sources (a DAC output); null is floating (input without pulls,
 * analog, or open-drain released).
 */
export type PadDrive = "high" | "low" | "pullup" | "pulldown" | number | null

export type PinChangeListener = (port: number, pin: number, level: boolean) => void

export const RELEASE_HOLDS = 0
export const RELEASE_LOW = 1
export const RELEASE_HIGH = 2
export type ReleaseLevel = typeof RELEASE_HOLDS | typeof RELEASE_LOW | typeof RELEASE_HIGH
export type ReleasedAs = { pullup: ReleaseLevel; pulldown: ReleaseLevel; floating: ReleaseLevel }

export const READS_ONLY_THE_CIRCUIT = 0

export function readbackCode(released: ReleasedAs): number {
  return 1 + released.pullup + 3 * released.pulldown + 9 * released.floating
}

function releaseLevel(code: number, drive: "pullup" | "pulldown" | null): ReleaseLevel {
  const levels = code - 1
  const shift = drive === "pullup" ? 1 : drive === "pulldown" ? 3 : 9
  return (Math.floor(levels / shift) % 3) as ReleaseLevel
}

const REGS: RegDef[] = [
  { name: "MODER", offset: 0x00 },
  { name: "OTYPER", offset: 0x04, rw: 0xffff },
  { name: "OSPEEDR", offset: 0x08 },
  { name: "PUPDR", offset: 0x0c },
  { name: "IDR", offset: 0x10, rw: 0 },
  { name: "ODR", offset: 0x14, rw: 0xffff },
  { name: "BSRR", offset: 0x18 },
  { name: "LCKR", offset: 0x1c, rw: 0x1ffff },
  { name: "AFRL", offset: 0x20 },
  { name: "AFRH", offset: 0x24 },
]

/** Reset values differ per port because of the debug pins (RM0090 §8.4). */
const L4_MODER = [0xabffffff, 0xfffffebf, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0x0000000f]
const L4_OSPEEDR = [0x0c000000]
const RESET_MODER = [0xa8000000, 0x00000280, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const RESET_OSPEEDR = [0x0c000000, 0x000000c0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const RESET_PUPDR = [0x64000000, 0x00000100, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const NEVER = 4
const LCKK = 1 << 16
const ANALOG = 3

function analogPinsOf(moder: number): number {
  let analog = 0
  for (let pin = 0; pin < 16; pin++) if (((moder >>> (pin * 2)) & 3) === ANALOG) analog |= 1 << pin
  return analog
}

const PIN_FIELDS: Record<string, { bits: number; firstPin: number }> = {
  MODER: { bits: 2, firstPin: 0 },
  OTYPER: { bits: 1, firstPin: 0 },
  OSPEEDR: { bits: 2, firstPin: 0 },
  PUPDR: { bits: 2, firstPin: 0 },
  AFRL: { bits: 4, firstPin: 0 },
  AFRH: { bits: 4, firstPin: 8 },
}

export class Gpio extends RegBlock {
  readonly index: number
  /** Sampled pad levels, bit per pin; what IDR returns outside analog mode. */
  private input = 0
  private sensed = 0
  private readonly drainSpeed: readonly number[]
  private readonly drainable: number
  private ownHigh = 0
  private draining = 0
  private drainSeen = 0
  private readsOwnDrive = 0
  private readonly readback = new Uint8Array(16)
  private readonly readFrom: (PadDrive | undefined)[] = new Array<PadDrive | undefined>(16).fill(undefined)
  /**
   * Levels driven by peripherals on alternate-function pins (bit per pin), and which pins
   * a peripheral currently claims as outputs. Unclaimed AF pins float.
   */
  afOutputs = 0
  afClaimed = 0
  /** Bumped whenever the outward-facing state may have changed. */
  version = 0
  /** Fired on IDR bit changes for EXTI and the debugger. */
  onInput: PinChangeListener | null = null
  onPad: PinChangeListener | null = null
  /** Fired after a register write that may have changed what the pads drive. */
  onOutput: ((port: number) => void) | null = null

  private analog = 0
  private oscillatorModes = 0
  private locked = 0
  private wakeInput = 0
  setWakeInput(pin: number, enabled: boolean) {
    if (!!(this.wakeInput & (1 << pin)) === enabled) return
    this.wakeInput = enabled ? this.wakeInput | (1 << pin) : this.wakeInput & ~(1 << pin)
    this.version++
    this.onOutput?.(this.index)
  }
  private lockStep = 0
  private lockPins = 0
  private readonly l4: boolean
  private readonly rm0390: boolean
  clocked: () => boolean = () => true
  constructor(index: number, drainSpeed: readonly number[] = [], l4 = false, rm0390 = false) {
    const regs = l4 ? [...REGS, { name: "BRR", offset: 0x28, rw: 0xffff }, { name: "ASCR", offset: 0x2c, rw: 0xffff }] : REGS
    super(`GPIO${PORT_NAMES[index]}`, (l4 ? 0x48000000 : GPIO_BASE) + index * 0x400, 0x400, regs)
    this.l4 = l4
    this.rm0390 = rm0390
    this.index = index
    this.drainSpeed = Array.from({ length: 16 }, (_, pin) => drainSpeed[pin] ?? NEVER)
    this.drainable = this.drainSpeed.reduce((mask, speed, pin) => (speed < NEVER ? mask | (1 << pin) : mask), 0)
    this.resetPort()
  }

  /** The sensed input levels are the board's, not the chip's: a reset leaves them alone. */
  reset() {
    super.reset()
    this.afOutputs = 0
    this.afClaimed = 0
    this.resetPort()
  }
  /** Standby: the port's registers reset and the pads float, while the sensed input levels stay known. */
  powerDown() {
    super.reset()
    this.afOutputs = 0
    this.afClaimed = 0
    this.resetPort()
  }
  private resetPort() {
    if (!this.regs) return
    this.regs[0] = (this.l4 ? L4_MODER : RESET_MODER)[this.index] ?? 0
    this.regs[2] = (this.l4 ? L4_OSPEEDR : RESET_OSPEEDR)[this.index] ?? 0
    this.regs[3] = RESET_PUPDR[this.index] ?? 0
    this.analog = analogPinsOf(this.regs[0] | this.oscillatorModes)
    this.locked = this.lockStep = 0
    this.ownHigh = 0
    this.draining = 0
    this.drainSeen = 0
    this.version++
    this.followOwnDrive()
  }

  read(offset: number, size: 1 | 2 | 4) {
    if (this.rm0390 && this.clocked()) {
      if ((offset & ~3) === 0x10 && size !== 4) return 0
      if ((offset & ~3) === 0x1c) {
        if (size === 4 && this.lockStep === 3) {
          this.locked = this.lockPins
          this.regs[7] |= LCKK
        }
        this.lockStep = 0
        if (size !== 4) return 0
      }
    }
    return super.read(offset, size)
  }

  write(offset: number, value: number, size: 1 | 2 | 4) {
    if (this.rm0390 && (offset & ~3) === 0x1c && size !== 4) {
      if (this.clocked()) this.lockStep = 0
      return
    }
    super.write(offset, value, size)
  }

  protected onRead(d: RegDef, current: number): number {
    if (!this.clocked() || d.name === "BRR") return 0
    if (d.name === "IDR") return this.input & ~this.analog
    if (d.name === "BSRR") return 0
    return current
  }

  private keepLocked(field: { bits: number; firstPin: number }, next: number, old: number): number {
    let frozen = 0
    for (let i = 0; i < 32 / field.bits; i++) if (this.locked & (1 << (field.firstPin + i))) frozen |= ((1 << field.bits) - 1) << (i * field.bits)
    return ((old & frozen) | (next & ~frozen)) >>> 0
  }

  private lockWrite(written: number): number {
    const pins = written & 0xffff
    if (this.locked) return this.regs[7]
    const keyExpected = this.lockStep !== 1
    const inSequence = this.lockStep < 3 && ((written & LCKK) !== 0) === keyExpected && (this.lockStep === 0 || pins === this.lockPins)
    this.lockStep = inSequence ? this.lockStep + 1 : 0
    this.lockPins = pins
    if (this.lockStep < 3 || this.rm0390) return pins
    this.lockStep = 0
    this.locked = pins
    return pins | LCKK
  }

  reserveOscillatorPins(first: number, count: number) {
    const modes = ((1 << (count * 2)) - 1) << (first * 2)
    if (modes === this.oscillatorModes) return
    this.oscillatorModes = modes
    this.showDigitalInputs(this.regs[0])
    this.version++
    this.onOutput?.(this.index)
    this.followOwnDrive()
  }

  private showDigitalInputs(moder: number) {
    const before = this.analog
    this.analog = analogPinsOf(moder | this.oscillatorModes)
    const switched = (before ^ this.analog) & this.input
    if (!switched) return
    for (let pin = 0; pin < 16; pin++) if (switched & (1 << pin)) this.onInput?.(this.index, pin, !(this.analog & (1 << pin)))
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (!this.clocked()) return old
    if (this.locked && PIN_FIELDS[d.name]) next = this.keepLocked(PIN_FIELDS[d.name], next, old)
    switch (d.name) {
      case "LCKR":
        return this.lockWrite(written)
      case "BRR":
      case "BSRR": {
        if (d.name === "BRR") written <<= 16
        // Set bits win over reset bits (RM0090: BSx has priority).
        const set = written & 0xffff
        const clr = (written >>> 16) & 0xffff
        const odr = ((this.regs[5] & ~clr) | set) & 0xffff
        if (odr !== this.regs[5]) {
          this.regs[5] = odr
          this.version++
          this.onOutput?.(this.index)
          this.followOwnDrive()
        }
        return 0
      }
      case "MODER":
      case "OTYPER":
      case "PUPDR":
      case "ODR":
      case "AFRL":
      case "AFRH":
        if (next !== old) {
          // Store first: the listener reads the pads' new drive (a pin switched from input to
          // output must go out as an edge now, not at the next ODR write).
          this.regs[d.offset >>> 2] = next >>> 0
          this.version++
          if (d.name === "MODER") this.showDigitalInputs(next)
          this.onOutput?.(this.index)
          this.followOwnDrive()
        }
        return next
      case "OSPEEDR":
        return next
    }
  }

  // --- pin-level view ------------------------------------------------------------------

  mode(pin: number): 0 | 1 | 2 | 3 {
    if (this.wakeInput & (1 << pin)) return 0
    return (((this.regs[0] | this.oscillatorModes) >>> (pin * 2)) & 3) as 0 | 1 | 2 | 3
  }
  openDrain(pin: number) {
    return (this.regs[1] & (1 << pin)) !== 0
  }
  pull(pin: number): 0 | 1 | 2 | 3 {
    if (this.wakeInput & (1 << pin)) return 2
    return (((this.regs[3] & ~this.oscillatorModes) >>> (pin * 2)) & 3) as 0 | 1 | 2 | 3
  }
  odr(pin: number) {
    return (this.regs[5] & (1 << pin)) !== 0
  }
  af(pin: number) {
    const reg = pin < 8 ? this.regs[8] : this.regs[9]
    return (reg >>> ((pin & 7) * 4)) & 0xf
  }
  speed(pin: number) {
    return (this.regs[2] >>> (pin * 2)) & 3
  }

  padDrive(pin: number): PadDrive {
    const bit = 1 << pin
    if (!(this.draining & bit)) return this.driveOf(pin)
    this.drainSeen |= bit
    return "pulldown"
  }
  settleDrains() {
    if (!this.drainSeen) return
    this.draining &= ~this.drainSeen
    this.drainSeen = 0
    this.version++
  }

  /** What the pad drives right now. */
  driveOf(pin: number): PadDrive {
    const mode = this.mode(pin)
    const pull = this.pull(pin)
    const weak: PadDrive = pull === 1 ? "pullup" : pull === 2 ? "pulldown" : null
    switch (mode) {
      case 0: // input
        return weak
      case 3: // analog
        return null
      case 1: {
        const level = this.odr(pin)
        if (this.openDrain(pin)) return level ? weak : "low"
        return level ? "high" : "low"
      }
      default: {
        // alternate function: driven by the owning peripheral, else floating (with pulls)
        if (!(this.afClaimed & (1 << pin))) return weak
        const level = (this.afOutputs & (1 << pin)) !== 0
        if (this.openDrain(pin)) return level ? weak : "low"
        return level ? "high" : "low"
      }
    }
  }

  /** The outside world reports the sampled level of a pad, which makes it a sensed pin. */
  setInput(pin: number, level: boolean) {
    this.sensed |= 1 << pin
    this.sense(pin, level)
  }
  setSensed(mask: number) {
    this.sensed = mask & 0xffff
    this.followOwnDrive()
  }
  private sense(pin: number, level: boolean) {
    const bit = 1 << pin
    const cur = (this.input & bit) !== 0
    if (cur === level) return
    this.input = level ? this.input | bit : this.input & ~bit
    this.onPad?.(this.index, pin, level)
    if (!(this.analog & bit)) this.onInput?.(this.index, pin, level)
  }
  private followOwnDrive() {
    if (!this.regs) return
    for (let pin = 0; pin < 16; pin++) {
      const bit = 1 << pin
      const sensed = (this.sensed & bit) !== 0
      if (sensed && !(this.drainable & bit) && !(this.readsOwnDrive & bit)) continue
      const drive = this.driveOf(pin)
      const drains = this.releaseDrains(pin, drive)
      if (sensed) {
        if (this.readsOwnDrive & bit) this.readBack(pin, drive, drains)
        continue
      }
      if (drive === "high" || drive === "pullup") this.sense(pin, true)
      else if (drive === "low" || drive === "pulldown" || drains) this.sense(pin, false)
    }
  }
  private releaseDrains(pin: number, drive: PadDrive) {
    const bit = 1 << pin
    if (!(this.drainable & bit)) return false
    const wasHigh = (this.ownHigh & bit) !== 0
    this.ownHigh = drive === "high" ? this.ownHigh | bit : this.ownHigh & ~bit
    if (drive !== null) {
      this.draining &= ~bit
      this.drainSeen &= ~bit
      return false
    }
    const drains = wasHigh && this.speed(pin) >= this.drainSpeed[pin]
    if (drains && this.sensed & bit) this.draining |= bit
    return drains
  }
  inputLevel(pin: number) {
    return (this.input & (1 << pin)) !== 0
  }

  setReadback(pin: number, code: number) {
    if (this.readback[pin] === code) return
    const bit = 1 << pin
    this.readback[pin] = code
    this.readsOwnDrive = code === READS_ONLY_THE_CIRCUIT ? this.readsOwnDrive & ~bit : this.readsOwnDrive | bit
    this.readFrom[pin] = this.regs ? this.currentDrive(pin) : undefined
  }
  readsBack(pin: number) {
    return (this.readsOwnDrive & (1 << pin)) !== 0
  }
  currentDrive(pin: number): PadDrive {
    return this.draining & (1 << pin) ? "pulldown" : this.driveOf(pin)
  }

  private readBack(pin: number, drive: PadDrive, drains: boolean) {
    if (drive === this.readFrom[pin] && !drains) return
    this.readFrom[pin] = drive
    if (drive === "high") this.sense(pin, true)
    else if (drive === "low" || drains) this.sense(pin, false)
    else if (typeof drive !== "number") {
      const level = releaseLevel(this.readback[pin], drive)
      if (level !== RELEASE_HOLDS) this.sense(pin, level === RELEASE_HIGH)
    }
  }

  /** A peripheral drives an AF pin (claim = true) or releases it. */
  setAfOutput(pin: number, level: boolean, claim = true) {
    const bit = 1 << pin
    const before = this.afOutputs | (this.afClaimed << 16)
    this.afOutputs = level ? this.afOutputs | bit : this.afOutputs & ~bit
    this.afClaimed = claim ? this.afClaimed | bit : this.afClaimed & ~bit
    if (before !== (this.afOutputs | (this.afClaimed << 16))) {
      this.version++
      if (!(this.sensed & bit)) this.followOwnDrive()
      else {
        const drive = this.driveOf(pin)
        const drains = this.releaseDrains(pin, drive)
        if (this.readsOwnDrive & bit) this.readBack(pin, drive, drains)
      }
    }
  }
}

// --- EXTI ---------------------------------------------------------------------------------

/** EXTI line → NVIC interrupt number (RM0090 table 62). */
export function extiIrq(line: number): number {
  if (line < 5) return 6 + line
  if (line < 10) return 23
  if (line < 16) return 40
  switch (line) {
    case 16:
      return 1 // PVD
    case 17:
      return 41 // RTC alarm
    case 18:
      return 42 // USB OTG FS wakeup
    case 21:
      return 2 // RTC tamper
    case 22:
      return 3 // RTC wakeup
    default:
      return -1
  }
}

const L4_INTERNAL_LINE_IRQ: Record<number, number> = { 16: 1, 18: 41, 19: 2, 20: 3, 21: 64, 22: 64, 35: 1, 36: 1, 37: 1, 38: 1 }

type ExtiBank = { at: number; suffix: string; configurable: number; triggers?: number; direct: number }
export type ExtiMap = { base: number; banks: ExtiBank[]; irq: (line: number) => number }

export function f4ExtiMap(lines: number, irqs?: Record<number, number>, triggers?: number): ExtiMap {
  return { base: 0x40013c00, banks: [{ at: 0, suffix: "", configurable: 2 ** lines - 1, triggers, direct: 0 }], irq: (line) => irqs?.[line] ?? extiIrq(line) }
}

export const L4_EXTI_MAP: ExtiMap = {
  base: 0x40010400,
  banks: [
    { at: 0x00, suffix: "1", configurable: 0x007dffff, direct: 0xff820000 },
    { at: 0x20, suffix: "2", configurable: 0x00000078, direct: 0x00000087 },
  ],
  irq: (line) => (line < 16 ? extiIrq(line) : (L4_INTERNAL_LINE_IRQ[line] ?? -1)),
}

const IMR = 0
const EMR = 1
const RTSR = 2
const FTSR = 3
const SWIER = 4
const PR = 5

export class Exti extends RegBlock {
  private raise: (irq: number) => void
  private syscfg: Syscfg
  private readonly map: ExtiMap

  constructor(syscfg: Syscfg, raise: (irq: number) => void, map = f4ExtiMap(23)) {
    super(
      "EXTI",
      map.base,
      0x400,
      map.banks.flatMap(({ at, suffix, configurable, direct, triggers = configurable }) => {
        const masks = (configurable | direct) >>> 0
        return [
          { name: `IMR${suffix}`, offset: at, reset: direct, rw: masks },
          { name: `EMR${suffix}`, offset: at + 0x04, rw: masks },
          { name: `RTSR${suffix}`, offset: at + 0x08, rw: triggers },
          { name: `FTSR${suffix}`, offset: at + 0x0c, rw: triggers },
          { name: `SWIER${suffix}`, offset: at + 0x10, rw: configurable },
          { name: `PR${suffix}`, offset: at + 0x14, rw: 0, w1c: configurable },
        ]
      }),
    )
    this.syscfg = syscfg
    this.raise = raise
    this.map = map
  }

  private reg(line: number, which: number): number {
    return (this.map.banks[line >>> 5].at >>> 2) + which
  }
  private isSet(line: number, which: number): boolean {
    return (this.regs[this.reg(line, which)] & (1 << (line & 31))) !== 0
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    const bank = d.offset >>> 5
    const which = (d.offset & 0x1f) >>> 2
    if (which === SWIER) {
      // Rising edge on a SWIER bit triggers the line.
      const newly = next & ~old
      for (let bit = 0; bit < 32; bit++) if (newly & (1 << bit)) this.trigger(32 * bank + bit)
      return
    }
    // Clearing the pending bit also clears SWIER for that line.
    if (which === PR) this.regs[(this.map.banks[bank].at >>> 2) + SWIER] &= ~written
  }

  /** A line in event mode fired: a WFE wake-up event for the core. */
  onEvent: () => void = () => {}
  /** A line fired with its interrupt or event mask set: what wakes the chip from Stop and Standby. */
  onWake: (line: number) => void = () => {}
  onLine: (line: number, rising?: boolean) => void = () => {}

  /**
   * An edge arrived on a line: pend the interrupt when IMR allows it (PR is set only then),
   * send an event when EMR does (RM0090 §12.2.5).
   */
  trigger(line: number, rising = true) {
    this.onLine(line, rising)
    const irqMode = this.isSet(line, IMR)
    const eventMode = this.isSet(line, EMR)
    if (irqMode) {
      this.regs[this.reg(line, PR)] |= 1 << (line & 31)
      const irq = this.map.irq(line)
      if (irq >= 0) this.raise(irq)
    }
    if (eventMode) this.onEvent()
    if (irqMode || eventMode) this.onWake(line)
  }

  /** A peripheral's rising edge on an internal line (RTC alarm 17, wake-up 22): armed by RTSR. */
  event(line: number) {
    if (this.isSet(line, RTSR)) this.trigger(line)
  }

  edge(line: number, rising: boolean) {
    if (this.isSet(line, rising ? RTSR : FTSR)) this.trigger(line, rising)
  }

  wakeFromStop(line: number): boolean {
    const irqMode = this.isSet(line, IMR)
    const eventMode = this.isSet(line, EMR)
    if (eventMode) this.onEvent()
    if (irqMode || eventMode) this.onWake(line)
    return irqMode
  }

  irqAsserted(irq: number) {
    const pending = this.regs[IMR] & this.regs[PR]
    for (let bits = pending; bits; bits &= bits - 1) if (this.map.irq(31 - Math.clz32(bits & -bits)) === irq) return true
    return false
  }

  pendingLines(): boolean {
    return this.map.banks.some(({ at }) => this.regs[(at >>> 2) + PR] !== 0)
  }

  /** A GPIO input changed; fire when this port is selected for the line and the edge is armed. */
  onPinChange(port: number, pin: number, level: boolean) {
    if (pin > 15 || this.syscfg.extiPort(pin) !== port) return
    this.edge(pin, level)
  }
}
