/** STM32L476 RCC (RM0351 §6). Internal oscillators and the main PLL lock immediately. */
import type { LptimProfile } from "../chip"
import { HSI_HZ, LSI_HZ, Rcc, type ClockTree } from "./rcc"
import type { RegDef } from "./regblock"

const REGS: RegDef[] = [
  { name: "CR", offset: 0, reset: 0x63, rw: 0x150d03fd },
  { name: "ICSCR", offset: 0x04 },
  { name: "CFGR", offset: 0x08, rw: 0xfffffff3 },
  { name: "PLLCFGR", offset: 0x0c, reset: 0x1000 },
  { name: "PLLSAI1CFGR", offset: 0x10, reset: 0x1000 },
  { name: "PLLSAI2CFGR", offset: 0x14, reset: 0x1000 },
  { name: "CIER", offset: 0x18 },
  { name: "AHB1RSTR", offset: 0x28 },
  { name: "AHB2RSTR", offset: 0x2c },
  { name: "APB1RSTR1", offset: 0x38 },
  { name: "APB1RSTR2", offset: 0x3c },
  { name: "APB2RSTR", offset: 0x40 },
  { name: "AHB1ENR", offset: 0x48, reset: 0x100 },
  { name: "AHB2ENR", offset: 0x4c },
  { name: "APB1ENR1", offset: 0x58 },
  { name: "APB1ENR2", offset: 0x5c },
  { name: "APB2ENR", offset: 0x60 },
  { name: "CCIPR", offset: 0x88 },
  { name: "BDCR", offset: 0x90 },
  { name: "CSR", offset: 0x94, reset: 0x0c000600, rw: 0x00800f01 },
]

const MSI_HZ = [100e3, 200e3, 400e3, 800e3, 1e6, 2e6, 4e6, 8e6, 16e6, 24e6, 32e6, 48e6]
const SOURCES = ["MSI", "HSI", "HSE", "PLL"] as const
const ON = [1, 1 << 8, 1 << 16, 1 << 24]
const READY = [2, 1 << 10, 1 << 17, 1 << 25]

export class L4Rcc extends Rcc {
  onGate: (bank: number, changed: number, asserted: number) => void = () => {}

  constructor(lptim?: LptimProfile) {
    super(lptim, {}, false, false, false, false, { base: 0x40021000, regs: REGS })
  }

  protected get bdcrIndex() {
    return 0x90 >>> 2
  }

  // An enable register and its reset register are always 0x20 bytes apart.
  gate(bank: number, bit: number) {
    return (this.regs[bank >>> 2] & ~this.regs[(bank - 0x20) >>> 2] & (1 << bit)) !== 0
  }

  apbClockOn(apb: 1 | 2, bit: number) {
    return this.gate(apb === 1 ? 0x58 : 0x60, bit)
  }

  lptimClock(stopped = false, spec = this.lptim) {
    if (!spec) return { hz: 0, enabled: false, operational: false }
    const enabled = this.gate(spec === this.lptim ? 0x58 : 0x5c, spec.enableBit)
    const source = (this.regs[spec.clockSelectOffset >>> 2] >>> spec.clockSelectShift) & 3
    const hz = source === 0 ? this.clocks().pclk1 : source === 1 ? (this.get("CSR") & 2 ? LSI_HZ : 0)
      : source === 2 ? (this.regs[0] & READY[1] ? HSI_HZ : 0) : this.lseHz()
    return { hz: enabled && (!stopped || source === 1 || source === 3) ? hz : 0, enabled, operational: enabled }
  }

  enterStop() {
    // STOPWUCK selects the clock used after Stop, MSI by default.
    const source = this.regs[2] & (1 << 15) ? 1 : 0
    this.regs[0] = (this.regs[0] & ~0x3f030503) | ON[source] | READY[source]
    this.regs[2] = (this.regs[2] & ~15) | (source * 5)
    this.bump()
  }

  rtcHz() {
    const bdcr = this.regs[this.bdcrIndex]
    if (!(bdcr & (1 << 15))) return 0
    const source = (bdcr >>> 8) & 3
    if (source === 2) return this.get("CSR") & 2 ? LSI_HZ : 0
    if (source === 3) return this.hseHz() / 32
    return super.rtcHz()
  }

  kernelHz(field: number, clocks: ClockTree, apb: number, i2c = false) {
    const source = (this.regs[0x88 >>> 2] >>> field) & 3
    if (source === 1) return clocks.sysclk
    if (source === 2) return this.regs[0] & READY[1] ? HSI_HZ : 0
    if (source === 3) return i2c ? 0 : this.lseHz()
    return apb
  }

