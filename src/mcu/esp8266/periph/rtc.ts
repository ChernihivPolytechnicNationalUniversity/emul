import type { Soc } from "../soc"
import { APB_HZ } from "../soc"

const RTC_HZ = 150e3
export const XTAL_HZ = 26e6
const OPTIONS = 0x00
const TARGET = 0x04
const SLEEP = 0x08
const WAKE_ENABLE = 0x18
const WAKE_TIMER = 8
const COUNT = 0x1c
const CLEAR = 0x24
const RAW = 0x28
const SLEEP_START = 1 << 20
const WAKE = 1
const STORE = 0x30 >> 2
const STORES = 4
const CALIB_START = 1 << 31
const CALIB_READY = 1 << 31

export class Rtc {
  private readonly soc: Soc
  private readonly regs = new Int32Array(64)
  private calib = 0
  private raw = 0
  sleeping = false
  deepSleep = false
  expiry = Infinity
  onWake: () => void = () => {}
  onDeepSleep: () => void = () => {}

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset(power = true) {
    const kept = this.regs.slice(STORE, STORE + STORES)
    this.regs.fill(0)
    if (!power) this.regs.set(kept, STORE)
    this.raw = 0
    this.calib = 0
    this.sleeping = false
    this.deepSleep = false
    this.expiry = Infinity
  }
  private get count() {
    return Math.floor((this.soc.apb / APB_HZ) * RTC_HZ) >>> 0
  }
  expire() {
    this.expiry = Infinity
    this.sleeping = this.deepSleep
    this.raw |= WAKE
    this.onWake()
  }
  read(offset: number) {
    if (offset === COUNT) return this.count | 0
    if (offset === RAW) return this.raw
    return this.regs[offset >> 2]
  }
  write(offset: number, v: number) {
    if (offset === CLEAR) {
      this.raw &= ~v
      return
    }
    this.regs[offset >> 2] = v
    if (offset !== SLEEP || !(v & SLEEP_START)) return
    const ahead = (this.regs[TARGET >> 2] - this.count) >>> 0 || 1
    this.sleeping = true
    this.deepSleep = this.regs[OPTIONS] === 0
    this.expiry = this.deepSleep && !(this.regs[WAKE_ENABLE >> 2] & WAKE_TIMER) ? Infinity : this.soc.apb + (ahead * APB_HZ) / RTC_HZ
    if (this.deepSleep) this.onDeepSleep()
    this.soc.reschedule()
  }
  readCalibration(value: boolean) {
    if (!value) return this.calib
    const periods = this.calib & 0x3ff
    return this.calib & CALIB_START ? CALIB_READY | Math.round(((periods & ~1) * XTAL_HZ) / RTC_HZ) : 0
  }
  writeCalibration(v: number) {
    this.calib = v
  }
}

const SAR_LAST = 2047
const SAR_PER_VOLT = (2048 * 11) / 12
export function sarWord(volts: number) {
  const code = Math.min(SAR_LAST, Math.max(0, Math.round(volts * SAR_PER_VOLT)))
  const low = Math.ceil(((code & 0xff) * 256) / 279) + (code & 0xff ? 21 : 0)
  return ~((code & 0x700) | Math.min(255, low))
}
