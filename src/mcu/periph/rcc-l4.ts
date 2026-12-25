import type { LptimProfile } from "../chip"
import { HSI_HZ, LSI_HZ, Rcc, type ClockTree } from "./rcc"
import type { RegDef } from "./regblock"

const smenr = (name: string, offset: number, implemented: number, reset = implemented): RegDef => ({ name, offset, reset, rw: implemented })

const REGS: RegDef[] = [
  { name: "CR", offset: 0x00, reset: 0x63, rw: 0x150d0bfd },
  { name: "ICSCR", offset: 0x04, reset: 0x10000000, rw: 0x1f00ff00 },
  { name: "CFGR", offset: 0x08, rw: 0x7700bff3 },
  { name: "PLLCFGR", offset: 0x0c, reset: 0x1000, rw: 0x07737f73 },
  { name: "PLLSAI1CFGR", offset: 0x10, reset: 0x1000, rw: 0x07737f00 },
  { name: "PLLSAI2CFGR", offset: 0x14, reset: 0x1000, rw: 0x07037f00 },
  { name: "CIER", offset: 0x18, rw: 0x2ff },
  { name: "CIFR", offset: 0x1c, rw: 0 },
  { name: "CICR", offset: 0x20, rw: 0 },
  { name: "AHB1RSTR", offset: 0x28, rw: 0x00011103 },
  { name: "AHB2RSTR", offset: 0x2c, rw: 0x000430ff },
  { name: "AHB3RSTR", offset: 0x30, rw: 0x101 },
  { name: "APB1RSTR1", offset: 0x38, rw: 0xf2fec23f },
  { name: "APB1RSTR2", offset: 0x3c, rw: 0x25 },
  { name: "APB2RSTR", offset: 0x40, rw: 0x01677c01 },
  { name: "AHB1ENR", offset: 0x48, reset: 0x100, rw: 0x00011103 },
  { name: "AHB2ENR", offset: 0x4c, rw: 0x000430ff },
  { name: "AHB3ENR", offset: 0x50, rw: 0x101 },
  { name: "APB1ENR1", offset: 0x58, rw: 0xf2feca3f },
  { name: "APB1ENR2", offset: 0x5c, rw: 0x25 },
  { name: "APB2ENR", offset: 0x60, rw: 0x01677c81 },
  smenr("AHB1SMENR", 0x68, 0x00011303),
  smenr("AHB2SMENR", 0x6c, 0x000432ff, 0x000532ff),
  smenr("AHB3SMENR", 0x70, 0x101),
  smenr("APB1SMENR1", 0x78, 0xf2feca3f),
  smenr("APB1SMENR2", 0x7c, 0x25),
  smenr("APB2SMENR", 0x80, 0x01677c01),
  { name: "CCIPR", offset: 0x88 },
  { name: "BDCR", offset: 0x90, rw: 0x0301833d },
  { name: "CSR", offset: 0x94, reset: 0x0c000600, rw: 0x00800f01 },
]

const CR = 0x00 >>> 2
const CFGR = 0x08 >>> 2
const PLLCFGR = 0x0c >>> 2
const CIER = 0x18 >>> 2
const CIFR = 0x1c >>> 2
const CCIPR = 0x88 >>> 2
const BDCR = 0x90 >>> 2
const CSR = 0x94 >>> 2

const CLOCKS = {
  MSI: { on: 1 << 0, ready: 1 << 1 },
  HSI: { on: 1 << 8, ready: 1 << 10 },
  HSE: { on: 1 << 16, ready: 1 << 17 },
  PLL: { on: 1 << 24, ready: 1 << 25 },
}
const SYSTEM_CLOCKS = ["MSI", "HSI", "HSE", "PLL"] as const
const PLL_SOURCES = [null, "MSI", "HSI", "HSE"] as const
const PLLS = [
  { name: "PLL", config: PLLCFGR, on: 1 << 24, ready: 1 << 25 },
  { name: "PLLSAI1", config: 0x10 >>> 2, on: 1 << 26, ready: 1 << 27 },
  { name: "PLLSAI2", config: 0x14 >>> 2, on: 1 << 28, ready: 1 << 29 },
]
const ANY_PLL_ON = PLLS.reduce((bits, pll) => bits | pll.on, 0)
const PLLN_MIN = 8
const PLLN_MAX = 86
const PLL_INPUT_BITS = 0x73
const PLL_DIVIDER_BITS = 0x06627f00
const PLLREN = 1 << 24

