import { keepBits, RegBlock, type RegDef } from "./regblock"
import type { ChipElectrical, LptimProfile } from "../chip"

export const RCC_BASE = 0x40023800

export const HSI_HZ = 16_000_000
export const LSI_HZ = 32_000

/**
 * What sits on the oscillator pins: a crystal (needs the on-chip amplifier, so no bypass)
 * that oscillates `startup` seconds after being enabled, an external clock (LSE: bypass only), or
 * — for a core run without a circuit — "any": whichever the firmware asks for, at once.
 */
export type ClockSource = { hz: number; kind: "crystal" | "clock" | "any"; startup: number }

/** The bench: 8 MHz and 32.768 kHz at hand in either mode, as tests without a board want. */
export const BENCH_HSE: ClockSource = { hz: 8_000_000, kind: "any", startup: 0 }
export const BENCH_LSE: ClockSource = { hz: 32_768, kind: "any", startup: 0 }

const CR_HSION = 1 << 0
const CR_HSIRDY = 1 << 1
const CR_HSEON = 1 << 16
const CR_HSERDY = 1 << 17
const CR_HSEBYP = 1 << 18
const BDCR_LSEON = 1 << 0
const BDCR_LSERDY = 1 << 1
const BDCR_LSEBYP = 1 << 2
const BDCR_RTCSEL = 3 << 8
const BDCR_BDRST = 1 << 16
const CR_PLLON = 1 << 24
const CR_PLLRDY = 1 << 25
const CR_PLLI2SON = 1 << 26
const CR_PLLI2SRDY = 1 << 27
const CR_PLLSAION = 1 << 28
const CR_PLLSAIRDY = 1 << 29
const PLL_ENABLES = [CR_PLLON, CR_PLLI2SON, CR_PLLSAION]
/** CFGR.I2SSRC: the I²S clock from the external I2S_CKIN pad instead of PLLI2S (RM0090 §6.3.3, §7.3.3). */
const CFGR_I2SSRC = 1 << 23
/** F7 DCKCFGR2.CK48MSEL (RM0385 §5.3.25): PLL48CLK from PLLSAI's P output (1) instead of the main PLL's Q (0). */
const DCKCFGR2_CK48MSEL = 1 << 27

const DCKCFGR2_UNMODELLED: { name: string; shift: number; bits: number; sources: string[] }[] = [
  ...["I2C1", "I2C2", "I2C3", "I2C4"].map((name, i) => ({ name: `${name}SEL`, shift: 16 + 2 * i, bits: 3, sources: ["", "", "", "a reserved value"] })),
  { name: "CECSEL", shift: 26, bits: 1, sources: ["LSE", "HSI / 488"] },
  { name: "SDMMC1SEL", shift: 28, bits: 1, sources: ["PLL48CLK", "SYSCLK"] },
  { name: "SDMMC2SEL", shift: 29, bits: 1, sources: ["PLL48CLK", "SYSCLK"] },
]

const RM0390_KERNELS = [
  { name: "FMPI2C1SEL", shift: 22, bits: 3, sources: ["PCLK1", "SYSCLK", "HSI", "PCLK1"] },
  { name: "CECSEL", shift: 26, bits: 1, sources: ["HSI / 488", "LSE"] },
  { name: "SDIOSEL", shift: 28, bits: 1, sources: ["PLL48CLK", "SYSCLK"] },
  { name: "SPDIFRXSEL", shift: 29, bits: 1, sources: ["PLLR", "PLLI2S P"] },
]

const REGS: RegDef[] = [
  { name: "CR", offset: 0x00, reset: 0x00000083, rw: 0x150dff01 },
  { name: "PLLCFGR", offset: 0x04, reset: 0x24003010, rw: 0x0f437fff },
  { name: "CFGR", offset: 0x08, reset: 0, rw: 0xffffffff & ~0xc },
  { name: "CIR", offset: 0x0c, rw: 0x7f00 },
  { name: "AHB1RSTR", offset: 0x10 },
  { name: "AHB2RSTR", offset: 0x14 },
  { name: "AHB3RSTR", offset: 0x18 },
  { name: "APB1RSTR", offset: 0x20 },
  { name: "APB2RSTR", offset: 0x24 },
  { name: "AHB1ENR", offset: 0x30, reset: 0x00100000 },
  { name: "AHB2ENR", offset: 0x34 },
  { name: "AHB3ENR", offset: 0x38 },
  { name: "APB1ENR", offset: 0x40 },
  { name: "APB2ENR", offset: 0x44 },
  { name: "AHB1LPENR", offset: 0x50, reset: 0x7e6791ff },
  { name: "AHB2LPENR", offset: 0x54, reset: 0x000000f1 },
  { name: "AHB3LPENR", offset: 0x58, reset: 0x00000001 },
  { name: "APB1LPENR", offset: 0x60, reset: 0xf6fec9ff },
  { name: "APB2LPENR", offset: 0x64, reset: 0x04777f33 },
  { name: "BDCR", offset: 0x70 },
  { name: "CSR", offset: 0x74, reset: 0x0e000000, rw: 0x01000001 },
  { name: "SSCGR", offset: 0x80 },
  { name: "PLLI2SCFGR", offset: 0x84, reset: 0x24003000 },
  { name: "PLLSAICFGR", offset: 0x88, reset: 0x24003000 },
  { name: "DCKCFGR", offset: 0x8c },
]

export type ClockTree = {
  sysclk: number
  hclk: number
  pclk1: number
  pclk2: number
  /** Timer kernel clocks (×2 when the APB prescaler is not 1, RM0090 §7.2). */
  timclk1: number
  timclk2: number
  source: "MSI" | "HSI" | "HSE" | "PLL"
}

