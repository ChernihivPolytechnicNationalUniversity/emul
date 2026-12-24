import type { PadDrive } from "../../periph/gpio"
import type { Soc } from "../soc"

export const PINS = 17
const MUX: Record<number, number> = { 0x34: 0, 0x18: 1, 0x38: 2, 0x14: 3, 0x3c: 4, 0x40: 5, 0x1c: 6, 0x20: 7, 0x24: 8, 0x28: 9, 0x2c: 10, 0x30: 11, 0x04: 12, 0x08: 13, 0x0c: 14, 0x10: 15 }
const GPIO_FUNCTION = [0, 3, 0, 3, 0, 0, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]
const SIGMA_DELTA = 0x68
const RESET_PULLUPS = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15)

export type PinFunction = (pin: number, fn: number) => { drive: PadDrive } | null

export class Gpio {
  private readonly soc: Soc
  private out = 0
  private enable = 0
  private status = 0
  private readonly pin = new Int32Array(16)
  private readonly mux = new Int32Array(16)
  private sigma = 0
  private readonly rtc = { out: 0, enable: 0, conf: 0, func: 0 }
  private readonly level = new Array<boolean>(PINS).fill(false)
  private readonly external = new Array<boolean>(PINS).fill(false)
  private readonly sampledUnder = new Array<PadDrive | undefined>(PINS).fill(undefined)
  readonly drive = new Array<PadDrive>(PINS).fill(null)
  wired = 0
  asleep: "high" | "low" | null = null
  version = 0
  alternate: PinFunction = () => null
  onDrive: (pin: number, drive: PadDrive) => void = () => {}
  onLevel: (pin: number, level: boolean) => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
    this.reset()
  }
  reset() {
    this.asleep = null
    this.out = 0
    this.enable = 0
    this.status = 0
    this.sigma = 0
    this.pin.fill(0)
    for (let p = 0; p < 16; p++) this.mux[p] = RESET_PULLUPS & (1 << p) ? 0x80 : 0
    Object.assign(this.rtc, { out: 0, enable: 0, conf: 0, func: 0 })
    this.refresh()
  }

  func(p: number) {
    const m = this.mux[p]
    return ((m >> 4) & 3) | ((m >> 6) & 4)
  }
  isGpio(p: number) {
    return p === 16 || this.func(p) === GPIO_FUNCTION[p]
  }
  sleep(wake: "high" | "low") {
    this.asleep = wake
    this.refresh()
  }
  private decide(p: number): PadDrive {
    if (this.asleep) return p === 16 ? this.asleep : null
    if (p === 16) return this.rtc.enable & 1 ? (this.rtc.out & 1 ? "high" : "low") : this.rtc.func & 8 ? "pulldown" : null
    const pull: PadDrive = this.mux[p] & 0x80 ? "pullup" : null
    if (!this.isGpio(p)) {
      const alt = this.alternate(p, this.func(p))
      return alt ? (alt.drive ?? pull) : pull
    }
    if (!((this.enable >> p) & 1)) return pull
    if ((this.out >> p) & 1) return this.pin[p] & 4 ? pull : "high"
    return "low"
  }
  refresh(mask = 0x1ffff) {
    for (let p = 0; p < PINS; p++) {
      if (!((mask >> p) & 1)) continue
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
  input(p: number) {
    return this.level[p]
  }
  private updateLevel(p: number) {
    const d = this.drive[p]
    const own = d === "high" || d === "pullup"
    const under = this.sampledUnder[p]
    const driven = d === "high" || d === "low"
    const level = !((this.wired >> p) & 1) || under === undefined || (driven && under !== d) ? own : this.external[p]
    if (level === this.level[p]) return
    this.level[p] = level
    if (p < 16) this.detect(p, level)
    this.onLevel(p, level)
  }
  private detect(p: number, level: boolean) {
    const type = (this.pin[p] >> 7) & 7
    if ((type === 1 && level) || (type === 2 && !level) || type === 3) {
      this.status |= 1 << p
      this.soc.levelChanged()
    } else this.latchLevels()
  }
  private latchLevels() {
    for (let p = 0; p < 16; p++) {
      const type = (this.pin[p] >> 7) & 7
      if ((type === 4 && !this.level[p]) || (type === 5 && this.level[p])) this.status |= 1 << p
    }
    this.soc.levelChanged()
  }
  get pending() {
    return this.status !== 0
  }

  read(offset: number) {
    if (offset >= 0x28 && offset < 0x68) return this.pin[(offset - 0x28) >> 2]
    switch (offset) {
      case 0x00: return this.out
      case 0x0c: return this.enable
      case 0x18: {
        let v = 0
        for (let p = 0; p < 16; p++) if (this.level[p]) v |= 1 << p
        return v
      }
      case 0x1c: return this.status
      case SIGMA_DELTA: return this.sigma
    }
    return 0
  }
  write(offset: number, v: number) {
    if (offset >= 0x28 && offset < 0x68) {
      const p = (offset - 0x28) >> 2
      this.pin[p] = v
      this.refresh(1 << p)
      this.latchLevels()
      return
    }
    switch (offset) {
      case 0x00: return this.setOut(v & 0xffff)
      case 0x04: return this.setOut(this.out | (v & 0xffff))
      case 0x08: return this.setOut(this.out & ~v)
      case 0x0c: return this.setEnable(v & 0xffff)
      case 0x10: return this.setEnable(this.enable | (v & 0xffff))
      case 0x14: return this.setEnable(this.enable & ~v)
      case 0x1c:
        this.status = v & 0xffff
        return this.latchLevels()
      case 0x20:
        this.status |= v & 0xffff
        return this.soc.levelChanged()
      case 0x24:
        this.status &= ~v
        return this.latchLevels()
      case SIGMA_DELTA:
        this.sigma = v
    }
  }
  private setOut(v: number) {
    const changed = v ^ this.out
    this.out = v
    if (changed) this.refresh(changed)
  }
  private setEnable(v: number) {
    const changed = v ^ this.enable
    this.enable = v
    if (changed) this.refresh(changed)
  }
  readMux(offset: number) {
    return offset in MUX ? this.mux[MUX[offset]] : 0
  }
  writeMux(offset: number, v: number) {
    if (!(offset in MUX)) return
    this.mux[MUX[offset]] = v
    this.refresh(1 << MUX[offset])
  }
  readRtc(offset: number): number | null {
    switch (offset) {
      case 0x68: return this.rtc.out
      case 0x74: return this.rtc.enable
      case 0x8c: return this.level[16] ? 1 : 0
      case 0x90: return this.rtc.conf
      case 0xa0: return this.rtc.func
    }
    return null
  }
  writeRtc(offset: number, v: number): boolean {
    switch (offset) {
      case 0x68: this.rtc.out = v; break
      case 0x74: this.rtc.enable = v; break
      case 0x90: this.rtc.conf = v; break
      case 0xa0: this.rtc.func = v; break
      default: return false
    }
    this.refresh(1 << 16)
    return true
  }
}