const CR_MSIPLLEN = 1 << 2
const CR_MSIRGSEL = 1 << 3
const CR_MSIRANGE = 0xf << 4
const CR_HSIKERON = 1 << 9
const CR_HSIASFS = 1 << 11
const CR_HSEBYP = 1 << 18
const CR_CSSON = 1 << 19
const CFGR_STOPWUCK = 1 << 15
const CFGR_MCOSEL = 7 << 24
const BDCR_LSEON = 1 << 0
const BDCR_LSERDY = 1 << 1
const BDCR_LSEDRV = 3 << 3
const BDCR_LSECSSON = 1 << 5
const BDCR_RTCSEL = 3 << 8
const BDCR_RTCEN = 1 << 15
const BDCR_BDRST = 1 << 16
const BDCR_LSCOEN = 1 << 24
const BDCR_LSCOSEL = 1 << 25
const CSR_LSION = 1 << 0
const CSR_LSIRDY = 1 << 1
const CSR_MSISRANGE = 0xf << 8
const CSR_RMVF = 1 << 23
const CSR_RESET_FLAGS = 0xff000000
const APB1ENR1_WWDGEN = 1 << 11
const APB2ENR_FWEN = 1 << 7
const DEFAULT_HSITRIM = 0x10000000

const RCC_IRQ = 5
const RATE_REGISTERS = ["CR", "CFGR", "PLLCFGR", "PLLSAI1CFGR", "PLLSAI2CFGR", "CCIPR", "BDCR", "CSR"]
const LPTIM_ENABLE_BITS: Record<number, number> = { 0x58: 1 << 31, 0x5c: 1 << 5 }

const MSI_RANGES_HZ = [100e3, 200e3, 400e3, 800e3, 1e6, 2e6, 4e6, 8e6, 16e6, 24e6, 32e6, 48e6]
// The LSE multiples that give the PLL-mode frequencies of DS10198 Rev 11 Table 60.
const MSI_LSE_MULTIPLES = [3, 6, 12, 24, 31, 61, 122, 244, 488, 732, 977, 1465]
const MSISRANGE_MIN = 4
const MSISRANGE_MAX = 7

const keep = (next: number, old: number, bits: number) => (next & ~bits) | (old & bits)

export class L4Rcc extends Rcc {
  onGate: (bank: number, changed: number, asserted: number) => void = () => {}
  raiseIrq: (irq: number) => void = () => {}
  watchdogNeedsLsi: () => boolean = () => false
  private wasReady = 0

  constructor(lptim?: LptimProfile) {
    super(lptim, {}, false, false, false, false, { base: 0x40021000, regs: REGS })
    this.wasReady = this.readyInterruptBits()
  }

  protected get bdcrIndex() {
    return BDCR
  }

  reset() {
    const cr = this.regs?.[CR] ?? 0
    const csr = this.regs?.[CSR] ?? 0
    super.reset()
    if (this.resetKind !== undefined && this.resetKind !== "power") {
      this.regs[CR] |= cr & CR_HSEBYP
      if (this.resetKind === "standby") this.regs[CSR] = keep(this.regs[CSR], csr, CSR_MSISRANGE)
      else this.regs[CSR] = keep(this.regs[CSR], csr, CSR_RESET_FLAGS)
    }
    this.wasReady = this.readyInterruptBits()
  }

  flagReset(flags: number) {
    if (this.resetKind === "system") this.regs[CSR] |= flags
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
    const hz = source === 0 ? this.clocks().pclk1 : source === 1 ? this.lsiHz() : source === 2 ? this.hsiHz() : this.lseHz()
    return { hz: enabled && (!stopped || source === 1 || source === 3) ? hz : 0, enabled, operational: enabled }
  }

  enterStop() {
    const wakeOnHsi = (this.regs[CFGR] & CFGR_STOPWUCK) !== 0
    const cr = this.regs[CR]
    const oscillators = [...Object.values(CLOCKS), ...PLLS].reduce((bits, c) => bits | c.on | c.ready, 0)
    const wakeUpClocks = wakeOnHsi ? CLOCKS.HSI.on : CLOCKS.MSI.on | (cr & CR_HSIASFS ? CLOCKS.HSI.on : 0)
    this.regs[CR] = (cr & ~oscillators) | wakeUpClocks
    this.regs[CFGR] = (this.regs[CFGR] & ~0xf) | (wakeOnHsi ? 5 : 0)
    this.wasReady = ~0
    this.settle()
    this.bump()
  }