export class Rcc extends RegBlock {
  /** Bumped whenever something that changes clock rates is written. */
  version = 0
  /** Fired when the clock tree may have changed (the SoC ends its run slice to re-time). */
  onChange: (() => void) | null = null

  raiseIrq: (irq: number) => void = () => {}
  readonly lptim: LptimProfile | undefined
  onGate: (bank: number, changed: number, asserted: number) => void = () => {}
  onClockEnabled: (bank: number, turnedOn: number) => void = () => {}
  onLptimReset: () => void = () => {}
  readonly apbGated: Record<1 | 2, number> = { 1: 0, 2: 0 }
  onApbChange: (apb: 1 | 2, changed: number, asserted: number) => void = () => {}
  /** Clock options the firmware turned on that the model lacks, by name. */
  onUnsupported: (what: string) => void = () => {}

  readonly rm0390: boolean
  readonly pllsai: boolean
  /** F401/F411 (RM0368 Rev 6, RM0383 Rev 4 §6.3.21): no PLLSAI, but DCKCFGR with TIMPRE alone. */
  readonly timpreOnly: boolean
  /** F411 (RM0383 §6.3.20): PLLI2S has its own input divider PLLI2SM[5:0]; the F401 shares PLLCFGR.PLLM (RM0368 §6.3.20, bits 5:0 reserved). */
  readonly plli2sm: boolean
  /**
   * F7 (RM0385 §5.3.25, §5.3.23): the 48 MHz mux DCKCFGR2.CK48MSEL, between the main PLL's Q and
   * PLLSAI's P output (PLLSAICFGR.PLLSAIP). The F42x/F43x have PLLSAI but neither its P output nor
   * the mux: their PLL48CLK is PLLQ (RM0090 §6.2).
   */
  readonly ck48msel: boolean

  sleeping?: () => boolean
  watchdogNeedsLsi: () => boolean = () => false

  constructor(lptim?: LptimProfile, resets: Partial<Record<string, number>> = {}, pllsai = true, timpreOnly = false, plli2sm = false, ck48msel = false, layout?: { base?: number; regs?: RegDef[]; masks?: Record<string, number>; rm0390?: boolean }) {
    const regs = REGS.filter((d) => pllsai || d.name !== "PLLSAICFGR")
      .filter((d) => pllsai || timpreOnly || d.name !== "DCKCFGR")
      .map((d) => (d.name === "DCKCFGR" && timpreOnly ? { ...d, rw: 1 << 24 } : d))
      .map((d) => (d.name === "PLLI2SCFGR" && timpreOnly ? { ...d, rw: plli2sm ? 0x70007fff : 0x70007fc0 } : d))
      .map((d) => (d.name === "CIR" && !pllsai ? { ...d, rw: 0x3f00 } : d))
      .map((d) => (d.name === "CR" && !pllsai ? { ...d, rw: d.rw! & ~CR_PLLSAION } : d))
      .map((d) => (resets[d.name] === undefined ? d : { ...d, reset: resets[d.name] }))
    if (lptim) regs.push({ name: "DCKCFGR2", offset: lptim.clockSelectOffset, rw: 0x1fffffff })
    if (layout?.rm0390) regs.push({ name: "CKGATENR", offset: 0x90 }, { name: "DCKCFGR2", offset: 0x94 })
    const masks = layout?.masks
    const mapped = masks ? regs.map((d) => ({ ...d, rw: masks[d.name] ?? d.rw })) : regs
    super("RCC", layout?.base ?? RCC_BASE, 0x400, layout?.regs ?? mapped)
    this.lptim = lptim
    this.pllsai = pllsai
    this.timpreOnly = timpreOnly
    this.rm0390 = !!layout?.rm0390
    this.plli2sm = plli2sm || this.rm0390
    this.ck48msel = ck48msel || this.rm0390
  }

  outOfReset(bank: number, bit: number) {
    if (this.rm0390 && bank === 0x44 && (bit === 9 || bit === 10)) bit = 8
    return !(this.regs[(bank - 0x20) >>> 2] & (1 << bit))
  }

  gate(bank: number, bit: number) {
    if (this.rm0390 && this.sleeping?.() && !(this.regs[(bank + 0x20) >>> 2] & (1 << bit))) return false
    return (this.regs[bank >>> 2] & (1 << bit)) !== 0 && this.outOfReset(bank, bit)
  }

  apbClockOn(apb: 1 | 2, bit: number): boolean {
    const mask = 1 << bit
    if (!this.rm0390 && this.sleeping?.() && !(this.regs[(apb === 1 ? 0x60 : 0x64) >>> 2] & mask)) return false
    return this.gate(apb === 1 ? 0x40 : 0x44, bit)
  }

  private writeApb(d: RegDef, next: number, old: number) {
    const apb = d.name.startsWith("APB1") ? 1 : 2
    const changed = (next ^ old) >>> 0
    const asserted = d.name.endsWith("RSTR") ? (next & ~old) >>> 0 : 0
    const lptimBit = apb === 1 && this.lptim ? 1 << this.lptim.enableBit : 0
    if (changed & lptimBit) this.bump()
    this.regs[d.offset >>> 2] = next >>> 0
    if (this.rm0390 && d.name.endsWith("ENR")) this.onClockEnabled(d.offset, next & ~old)
    if (asserted & lptimBit) this.onLptimReset()
    this.onGate(apb === 1 ? 0x40 : 0x44, changed, asserted)
    const gated = this.apbGated[apb]
    if (changed & gated) this.onApbChange(apb, changed & gated, asserted & gated)
    return next >>> 0
  }

