import { XOSC_HZ } from "../soc"

const ROSC_HZ = 11e6
const LPOSC_HZ = 32768
const INITIAL: Record<number, number> = { 0x84: 0xff, 0x94: 0x1ffffff, 0x98: 1, 0x9c: 8, 0xac: -1, 0xb0: 0x7fffffff, 0xb4: -1, 0xb8: 0x7fffffff }
const PLL_LOCKED = 0x80000000 | 0
const GENERATORS = ["gpout0", "gpout1", "gpout2", "gpout3", "ref", "sys", "peri", "hstx", "usb", "adc"] as const
export type ClockName = (typeof GENERATORS)[number]

type Pll = { cs: number; pwr: number; fbdiv: number; prim: number }
const freshPll = (): Pll => ({ cs: 1, pwr: 0x2d, fbdiv: 0, prim: 0x77000 })

/** The oscillators, PLLs and clock generators (RP2350 datasheet §8). */
export class Clocks {
  private readonly ctrl = new Int32Array(GENERATORS.length)
  private readonly div = new Int32Array(GENERATORS.length)
  readonly plls: Record<"sys" | "usb", Pll> = { sys: freshPll(), usb: freshPll() }
  private readonly other = new Map<number, number>()
  xoscOn = false
  /** What stands on XIN and XOUT, Hz; nothing at 0. */
  crystal = XOSC_HZ
  private get xosc() {
    return this.xoscOn ? this.crystal : 0
  }
  onChange: () => void = () => {}
  beforeChange: () => void = () => {}

  constructor() {
    this.reset()
  }
  reset() {
    this.ctrl.fill(0)
    this.ctrl[GENERATORS.indexOf("sys")] = 0x41
    this.div.fill(0x10000)
    this.other.clear()
    this.xoscOn = false
    Object.assign(this.plls.sys, freshPll())
    Object.assign(this.plls.usb, freshPll())
  }
  resetPll(name: "sys" | "usb") {
    this.beforeChange()
    Object.assign(this.plls[name], freshPll())
    this.onChange()
  }
  private locked(name: "sys" | "usb") {
    const p = this.plls[name]
    return !(p.pwr & 0x21) && p.fbdiv > 0 && this.xosc > 0
  }
  private pll(name: "sys" | "usb") {
    const p = this.plls[name]
    if (p.cs & 0x100) return this.xosc
    if (!this.locked(name) || p.pwr & 8) return 0
    return ((this.xosc / (p.cs & 63 || 1)) * p.fbdiv) / (((p.prim >> 16) & 7 || 1) * ((p.prim >> 12) & 7 || 1))
  }
  private source(name: ClockName, aux: number): number {
    const shared: (() => number)[] = [() => this.hz("sys"), () => this.pll("sys"), () => this.pll("usb"), () => ROSC_HZ, () => this.xosc]
    switch (name) {
      case "ref": return [() => this.pll("usb")][aux]?.() ?? 0
      case "sys": return [() => this.pll("sys"), () => this.pll("usb"), () => ROSC_HZ, () => this.xosc][aux]?.() ?? 0
      case "peri": return shared[aux]?.() ?? 0
      case "hstx": return [shared[0], shared[1], shared[2]][aux]?.() ?? 0
      case "usb": case "adc": return [shared[2], shared[1], shared[3], shared[4]][aux]?.() ?? 0
    }
    return [() => this.pll("sys"), () => 0, () => 0, () => this.pll("usb"), () => 0, () => ROSC_HZ, () => this.xosc, () => LPOSC_HZ, () => this.hz("sys"), () => this.hz("usb"), () => this.hz("adc"), () => this.hz("ref"), () => this.hz("peri"), () => this.hz("hstx")][aux]?.() ?? 0
  }
  hz(name: ClockName): number {
    const g = GENERATORS.indexOf(name)
    const c = this.ctrl[g]
    const divider = (this.div[g] >>> 0) / 65536 || 65536
    if (name === "ref") return [ROSC_HZ, this.source("ref", (c >> 5) & 3), this.xosc, LPOSC_HZ][c & 3] / divider
    if (name === "sys") return (c & 1 ? this.source("sys", (c >> 5) & 7) : this.hz("ref")) / divider
    return c & 0x800 ? this.source(name, (c >> 5) & (g < 4 ? 15 : 7)) / divider : 0
  }

  read(offset: number) {
    const g = Math.floor(offset / 12)
    if (g < GENERATORS.length) {
      if (offset % 12 === 0) return this.ctrl[g] | (this.ctrl[g] & 0x800 ? 1 << 28 : 0)
      if (offset % 12 === 4) return this.div[g]
      const name = GENERATORS[g]
      return name === "ref" ? 1 << (this.ctrl[g] & 3) : name === "sys" ? 1 << (this.ctrl[g] & 1) : 1
    }
    if (offset === 0xa4) return 0x10
    if (offset === 0xa8) return this.counted()
    if (offset === 0xbc || offset === 0xc0) return -1
    return this.other.get(offset) ?? INITIAL[offset] ?? 0
  }
  private counted() {
    const source = this.other.get(0xa0) ?? 0
    const hz = [0, this.pll("sys"), this.pll("usb"), ROSC_HZ, ROSC_HZ, this.xosc, 0, 0, this.hz("ref"), this.hz("sys"), this.hz("peri"), this.hz("usb"), this.hz("adc"), this.hz("hstx"), LPOSC_HZ][source] ?? 0
    return Math.round((hz / 1000) * 32)
  }
  write(offset: number, v: number) {
    const g = Math.floor(offset / 12)
    if (g < GENERATORS.length) {
      this.beforeChange()
      if (offset % 12 === 0) this.ctrl[g] = v & 0x00331fff
      else if (offset % 12 === 4) this.div[g] = v
      this.onChange()
    } else this.other.set(offset, v)
  }
  readPll(name: "sys" | "usb", offset: number) {
    const p = this.plls[name]
    return offset === 0 ? p.cs | (this.locked(name) ? PLL_LOCKED : 0) : offset === 4 ? p.pwr : offset === 8 ? p.fbdiv : offset === 12 ? p.prim : 0
  }
  writePll(name: "sys" | "usb", offset: number, v: number) {
    const p = this.plls[name]
    this.beforeChange()
    if (offset === 0) p.cs = v & 0x13f
    else if (offset === 4) p.pwr = v & 0x2d
    else if (offset === 8) p.fbdiv = v & 0xfff
    else if (offset === 12) p.prim = v & 0x77000
    this.onChange()
  }
}