  // --- clock rates ---------------------------------------------------------------------------

  private hsiHz() {
    return this.regs[CR] & CLOCKS.HSI.ready ? HSI_HZ : 0
  }

  private lsiHz() {
    return this.lsiOn() ? LSI_HZ : 0
  }

  private lsiOn() {
    const bdcr = this.regs[BDCR]
    const rtcOnLsi = (bdcr & BDCR_RTCEN) !== 0 && (bdcr & BDCR_RTCSEL) === 2 << 8
    return (this.regs[CSR] & CSR_LSION) !== 0 || rtcOnLsi || (bdcr & BDCR_LSECSSON) !== 0 || this.watchdogNeedsLsi()
  }

  private msiHz() {
    const cr = this.regs[CR]
    const range = cr & CR_MSIRGSEL ? (cr & CR_MSIRANGE) >>> 4 : (this.regs[CSR] & CSR_MSISRANGE) >>> 8
    return cr & CR_MSIPLLEN ? this.lseHz() * MSI_LSE_MULTIPLES[range] : MSI_RANGES_HZ[range]
  }

  pllSource() {
    return PLL_SOURCES[this.regs[PLLCFGR] & 3] ?? "MSI"
  }

  private pllInputReady() {
    const source = PLL_SOURCES[this.regs[PLLCFGR] & 3]
    return source !== null && (this.regs[CR] & CLOCKS[source].ready) !== 0
  }

  private pllInputHz() {
    const source = PLL_SOURCES[this.regs[PLLCFGR] & 3]
    const hz = source === "MSI" ? this.msiHz() : source === "HSI" ? HSI_HZ : source === "HSE" ? this.hseHz() : 0
    return hz / (1 + ((this.regs[PLLCFGR] >>> 4) & 7))
  }

  private outputR(pll: (typeof PLLS)[number]) {
    const config = this.regs[pll.config]
    if (!(this.regs[CR] & pll.ready) || !(config & PLLREN)) return 0
    return (this.pllInputHz() * ((config >>> 8) & 127)) / (2 * (1 + ((config >>> 25) & 3)))
  }

  pllVcoHz() {
    return this.pllInputHz() * ((this.regs[PLLCFGR] >>> 8) & 127)
  }

  i2sHz() {
    return 0
  }

  rtcHz() {
    const bdcr = this.regs[BDCR]
    if (!(bdcr & BDCR_RTCEN)) return 0
    return [0, this.lseHz(), LSI_HZ, this.hseHz() / 32][(bdcr & BDCR_RTCSEL) >>> 8]
  }

  kernelHz(field: number, clocks: ClockTree, apb: number, i2c = false) {
    const source = (this.regs[CCIPR] >>> field) & 3
    if (source === 1) return clocks.sysclk
    if (source === 2) return this.hsiHz()
    if (source === 3) return i2c ? 0 : this.lseHz()
    return apb
  }

  adcHz(sysclk: number) {
    const source = (this.regs[CCIPR] >>> 28) & 3
    return source === 3 ? sysclk : source === 0 ? 0 : this.outputR(PLLS[source])
  }

  clocks(): ClockTree {
    this.settle()
    const cfgr = this.regs[CFGR]
    const source = SYSTEM_CLOCKS[(cfgr >>> 2) & 3]
    const hz = source === "MSI" ? this.msiHz() : source === "HSI" ? HSI_HZ : source === "HSE" ? this.hseHz() : this.outputR(PLLS[0])
    return this.prescale(hz, source, cfgr, 8)
  }

  // --- readiness -----------------------------------------------------------------------------

  clockProblems(): string[] {
    const cr = this.regs[CR]
    const unlocked = PLLS.filter((pll) => cr & pll.on && !(cr & pll.ready)).map((pll) => {
      const source = PLL_SOURCES[this.regs[PLLCFGR] & 3]
      if (source === null) return `${pll.name} on without an input clock (PLLSRC = 0)`
      if (!this.pllInputReady()) return `${pll.name} on, but its input ${source === "HSI" ? "HSI16" : source} is not ready`
      return `${pll.name} on, but its N = ${(this.regs[pll.config] >>> 8) & 127} is outside ${PLLN_MIN}–${PLLN_MAX}`
    })
    return [...super.clockProblems(), ...unlocked]
  }