  kernelHz(field: number, clocks: ClockTree, apb: number, i2c = false) {
    const offset = this.rm0390 && field === 22 ? 0x94 : this.lptim?.clockSelectOffset
    if (offset === undefined) return apb
    const source = (this.regs[offset >>> 2] >>> field) & 3
    if (source === 1) return clocks.sysclk
    if (source === 2) return this.regs[0] & CR_HSIRDY ? HSI_HZ : 0
    if (source === 3 && !i2c && !this.rm0390) return this.lseHz()
    return apb
  }

  lptimClock(stopped = false, spec = this.lptim): { hz: number; enabled: boolean; operational: boolean } {
    if (!spec) return { hz: 0, enabled: false, operational: false }
    const source = (this.regs[spec.clockSelectOffset >>> 2] >>> spec.clockSelectShift) & 3
    const enabled = this.enabled("APB1ENR", spec.enableBit) && !(this.get("APB1RSTR") & (1 << spec.enableBit))
    const hz = source === 0 ? this.clocks().pclk1 : source === 1 ? (this.regs[0x74 >>> 2] & 2 ? LSI_HZ : 0) : source === 2 ? (this.regs[0] & CR_HSIRDY ? HSI_HZ : 0) : this.lseHz()
    return { hz: enabled && (!stopped || source === 1 || source === 3) ? hz : 0, enabled, operational: enabled }
  }

  /** Set before a reset: a power-on clears the backup domain (BDCR), a system reset keeps it. */
  powerOn = true
  resetKind: "power" | "standby" | "system" = "power"
  backupDomainWritable: () => boolean = () => true
  onBackupDomainReset: () => void = () => {}

  /** The oscillator pins as the circuit populates them (null: nothing there). */
  hse: ClockSource | null = BENCH_HSE
  lse: ClockSource | null = BENCH_LSE
  /** Core time in seconds, for the oscillator start-up delays. */
  now: () => number = () => 0
  /** When HSEON / LSEON were last set, for the start-up delay. */
  protected hseOnAt = 0
  protected lseOnAt = 0
  startup?: ChipElectrical["clockStartup"]
  private hsiOffAt = Infinity
  private lsiOffAt = Infinity
  private hseOffAt = Infinity
  private lseOffAt = Infinity
  private hsiReadyAt = Infinity
  private lsiReadyAt = Infinity
  private pllReadyAt = [Infinity, Infinity, Infinity]

  reset() {
    const bdcr = this.regs ? this.regs[this.bdcrIndex] : 0
    const csr = this.resetKind === "system" ? this.get("CSR") : 0
    super.reset()
    if (this.resetKind === "system") this.set("CSR", keepBits(this.get("CSR"), csr, 0xff000000))
    if (!this.powerOn) this.regs[this.bdcrIndex] = bdcr
    // Core time restarts at zero: an LSE that was oscillating keeps going through a system
    // reset; HSE is switched off by every reset and starts over when firmware enables it.
    this.hsiOffAt = this.lsiOffAt = this.hseOffAt = this.lseOffAt = Infinity
    this.hsiReadyAt = this.lsiReadyAt = Infinity
    this.pllReadyAt?.fill(Infinity)
    this.hseOnAt = 0
    this.lseOnAt = !this.powerOn && bdcr & BDCR_LSERDY ? -Infinity : 0
    this.version++
  }

  /** ST leaves a clock without HSEBYP undefined; F1, F3, F4 and F7 boards run on it (docs/errata/README.md). */
  private hseSource(cr = this.regs[0]): ClockSource | null {
    const s = this.hse
    if (!s) return null
    return s.kind === "crystal" && cr & CR_HSEBYP ? null : s
  }
  private lseSource(bdcr = this.regs[this.bdcrIndex]): ClockSource | null {
    const s = this.lse
    if (!s) return null
    return s.kind === "any" || (bdcr & BDCR_LSEBYP ? s.kind === "clock" : s.kind === "crystal") ? s : null
  }
  /** HSE frequency as the clock tree sees it: 0 until it is on and ready. */
  hseHz(): number {
    return this.refreshHse() & CR_HSERDY ? this.hse?.hz ?? 0 : 0
  }
  lseCrystalOn(): boolean {
    return (this.get("BDCR") & (BDCR_LSEON | BDCR_LSEBYP)) === BDCR_LSEON && this.lse !== null && this.lse.kind !== "clock"
  }
  lseHz(): number {
    return this.refreshLse() & BDCR_LSERDY ? this.lse?.hz ?? 0 : 0
  }
  private flagReady(flags: number) {
    const cir = 0x0c >>> 2
    if (this.def(0x0c)?.name !== "CIR") return
    const enabled = flags & (this.regs[cir] >>> 8)
    if (!enabled) return
    this.regs[cir] |= enabled
    this.raiseIrq(5)
  }

  private flagCrReady(rising: number) {
    let flags = rising & CR_HSIRDY ? 1 << 2 : 0
    for (const [i, enable] of PLL_ENABLES.entries()) if (rising & (enable << 1)) flags |= 1 << (4 + i)
    if (flags) this.flagReady(flags)
  }

  private startDelay(source: ClockSource, bypass: number, crystalSeconds = source.startup) {
    return bypass ? source.startup : crystalSeconds
  }