  adcHz(sysclk: number) {
    const source = (this.regs[0x88 >>> 2] >>> 28) & 3
    if (source === 3) return sysclk
    if (!source || !(this.regs[0] & (1 << (25 + 2 * source)))) return 0
    const cfg = this.regs[3 + source]
    if (!(cfg & (1 << 24))) return 0
    const div = 2 * (1 + ((cfg >>> 25) & 3))
    return this.pllInput() * ((cfg >>> 8) & 127) / div
  }

  private msiHz() {
    const cr = this.regs[0]
    const range = cr & 8 ? (cr >>> 4) & 15 : (this.get("CSR") >>> 8) & 15
    return MSI_HZ[range] ?? 4e6
  }

  pllSource() {
    return (["MSI", "MSI", "HSI", "HSE"] as const)[this.regs[3] & 3]
  }

  private pllInput() {
    const cfg = this.regs[3]
    const src = cfg & 3
    const input = src === 1 ? this.msiHz() : src === 2 ? HSI_HZ : src === 3 ? this.hseHz() : 0
    return input / (1 + ((cfg >>> 4) & 7))
  }

  pllVcoHz() {
    return this.pllInput() * ((this.regs[3] >>> 8) & 127)
  }

  clocks(): ClockTree {
    const cfgr = this.regs[2]
    const source = SOURCES[(cfgr >>> 2) & 3]
    const pllR = 2 * (1 + ((this.regs[3] >>> 25) & 3))
    const hz = source === "MSI" ? this.msiHz() : source === "HSI" ? HSI_HZ : source === "HSE" ? this.hseHz() : this.pllVcoHz() / pllR
    return this.prescale(hz, source, cfgr, 8)
  }

  protected onWrite(d: RegDef, next: number, old: number): number | void {
    switch (d.name) {
      case "CR": {
        // Hardware keeps the running system clock (including the PLL input) enabled.
        const source = (this.regs[2] >>> 2) & 3
        const pll = this.regs[3] & 3
        next |= ON[source]
        if (source === 3) next |= ON[pll - 1]
        if ((next & ON[2]) && !(old & ON[2])) this.hseOnAt = this.now()
        next &= ~(READY[0] | READY[1] | READY[3])
        if (next & ON[0]) next |= READY[0]
        if (next & ON[1]) next |= READY[1]
        if ((next & ON[3]) && pll && (next & READY[pll - 1]) && ((this.regs[3] >>> 8) & 127)) next |= READY[3]
        for (const n of [1, 2]) {
          const enable = 1 << (24 + 2 * n)
          next &= ~(enable << 1)
          if ((next & enable) && pll && (next & READY[pll - 1]) && ((this.regs[3 + n] >>> 8) & 127)) next |= enable << 1
        }
        this.regs[0] = next
        if (old !== next) this.bump()
        return this.onRead(d, next)
      }
      case "CFGR": {
        const sw = next & 3
        const enabled = sw !== 3 || (this.regs[3] & (1 << 24)) !== 0
        if (enabled && (this.regs[0] & READY[sw])) next = (next & ~12) | (sw << 2)
        if (old !== next) this.bump()
        return next
      }
      case "AHB1RSTR": case "AHB2RSTR": case "APB1RSTR1": case "APB1RSTR2": case "APB2RSTR":
      case "AHB1ENR": case "AHB2ENR": case "APB1ENR1": case "APB1ENR2": case "APB2ENR": {
        const reset = d.offset < 0x48
        const bank = d.offset + (reset ? 0x20 : 0)
        this.regs[d.offset >>> 2] = next
        const asserted = reset ? next & ~old : 0
        if (bank === 0x58 || bank === 0x60) this.onApbChange(bank === 0x58 ? 1 : 2, next ^ old, asserted)
        const lpBit = bank === 0x58 ? 1 << 31 : bank === 0x5c ? 1 << 5 : 0
        if ((next ^ old) & lpBit) this.bump()
        this.onGate(bank, next ^ old, asserted)
        return next
      }
      case "CCIPR": case "PLLSAI1CFGR": case "PLLSAI2CFGR":
        if (next !== old) this.bump()
        return next
      case "CSR":
        if ((old ^ next) & 1) this.bump()
        if (next & (1 << 23)) next &= 0x007fffff
        return (next & ~2) | ((next & 1) << 1)
      case "PLLCFGR":
        // The HAL enables PLLREN after lock. Keep the active PLL dividers and source fixed.
        if (this.regs[0] & ON[3]) next = (old & ~0x01110000) | (next & 0x01110000)
        if (next !== old) this.bump()
        return next
      case "BDCR":
        return super.onWrite(d, next, old)
    }
  }
}