  settle() {
    const crBefore = this.regs[CR]
    const cfgrBefore = this.regs[CFGR]
    this.refreshHse()
    this.refreshLse()
    for (const { on, ready } of [CLOCKS.MSI, CLOCKS.HSI]) this.markReady(ready, (this.regs[CR] & on) !== 0)
    for (const pll of PLLS) {
      const n = (this.regs[pll.config] >>> 8) & 127
      this.markReady(pll.ready, (this.regs[CR] & pll.on) !== 0 && this.pllInputReady() && n >= PLLN_MIN && n <= PLLN_MAX)
    }
    const wanted = this.regs[CFGR] & 3
    const pllOutputOff = SYSTEM_CLOCKS[wanted] === "PLL" && !(this.regs[PLLCFGR] & PLLREN)
    if (this.regs[CR] & CLOCKS[SYSTEM_CLOCKS[wanted]].ready && !pllOutputOff) this.regs[CFGR] = (this.regs[CFGR] & ~0xc) | (wanted << 2)
    this.regs[CSR] = this.lsiOn() ? this.regs[CSR] | CSR_LSIRDY : this.regs[CSR] & ~CSR_LSIRDY
    this.flagReadyClocks()
    if (this.regs[CR] !== crBefore || this.regs[CFGR] !== cfgrBefore) this.bump()
  }

  private markReady(bit: number, ready: boolean) {
    this.regs[CR] = ready ? this.regs[CR] | bit : this.regs[CR] & ~bit
  }

  private readyInterruptBits() {
    const cr = this.regs[CR]
    const inFlagOrder = [this.regs[CSR] & CSR_LSIRDY, this.regs[BDCR] & BDCR_LSERDY, ...[CLOCKS.MSI, CLOCKS.HSI, CLOCKS.HSE, ...PLLS].map((c) => cr & c.ready)]
    return inFlagOrder.reduce((bits, ready, i) => (ready ? bits | (1 << i) : bits), 0)
  }

  private flagReadyClocks() {
    const ready = this.readyInterruptBits()
    const flagged = ready & ~this.wasReady & this.regs[CIER]
    this.wasReady = ready
    if (!flagged) return
    this.regs[CIFR] |= flagged
    this.raiseIrq(RCC_IRQ)
  }

  // --- registers -----------------------------------------------------------------------------

  protected onRead(d: RegDef) {
    this.settle()
    return this.regs[d.offset >>> 2]
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    const i = d.offset >>> 2
    this.regs[i] = this.accept(d, next, old, written)
    if (RATE_REGISTERS.includes(d.name) && this.regs[i] !== old) this.bump()
    this.settle()
    return this.regs[i]
  }

  private accept(d: RegDef, next: number, old: number, written: number): number {
    const turnedOn = next & ~old
    switch (d.name) {
      case "CR":
        return this.acceptCr(next, old)
      case "ICSCR":
        if ((next ^ old) & 0x1f000000 && (next & 0x1f000000) !== DEFAULT_HSITRIM) this.onUnsupported("HSI16 trimming (RCC_ICSCR.HSITRIM)")
        if ((next ^ old) & 0xff00 && next & 0xff00) this.onUnsupported("MSI trimming (RCC_ICSCR.MSITRIM)")
        return next
      case "CFGR":
        if (next & CFGR_MCOSEL && (next ^ old) & CFGR_MCOSEL) this.onUnsupported("MCO output (RCC_CFGR.MCOSEL)")
        return next
      case "PLLCFGR":
      case "PLLSAI1CFGR":
      case "PLLSAI2CFGR":
        return this.acceptPllConfig(d, next, old)
      case "CICR":
        this.regs[CIFR] &= ~written
        return 0
      case "BDCR":
        return this.acceptBdcr(next, old)
      case "CSR":
        return this.acceptCsr(next, old)
      case "AHB1SMENR": case "AHB2SMENR": case "AHB3SMENR": case "APB1SMENR1": case "APB1SMENR2": case "APB2SMENR":
        if (old & ~next) this.onUnsupported(`peripheral clocks stopped in Sleep (RCC_${d.name})`)
        return next
      case "APB1ENR1":
        return this.gateBus(d, next | (old & APB1ENR1_WWDGEN), old)
      case "APB2ENR":
        if (turnedOn & APB2ENR_FWEN) this.onUnsupported("firewall (RCC_APB2ENR.FWEN)")
        return this.gateBus(d, next | (old & APB2ENR_FWEN), old)
      case "AHB1RSTR": case "AHB2RSTR": case "AHB3RSTR": case "APB1RSTR1": case "APB1RSTR2": case "APB2RSTR":
      case "AHB1ENR": case "AHB2ENR": case "AHB3ENR": case "APB1ENR2":
        return this.gateBus(d, next, old)
    }
    return next
  }