  /** Bring HSERDY up to date with the source and the start-up delay; returns CR. */
  protected refreshHse(): number {
    const cr = this.regs[0]
    const src = this.hseSource(cr)
    if (this.hseOffAt !== Infinity && this.now() < this.hseOffAt && this.hse) return cr
    this.hseOffAt = Infinity
    const ready = (cr & CR_HSEON) !== 0 && src !== null && this.now() >= this.hseOnAt + this.startDelay(src, cr & CR_HSEBYP, this.startup?.hse)
    const v = ready ? cr | CR_HSERDY : cr & ~CR_HSERDY
    if (v !== cr) {
      this.regs[0] = v >>> 0
      if (ready) this.flagReady(1 << 3)
      this.bump()
    }
    return this.regs[0]
  }
  protected refreshLse(): number {
    const i = this.bdcrIndex
    const bdcr = this.regs[i]
    const src = this.lseSource(bdcr)
    if (this.lseOffAt !== Infinity && this.now() < this.lseOffAt && this.lse) return bdcr
    this.lseOffAt = Infinity
    const ready = (bdcr & BDCR_LSEON) !== 0 && src !== null && this.now() >= this.lseOnAt + this.startDelay(src, bdcr & BDCR_LSEBYP, this.startup?.lse)
    const v = ready ? bdcr | BDCR_LSERDY : bdcr & ~BDCR_LSERDY
    if (v !== bdcr) {
      this.regs[i] = v >>> 0
      if (ready) this.flagReady(1 << 1)
      this.bump()
    }
    return this.regs[i]
  }
  settle() {
    const startup = this.startup
    let cr = this.refreshHse()
    this.refreshLse()
    if (!startup) return
    const now = this.now()
    const csr = 0x74 >>> 2
    const oldCsr = this.regs[csr]
    if (now >= this.hsiOffAt) {
      cr &= ~CR_HSIRDY
      this.hsiOffAt = Infinity
    }
    if (now >= this.lsiOffAt) {
      this.regs[csr] &= ~2
      this.lsiOffAt = Infinity
    }
    if (now >= this.lsiReadyAt) {
      this.regs[csr] |= 2
      this.lsiReadyAt = Infinity
    }
    if (now >= this.hsiReadyAt) {
      cr |= CR_HSIRDY
      this.hsiReadyAt = Infinity
    }
    const sourceReady = cr & (this.regs[1] & (1 << 22) ? CR_HSERDY : CR_HSIRDY)
    for (const [i, enable] of PLL_ENABLES.entries()) {
      const ready = enable << 1
      const cfg = this.regs[i === 0 ? 1 : (0x80 >>> 2) + i]
      if (!(cr & enable) || !sourceReady || (this.rm0390 && (!(cfg & 63) || !(cfg & 0x7fc0)))) {
        this.pllReadyAt[i] = Infinity
        cr &= ~ready
      } else if (!(cr & ready)) {
        if (this.pllReadyAt[i] === Infinity) {
          const hz = i === 0 ? this.pllVcoHz() : i === 1 ? this.plli2sVcoHz() : this.pllsaiVcoHz()
          const lock = startup.pll.find(([through]) => hz <= through) ?? startup.pll.at(-1)!
          this.pllReadyAt[i] = now + lock[1]
        }
        if (now >= this.pllReadyAt[i]) {
          cr |= ready
          this.pllReadyAt[i] = Infinity
        }
      }
    }
    const sw = this.regs[2] & 3
    const ready = this.switchReady(sw, cr)
    const cfgr = ready ? ((this.regs[2] & ~12) | (sw << 2)) >>> 0 : this.regs[2]
    if (cr !== this.regs[0] || oldCsr !== this.regs[csr] || cfgr !== this.regs[2]) {
      this.flagCrReady(cr & ~this.regs[0])
      if (this.regs[csr] & ~oldCsr & 2) this.flagReady(1)
      this.regs[0] = cr
      this.regs[2] = cfgr
      this.bump()
    }
  }

