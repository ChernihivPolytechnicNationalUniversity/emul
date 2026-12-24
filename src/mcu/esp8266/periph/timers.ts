import type { Soc } from "../soc"

const DIVIDER = [1, 16, 256, 256]
const ENABLE = 0x80
const RELOAD = 0x40
const LEVEL = 0x01
const FRC1_MASK = 0x7fffff

export class Frc1 {
  private readonly soc: Soc
  private load = 0
  private ctrl = 0
  private base = 0
  private count = FRC1_MASK
  status = false
  expiry = Infinity

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.load = 0
    this.ctrl = 0
    this.base = 0
    this.count = FRC1_MASK
    this.status = false
    this.expiry = Infinity
  }
  get levelType() {
    return (this.ctrl & LEVEL) !== 0
  }
  private get divider() {
    return DIVIDER[(this.ctrl >> 2) & 3]
  }
  private now() {
    if (!(this.ctrl & ENABLE)) return this.count
    return (this.count - Math.floor((this.soc.apb - this.base) / this.divider)) & FRC1_MASK
  }
  private restart(count: number, from = this.soc.apb) {
    this.count = count
    this.base = from
    this.expiry = this.ctrl & ENABLE ? from + Math.max(1, count) * this.divider : Infinity
    this.soc.reschedule()
  }
  expire() {
    const at = this.expiry
    this.status = true
    this.restart(this.ctrl & RELOAD ? this.load : FRC1_MASK, at)
    this.soc.frc1Fired(this.levelType)
  }
  read(offset: number) {
    switch (offset) {
      case 0x0: return this.load
      case 0x4: return this.now()
      case 0x8: return this.ctrl | (this.status ? 0x100 : 0)
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x0:
        this.load = v & FRC1_MASK
        this.restart(this.load)
        return
      case 0x8: {
        const count = this.now()
        this.ctrl = v & 0xff
        this.restart(count)
        return
      }
      case 0xc:
        this.status = false
        this.soc.levelChanged()
    }
  }
}

export class Frc2 {
  private readonly soc: Soc
  private load = 0
  private ctrl = 0
  private base = 0
  private count = 0
  private alarm = 0
  status = false
  expiry = Infinity

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.load = 0
    this.ctrl = 0
    this.base = 0
    this.count = 0
    this.alarm = 0
    this.status = false
    this.expiry = Infinity
  }
  private get divider() {
    return DIVIDER[(this.ctrl >> 2) & 3]
  }
  private now() {
    if (!(this.ctrl & ENABLE)) return this.count
    return (this.count + Math.floor((this.soc.apb - this.base) / this.divider)) >>> 0
  }
  private plan() {
    const ahead = (this.alarm - this.now()) >>> 0 || 0x1_0000_0000
    const elapsed = Math.floor((this.soc.apb - this.base) / this.divider)
    this.expiry = this.ctrl & ENABLE ? this.base + (elapsed + ahead) * this.divider : Infinity
    this.soc.reschedule()
  }
  expire() {
    this.status = true
    this.plan()
    this.soc.frc2Fired()
  }
  read(offset: number) {
    switch (offset) {
      case 0x0: return this.load
      case 0x4: return this.now()
      case 0x8: return this.ctrl | (this.status ? 0x100 : 0)
      case 0x10: return this.alarm
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x0:
        this.load = v >>> 0
        this.count = this.load
        this.base = this.soc.apb
        return this.plan()
      case 0x8: {
        const count = this.now()
        this.ctrl = v & 0xff
        this.count = count
        this.base = this.soc.apb
        return this.plan()
      }
      case 0xc:
        this.status = false
        return
      case 0x10:
        this.alarm = v >>> 0
        return this.plan()
    }
  }
}