  private acceptCr(next: number, old: number) {
    let cr = next | (old & (CR_MSIRGSEL | CR_CSSON)) | this.drivingSystemClock()
    if (old & CLOCKS.HSE.on) cr = keep(cr, old, CR_HSEBYP)
    if ((cr & CR_MSIRANGE) >>> 4 >= MSI_RANGES_HZ.length) cr = keep(cr, old, CR_MSIRANGE)
    if (!(this.refreshLse() & BDCR_LSERDY)) cr = keep(cr, old, CR_MSIPLLEN)
    if (cr & ~old & CLOCKS.HSE.on) this.hseOnAt = this.now()
    if (cr & ~old & CR_CSSON) this.onUnsupported("clock security system on the HSE (RCC_CR.CSSON)")
    if (cr & ~old & CR_HSIKERON) this.onUnsupported("HSI16 kept on in Stop (RCC_CR.HSIKERON)")
    return cr
  }

  private drivingSystemClock() {
    const source = SYSTEM_CLOCKS[(this.regs[CFGR] >>> 2) & 3]
    const pllInput = source === "PLL" ? PLL_SOURCES[this.regs[PLLCFGR] & 3] : null
    return CLOCKS[source].on | (pllInput ? CLOCKS[pllInput].on : 0)
  }

  private acceptPllConfig(d: RegDef, next: number, old: number) {
    const pll = PLLS.find((p) => p.config === d.offset >>> 2)!
    const cr = this.regs[CR]
    const drivesSystemClock = pll.name === "PLL" && ((this.regs[CFGR] >>> 2) & 3) === SYSTEM_CLOCKS.indexOf("PLL")
    let config = next
    if (cr & ANY_PLL_ON) config = keep(config, old, PLL_INPUT_BITS)
    if (cr & pll.on) config = keep(config, old, PLL_DIVIDER_BITS)
    if (drivesSystemClock) config = keep(config, old, PLLREN)
    return config
  }

  private acceptBdcr(next: number, old: number) {
    if (!this.backupDomainWritable()) return old
    let bdcr = next | (old & BDCR_LSECSSON)
    if (old & BDCR_RTCSEL) bdcr = keep(bdcr, old, BDCR_RTCSEL)
    if (old & BDCR_LSEON && (bdcr & BDCR_LSEDRV) > (old & BDCR_LSEDRV)) bdcr = keep(bdcr, old, BDCR_LSEDRV)
    if (bdcr & BDCR_BDRST) bdcr &= BDCR_BDRST | BDCR_LSCOSEL | BDCR_LSCOEN
    const turnedOn = bdcr & ~old
    if (turnedOn & BDCR_BDRST) this.onBackupDomainReset()
    if (turnedOn & BDCR_LSEON) this.lseOnAt = this.now()
    if (turnedOn & BDCR_LSCOEN) this.onUnsupported("LSCO output (RCC_BDCR.LSCOEN)")
    if (turnedOn & BDCR_LSECSSON) this.onUnsupported("clock security system on the LSE (RCC_BDCR.LSECSSON)")
    if (!(bdcr & BDCR_LSEON)) this.regs[CR] &= ~CR_MSIPLLEN
    return bdcr
  }

  private acceptCsr(next: number, old: number) {
    const range = (next & CSR_MSISRANGE) >>> 8
    const rangeAllowed = (this.regs[CR] & CR_MSIRGSEL) !== 0 && range >= MSISRANGE_MIN && range <= MSISRANGE_MAX
    const csr = rangeAllowed ? next : keep(next, old, CSR_MSISRANGE)
    return next & CSR_RMVF ? csr & ~CSR_RESET_FLAGS : csr
  }

  private gateBus(d: RegDef, next: number, old: number) {
    const isReset = d.offset < 0x48
    const bank = d.offset + (isReset ? 0x20 : 0)
    this.regs[d.offset >>> 2] = next
    const asserted = isReset ? next & ~old : 0
    if (bank === 0x58 || bank === 0x60) this.onApbChange(bank === 0x58 ? 1 : 2, next ^ old, asserted)
    if ((next ^ old) & (LPTIM_ENABLE_BITS[bank] ?? 0)) this.bump()
    this.onGate(bank, next ^ old, asserted)
    return next
  }
}