  secondsUntilOscillatorReady(): number {
    const cr = this.regs[0]
    const bdcr = this.regs[this.bdcrIndex]
    const hse = cr & CR_HSEON && !(cr & CR_HSERDY) ? this.hseSource(cr) : null
    const lse = bdcr & BDCR_LSEON && !(bdcr & BDCR_LSERDY) ? this.lseSource(bdcr) : null
    const readyAt = Math.min(
      hse ? this.hseOnAt + this.startDelay(hse, cr & CR_HSEBYP, this.startup?.hse) : Infinity,
      lse ? this.lseOnAt + this.startDelay(lse, bdcr & BDCR_LSEBYP, this.startup?.lse) : Infinity,
      this.hsiOffAt, this.hseOffAt, this.lsiOffAt, this.lseOffAt,
    )
    const deadline = this.startup ? Math.min(readyAt, this.hsiReadyAt, this.lsiReadyAt, ...this.pllReadyAt) : readyAt
    return Math.max(0, deadline - this.now())
  }
  clockProblems(): string[] {
    const problems = [this.hseProblem(), this.lseProblem()].filter((problem) => problem !== null)
    if (!this.rm0390) return problems
    const cr = this.regs[0]
    const bypass = !!(cr & CR_HSEBYP)
    if (cr & CR_HSEON && this.hse && (this.hse.hz < (bypass ? 1e6 : 4e6) || this.hse.hz > (bypass ? 50e6 : 26e6)))
      problems.push(bypass ? "HSE bypass requires 1–50 MHz" : "HSE crystal requires 4–26 MHz")
    if ((this.regs[this.bdcrIndex] & 5) === 5 && this.lse && this.lse.hz > 1e6) problems.push("LSE bypass exceeds 1 MHz")
    const source = this.pllSource() === "HSE" ? this.hseHz() : HSI_HZ
    for (const [i, name] of ["PLL", "PLLI2S", "PLLSAI"].entries()) {
      if (!(this.regs[0] & PLL_ENABLES[i]) || !source) continue
      const cfg = this.get(name + "CFGR")
      const m = cfg & 63
      const n = (cfg >>> 6) & 511
      const input = source / m
      const vco = input * n
      const p = vco / (2 + 2 * ((cfg >>> 16) & 3))
      const q = (cfg >>> 24) & 15
      const r = (cfg >>> 28) & 7
      if (m < 2 || input < 1e6 || input > 2e6) problems.push(`${name} input must be 1–2 MHz with M ≥ 2`)
      if (n < 50 || n > 432 || vco < 100e6 || vco > 432e6) problems.push(`${name} requires N = 50–432 and a 100–432 MHz VCO`)
      const limit = i ? 120 : 180
      if (p > limit * 1e6) problems.push(`${name} P exceeds ${limit} MHz`)
      if (q < 2 || (!i && vco / q > 75e6)) problems.push(`${name} Q divider or output outside limits`)
      if (i < 2 && r < 2) problems.push(`${name} R divider must be 2–7`)
      if (i === 1 && r >= 2 && vco / r > 192e6) problems.push("PLLI2S R exceeds 192 MHz")
    }
    return problems
  }
  waitsForClock(): boolean {
    const cr = this.refreshHse()
    const bdcr = this.refreshLse()
    return (!!(cr & CR_HSEON) && !this.hseSource(cr)) || (!!(bdcr & BDCR_LSEON) && !this.lseSource(bdcr))
  }
  flagReset(flags: number) {
    if (this.resetKind === "system") this.set("CSR", this.get("CSR") | flags)
  }
  hseProblem(): string | null {
    const cr = this.refreshHse()
    if (!(cr & CR_HSEON)) return null
    const s = this.hse
    if (!(cr & CR_HSEBYP) && s?.kind === "clock") return "OSC_IN carries an external clock, but HSEBYP is not set: ST does not guarantee the HSE in this mode"
    if (cr & CR_HSERDY) return null
    if (!s) return cr & CR_HSEBYP ? "HSE bypass on: no external clock on OSC_IN" : "HSE on: no crystal on OSC_IN/OSC_OUT"
    if (cr & CR_HSEBYP && s.kind === "crystal") return "HSE bypass on, but OSC_IN/OSC_OUT carry a crystal"
    return null
  }
  lseProblem(): string | null {
    const bdcr = this.regs[this.bdcrIndex]
    if (!(bdcr & BDCR_LSEON) || this.refreshLse() & BDCR_LSERDY) return null
    const s = this.lse
    if (!s) return bdcr & BDCR_LSEBYP ? "LSE bypass on: no external clock on OSC32_IN" : "LSE on: no crystal on OSC32_IN/OSC32_OUT"
    if (bdcr & BDCR_LSEBYP && s.kind === "crystal") return "LSE bypass on, but OSC32_IN/OSC32_OUT carry a crystal"
    if (!(bdcr & BDCR_LSEBYP) && s.kind === "clock") return "LSE in crystal mode, but OSC32_IN carries an external clock (needs LSEBYP)"
    return null
  }

  /** The RTC clock in Hz per BDCR (RTCEN, RTCSEL) and CFGR.RTCPRE; 0 when off. */
  rtcHz(): number {
    const bdcr = this.regs[this.bdcrIndex]
    if (!(bdcr & (1 << 15))) return 0
    switch ((bdcr >>> 8) & 3) {
      case 1:
        return this.lseHz()
      case 2:
        return this.regs[0x74 >>> 2] & (this.startup ? 2 : 1) ? LSI_HZ : 0
      case 3: {
        const pre = (this.regs[2] >>> 16) & 0x1f
        return pre >= 2 ? this.hseHz() / pre : 0
      }
      default:
        return 0
    }
  }
  protected get bdcrIndex() {
    return 0x70 >>> 2
  }

  pllSource(): "MSI" | "HSI" | "HSE" {
    return this.get("PLLCFGR") & (1 << 22) ? "HSE" : "HSI"
  }

  protected bump() {
    this.version++
    this.onChange?.()
  }

  /**
   * Entering Stop or Standby (RM0090 §6.3.1, §6.3.3): HSE and the PLLs are switched off by
   * hardware and HSI becomes the system clock, which is what the core wakes up on.
   */
  enterStop() {
    this.pllReadyAt.fill(Infinity)
    this.hsiOffAt = this.hseOffAt = Infinity
    this.hsiReadyAt = Infinity
    const cr = this.regs[0] & ~(CR_HSEON | CR_HSERDY | CR_PLLON | CR_PLLRDY | CR_PLLI2SON | CR_PLLI2SRDY | CR_PLLSAION | CR_PLLSAIRDY)
    this.regs[0] = (cr | CR_HSION | CR_HSIRDY) >>> 0
    this.regs[2] &= ~0xf
    this.bump()
  }

  protected onRead(d: RegDef, value: number): number {
    if (this.startup && (d.name === "CR" || d.name === "CSR" || d.name === "CFGR")) {
      this.settle()
      return this.regs[d.offset >>> 2]
    }
    if (d.name === "CR") return this.refreshHse()
    if (d.name === "BDCR") return this.refreshLse()
    return value
  }

  private switchReady(sw: number, cr: number) {
    if (sw < 2) {
      const enable = sw === 0 ? CR_HSION : CR_HSEON
      return (!this.rm0390 || !!(cr & enable)) && !!(cr & (enable << 1))
    }
    if (sw === 3 && (!this.rm0390 || ((this.regs[1] >>> 28) & 7) < 2)) return false
    return !!(cr & CR_PLLRDY)
  }

  write(offset: number, value: number, size: 1 | 2 | 4) {
    if (this.rm0390 && size === 1 && [4, 0x84, 0x88].includes(offset & ~3)) {
      const shift = (offset & 3) * 8
      value = keepBits(value, this.regs[offset >>> 2] >>> shift, 0x7fc0 >>> shift)
    }
    super.write(offset, value, size)
  }

  private protectedClockBits(name: string) {
    const cr = this.regs[0]
    const main = cr & CR_PLLON
    const i2s = cr & CR_PLLI2SON
    const sai = cr & CR_PLLSAION
    switch (name) {
      case "PLLCFGR": return main ? -1 : i2s || sai ? 1 << 22 : 0
      case "PLLI2SCFGR": return i2s ? -1 : 0
      case "PLLSAICFGR": return sai ? -1 : 0
      case "SSCGR": return main ? -1 : 0
      case "DCKCFGR":
        return (i2s ? 0x1f : 0) | (sai ? 0x1f00 : 0) | (i2s || sai ? 0x300000 : 0) | (main || i2s || sai ? 0x1ec00000 : 0)
      default: return 0
    }
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (this.rm0390) next = keepBits(next, old, this.protectedClockBits(d.name)) >>> 0
    switch (d.name) {
      case "CR": {
        const sws = (this.regs[2] >>> 2) & 3
        const pllSystem = sws === 2 || (this.rm0390 && sws === 3)
        const oscillator = sws === 1 || (pllSystem && this.pllSource() === "HSE") ? CR_HSEON : CR_HSION
        const protectedBits = oscillator | (pllSystem ? CR_PLLON : 0) | (old & CR_HSEON ? CR_HSEBYP : 0)
        let v = keepBits(next, old, protectedBits) & ~CR_HSERDY
        if (v & CR_HSEON && !(old & CR_HSEON)) this.hseOnAt = this.now()
        if (this.rm0390) {
          if (v & CR_HSEON) this.hseOffAt = Infinity
          else if (old & CR_HSEON && old & CR_HSERDY && this.hse) this.hseOffAt = this.now() + 6 / this.hse.hz
          if (v & CR_HSION) this.hsiOffAt = Infinity
          else if (old & CR_HSION && old & CR_HSIRDY) this.hsiOffAt = this.now() + 6 / HSI_HZ
          if (v & ~old & (1 << 19)) this.onUnsupported("RCC clock security system")
        }
        if (v & CR_HSEON || this.hseOffAt !== Infinity) v |= old & CR_HSERDY
        if (this.startup) {
          if (!(v & CR_HSION)) {
            if (this.hsiOffAt === Infinity) v &= ~CR_HSIRDY
            this.hsiReadyAt = Infinity
          } else if (!(old & CR_HSION)) this.hsiReadyAt = this.now() + this.startup.hsi
        } else {
          v &= ~(CR_HSIRDY | CR_PLLRDY | CR_PLLI2SRDY | CR_PLLSAIRDY)
          if (v & CR_HSION) v |= CR_HSIRDY
          const pllSrcReady = this.regs[1] & (1 << 22) ? (v & CR_HSERDY) !== 0 : (v & CR_HSIRDY) !== 0
          if (v & CR_PLLON && pllSrcReady) v |= CR_PLLRDY
          if (v & CR_PLLI2SON) v |= CR_PLLI2SRDY
          if (v & CR_PLLSAION) v |= CR_PLLSAIRDY
        }
        // HSICAL reads back as a plausible calibration value.
        if (d.rw! & 0xff00) v = (v & ~0xff00) | 0x1000
        this.regs[0] = v >>> 0
        if (v !== old) this.bump()
        if (this.startup) this.settle()
        else this.flagCrReady(v & ~old)
        return this.refreshHse()
      }
      case "CIR":
        return next & ~((written >>> 16) & 0xff)
      case "CFGR": {
        // SWS mirrors SW when the selected source is ready.
        const sw = next & 3
        const cr = this.refreshHse()
        const ready = this.switchReady(sw, cr)
        const sws = ready ? sw : (old >>> 2) & 3
        const v = ((next & ~0xc) | (sws << 2)) >>> 0
        if (v & CFGR_I2SSRC && !(old & CFGR_I2SSRC)) this.onUnsupported("I2S clock from I2S_CKIN (RCC_CFGR.I2SSRC = 1)")
        if (this.rm0390 && (v ^ old) & 0xff600000) this.onUnsupported("RCC MCO clock output")
        if (v !== old) this.bump()
        return v
      }
      case "DCKCFGR2":
        if (this.ck48msel)
          for (const f of this.rm0390 ? RM0390_KERNELS : DCKCFGR2_UNMODELLED) {
            const v = (next >>> f.shift) & f.bits
            if (v && f.sources[v] && v !== ((old >>> f.shift) & f.bits)) this.onUnsupported(`${f.name.slice(0, -3)} kernel clock from ${f.sources[v]} (RCC_DCKCFGR2.${f.name} = ${v})`)
          }
        if (next !== old) this.bump()
        return
      case "PLLCFGR":
      case "PLLI2SCFGR":
      case "PLLSAICFGR":
      case "DCKCFGR":
        if (this.rm0390 && d.name === "DCKCFGR") {
          for (const shift of [25, 27]) if (((next >>> shift) & 3) === 1 && (next ^ old) & (3 << shift)) this.onUnsupported("I2S clock from I2S_CKIN")
          if ((next ^ old) & 0xf01f1f) this.onUnsupported("SAI kernel clocks")
        }
        if (next !== old) this.bump()
        return next
      case "SSCGR":
        if (this.rm0390 && next & ~old & (1 << 31)) this.onUnsupported("PLL spread spectrum modulation")
        return next
      case "CKGATENR":
        if (next & ~old) this.onUnsupported("RCC internal clock gating power")
        return next
      case "AHB1ENR":
      case "AHB2ENR":
      case "AHB2RSTR":
        if (this.rm0390) {
          this.regs[d.offset >>> 2] = next
          if (d.name !== "AHB2RSTR") this.onClockEnabled(d.offset, next & ~old)
          this.onGate(d.name === "AHB1ENR" ? 0x30 : 0x34, next ^ old, d.name === "AHB2RSTR" ? next & ~old : 0)
        }
        return
      case "AHB1RSTR":
        this.regs[d.offset >>> 2] = next
        this.onGate(0x30, next ^ old, next & ~old)
        return
      case "AHB1LPENR":
      case "AHB2LPENR":
      case "APB1LPENR":
      case "APB2LPENR":
        if (this.rm0390 && this.sleeping?.()) {
          this.regs[d.offset >>> 2] = next
          this.onGate(d.offset - 0x20, next ^ old, 0)
          if (d.offset >= 0x60) this.onApbChange(d.offset === 0x60 ? 1 : 2, next ^ old, 0)
        }
        return
      case "APB1ENR":
      case "APB2ENR":
      case "APB1RSTR":
      case "APB2RSTR":
        return this.writeApb(d, next, old)
      case "CSR":
        {
          let v = next & ~2
          const watchdog = this.watchdogNeedsLsi()
          if (watchdog && !this.rm0390) v |= 1
          const lsiOn = !!(v & 1) || watchdog
          const lsiWasOn = !!(old & 1) || this.lsiReadyAt !== Infinity || (watchdog && !!(old & 2))
          if (this.rm0390) {
            if (lsiOn) this.lsiOffAt = Infinity
            else if (old & 2 && this.lsiOffAt === Infinity) this.lsiOffAt = this.now() + 3 / LSI_HZ
            if (this.lsiOffAt !== Infinity) v |= old & 2
          }
          if (!this.startup) {
            if (lsiOn) v |= 2
          } else if (!lsiOn) this.lsiReadyAt = Infinity
          else if (!lsiWasOn) this.lsiReadyAt = this.now() + this.startup.lsi
          else v |= old & 2
          if (v & ~old & 2) this.flagReady(1)
          if (v & (1 << 24)) v &= 0x00ffffff
          if ((v & 1) !== (old & 1) || (this.rm0390 && watchdog && !lsiWasOn)) this.bump()
          return v >>> 0
        }
      case "BDCR": {
        // LSE starts its crystal when switched on (`refreshLse` brings LSERDY); BDRST clears
        // the domain (and reads back until cleared).
        if (!this.backupDomainWritable()) return old
        let v = next & ~BDCR_LSERDY
        if (old & BDCR_RTCSEL) v = keepBits(v, old, BDCR_RTCSEL)
        if (v & BDCR_LSEON && !(old & BDCR_LSEON)) this.lseOnAt = this.now()
        if (this.rm0390) {
          if (old & BDCR_LSEON) v = keepBits(v, old, 12)
          if (v & (BDCR_LSEON | BDCR_BDRST)) this.lseOffAt = Infinity
          else if ((old & 3) === 3 && this.lse) this.lseOffAt = this.now() + 6 / this.lse.hz
        }
        if (v & BDCR_LSEON || this.lseOffAt !== Infinity) v |= old & BDCR_LSERDY
        if (v & BDCR_BDRST) {
          v = BDCR_BDRST
          if (!(old & BDCR_BDRST)) this.onBackupDomainReset()
        }
        this.regs[this.bdcrIndex] = v >>> 0
        if (v !== old) this.bump()
        return this.refreshLse()
      }
    }
  }

  /** Whether a peripheral clock enable bit is set (bus register name + bit). */
  enabled(reg: "AHB1ENR" | "AHB2ENR" | "AHB3ENR" | "APB1ENR" | "APB2ENR", bit: number): boolean {
    return (this.get(reg) & (1 << bit)) !== 0
  }

  pllVcoHz(): number {
    const cfg = this.regs[1]
    const m = cfg & 0x3f
    const src = cfg & (1 << 22) ? this.hseHz() : HSI_HZ
    return m === 0 ? 0 : (src / m) * ((cfg >>> 6) & 0x1ff)
  }

  plli2sVcoHz(): number {
    const cfg = this.regs[1]
    const i2s = this.regs[0x84 >>> 2]
    const m = this.plli2sm ? i2s & 0x3f : cfg & 0x3f
    const src = cfg & (1 << 22) ? this.hseHz() : HSI_HZ
    return m === 0 ? 0 : (src / m) * ((i2s >>> 6) & 0x1ff)
  }

  pllOutput(): { p: number; q: number } {
    const cfg = this.get("PLLCFGR")
    const m = cfg & 0x3f
    const n = (cfg >>> 6) & 0x1ff
    const p = (((cfg >>> 16) & 3) + 1) * 2
    const q = (cfg >>> 24) & 0xf
    const src = cfg & (1 << 22) ? this.hseHz() : HSI_HZ
    if (m === 0 || (!this.rm0390 && q === 0)) return { p: 0, q: 0 }
    const vco = (src / m) * n
    return { p: vco / p, q: q ? vco / q : 0 }
  }

  /**
   * Where PLL48CLK comes from: the main PLL's Q output, or on the F7 PLLSAI's P output while
   * DCKCFGR2.CK48MSEL is set (RM0385 §5.3.25, Figure 13 "Clock tree"). Null on a chip without the
   * mux, whose only source is PLLQ (RM0090 §6.2).
   */
  pll48Source(): "PLLQ" | "PLLSAI P" | null {
    if (!this.ck48msel) return null
    return this.get("DCKCFGR2") & DCKCFGR2_CK48MSEL ? "PLLSAI P" : "PLLQ"
  }

  /**
   * PLL48CLK, the USB OTG FS / SDIO / RNG clock, which must be 48 MHz for USB: the main PLL's Q
   * output while the PLL is locked (RM0090 §6.2: f(VCO) / PLLQ), or on the F7 with CK48MSEL set
   * PLLSAI's P output while PLLSAI is locked: f(PLLSAI VCO) / PLLSAIP, PLLSAIP being 2, 4, 6 or 8
   * (RM0385 §5.3.23, §5.3.25).
   */
  pll48Hz(): number {
    if (this.pll48Source() === "PLLSAI P") {
      if (!(this.regs[0] & CR_PLLSAIRDY)) return 0
      const p = (((this.get("PLLSAICFGR") >>> 16) & 3) + 1) * 2
      return this.pllsaiVcoHz() / p
    }
    if (!(this.regs[0] & CR_PLLRDY)) return 0
    return this.pllOutput().q
  }

  pllsaiVcoHz(): number {
    const cfg = this.get("PLLCFGR")
    const m = (this.rm0390 ? this.get("PLLSAICFGR") : cfg) & 0x3f
    const src = cfg & (1 << 22) ? this.hseHz() : HSI_HZ
    return m === 0 ? 0 : (src / m) * ((this.get("PLLSAICFGR") >>> 6) & 0x1ff)
  }

  /**
   * LCD-TFT pixel clock: PLLSAI's R output through DCKCFGR's PLLSAIDIVR (RM0090 §6.3.24,
   * RM0385 §5.3.24). Zero while PLLSAI is off or the LTDC has no clock (APB2ENR.LTDCEN).
   */
  ltdcHz(): number {
    if (!this.pllsai || !(this.regs[0] & CR_PLLSAION)) return 0
    if (!(this.get("APB2ENR") & (1 << 26))) return 0
    const r = (this.get("PLLSAICFGR") >>> 28) & 7
    const divr = 2 ** (((this.get("DCKCFGR") >>> 16) & 3) + 1)
    if (r === 0) return 0
    return this.pllsaiVcoHz() / r / divr
  }

  i2sHz(apb: 1 | 2 = 1): number | null {
    if (this.rm0390) {
      const source = (this.get("DCKCFGR") >>> (apb === 1 ? 25 : 27)) & 3
      if (source === 1) return null
      if (source === 2) return this.pllRHz()
      if (source === 3) return this.pllSource() === "HSE" ? this.hseHz() : this.regs[0] & CR_HSIRDY ? HSI_HZ : 0
    }
    if (this.regs[2] & CFGR_I2SSRC) return null
    if (!(this.regs[0] & CR_PLLI2SRDY)) return 0
    const cfg = this.get("PLLCFGR")
    const i2s = this.get("PLLI2SCFGR")
    const m = this.plli2sm ? i2s & 0x3f : cfg & 0x3f
    const src = cfg & (1 << 22) ? this.hseHz() : HSI_HZ
    const n = (i2s >>> 6) & 0x1ff
    const r = (i2s >>> 28) & 7
    if (m === 0 || r < 2) return 0
    return ((src / m) * n) / r
  }

  private pllRHz() {
    const r = (this.regs[1] >>> 28) & 7
    return r >= 2 && this.regs[0] & CR_PLLRDY ? this.pllVcoHz() / r : 0
  }

  clocks(): ClockTree {
    const cfgr = this.get("CFGR")
    const sws = (cfgr >>> 2) & 3
    let sysclk: number
    let source: ClockTree["source"]
    if (sws === 1) {
      sysclk = this.hseHz()
      source = "HSE"
    } else if (sws === 2 || (this.rm0390 && sws === 3)) {
      sysclk = sws === 3 ? this.pllRHz() : this.pllOutput().p
      source = "PLL"
    } else {
      sysclk = HSI_HZ
      source = "HSI"
    }
    const timpre = (this.pllsai || this.timpreOnly) && (this.get("DCKCFGR") & (1 << 24)) !== 0
    return this.prescale(sysclk, source, cfgr, 10, timpre)
  }

  protected prescale(sysclk: number, source: ClockTree["source"], cfgr: number, apbShift: number, timpre = false): ClockTree {
    const hpre = (cfgr >>> 4) & 0xf
    const ahbDiv = hpre < 8 ? 1 : 2 ** (hpre - 7 + (hpre >= 12 ? 1 : 0))
    const hclk = sysclk / ahbDiv
    const apbDiv = (v: number) => (v < 4 ? 1 : 2 ** (v - 3))
    const ppre1 = apbDiv((cfgr >>> apbShift) & 7)
    const ppre2 = apbDiv((cfgr >>> (apbShift + 3)) & 7)
    const timclk = (pclk: number, div: number) => (timpre ? (div <= 4 ? hclk : pclk * 4) : div === 1 ? pclk : pclk * 2)
    return {
      sysclk,
      hclk,
      pclk1: hclk / ppre1,
      pclk2: hclk / ppre2,
      timclk1: timclk(hclk / ppre1, ppre1),
      timclk2: timclk(hclk / ppre2, ppre2),
      source,
    }
  }
}
