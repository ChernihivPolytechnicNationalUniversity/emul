/**
 * Small system peripherals: PWR (regulator flags, low-power mode selection, Standby wake-up),
 * SYSCFG, DWT cycle counter, DBGMCU id. The FLASH interface lives in flash.ts.
 */
import type { ChipProfile } from "../chip"
import { WordPeripheral } from "../bus"
import { RegBlock, type RegDef } from "./regblock"

// --- PWR (RM0090 §5, RM0385 §4) -----------------------------------------------------------

/** F7 wake-up pins WKUP1–6 (RM0385 §4.3.6), as port × 16 + pin. */
export const WKUP_V2 = [0, 2, 2 * 16 + 1, 2 * 16 + 13, 8 * 16 + 8, 8 * 16 + 11] // PA0 PA2 PC1 PC13 PI8 PI11

export type PvdLevels = { rising: readonly number[]; falling: readonly number[] }

const CR_PVDE = 1 << 4
const CR_PLS_SHIFT = 5
const CR_DBP = 1 << 8
const CSR_PVDO = 1 << 2
const CSR_BRR = 1 << 3
const CSR_EIWUP = 1 << 8
const CSR_BRE = 1 << 9

export class Pwr extends RegBlock {
  private readonly wakePins?: ChipProfile["wakePins"]
  powerOn = true
  standbyReset = false
  private wakeHigh = false
  private underDriveArmed = false
  private clearWakeAt = Infinity
  now: () => number = () => 0
  sysclk: () => number = () => 0
  rtcHigh: () => boolean = () => false
  onWakePins: (enabled: number) => void = () => {}
  switchOverdrive?: (enable: boolean) => number
  overdriveAboveVolts?: number
  private switchedAt = Infinity
  resetPin = false
  wakePinHigh: (pad: number) => boolean = () => false
  backupDomainReset = true
  rtcWakeBlocked = false
  readonly map: ChipProfile["pwr"]
  private readonly pvdLevels: PvdLevels | null
  private readonly backupRegulatorEiwup: boolean
  private vdd: number
  private vddBelowPvd = false
  private pvdStoppedByStandby = false
  onPvdOutput: (vddBelow: boolean) => void = () => {}
  pvdLocked?: () => boolean
  pllState?: () => "off" | "on" | "system"
  onUnsupported: (what: string) => void = () => {}

  /** Over-/under-drive (ODEN, ODSWEN, UDEN, MRUDS, LPUDS, ADCDC1): F42x and F7 only (RM0090 §5.1.4 vs §5.1.3). */
  readonly overdrive: boolean

  /** F411 / F401 (RM0383 Rev 4, RM0368 Rev 6 §5.4.1): their own CR layout, see the CR definition. */
  readonly f411: boolean

  constructor(map: ChipProfile["pwr"] = "v1", pvdLevels: PvdLevels | null = null, vdd = 3.3, overdrive = true, small: "f411" | "f401" | null = null, backupRegulatorEiwup = false, wakePins?: ChipProfile["wakePins"]) {
    const f411 = small !== null
    super(
      "PWR",
      0x40007000,
      0x400,
      map === "l4"
        ? [
            { name: "CR1", offset: 0, reset: 0x200, rw: 0x77f },
            { name: "CR2", offset: 4 },
            { name: "CR3", offset: 8, reset: 0x8000 },
            { name: "CR4", offset: 12 },
            { name: "SR1", offset: 16, rw: 0 },
            { name: "SCR", offset: 24, rw: 0 },
            { name: "SR2", offset: 20, rw: 0 }, // VOSF clear: voltage scaling completes immediately.
          ]
        : map === "v1"
        ? [
            // F40x: reset 0x0000 4000, one VOS bit, bits 31:15 and 13:10 reserved (RM0090 §5.4.1, Table 32).
            // F411: reset 0x0000 8000 (VOS = 10, scale 2), FISSR 21, FMSSR 20, VOS[15:14], ADCDC1 13, MRLVDS 11,
            // LPLVDS 10, bits 31:22, 19:16 and 12 reserved (RM0383 Rev 4 §5.4.1). F401: the same without FISSR/FMSSR
            // (RM0368 Rev 6 §5.4.1, bits 31:16 reserved).
            f411
              ? { name: "CR", offset: 0x00, reset: 0x00008000, rw: small === "f401" ? 0x0000efff : 0x0030efff }
              : overdrive
              ? { name: "CR", offset: 0x00, reset: 0x0000c000, rw: wakePins ? 0x003feff3 : undefined }
              : { name: "CR", offset: 0x00, reset: 0x00004000, rw: 0x000043ff },
            { name: "CSR", offset: 0x04, reset: 0, rw: wakePins ? 0x380 : 0x300, w1c: wakePins ? 0xc0000 : 0 },
          ]
        : [
            { name: "CR1", offset: 0x00, reset: 0x0000c000 },
            { name: "CSR1", offset: 0x04, reset: 0, rw: CSR_BRE | (backupRegulatorEiwup ? CSR_EIWUP : 0) },
            { name: "CR2", offset: 0x08, reset: 0, rw: 0x00003f00 },
            { name: "CSR2", offset: 0x0c, reset: 0, rw: 0x00003f00 },
          ],
    )
    this.map = map
    this.wakePins = wakePins
    this.overdrive = overdrive
    this.f411 = f411
    this.pvdLevels = pvdLevels
    this.backupRegulatorEiwup = backupRegulatorEiwup
    this.vdd = vdd
  }

  reset() {
    const csr = this.regs ? this.regs[1] : 0
    const csr2 = this.regs ? this.regs[3] : 0
    const sr1 = this.regs?.[4] ?? 0
    super.reset()
    if (this.map === "l4") {
      if (!this.powerOn) this.regs[4] = sr1
      return
    }
    if (this.powerOn) this.rtcWakeBlocked = false
    if (!this.powerOn && this.regs) {
      this.regs[1] = csr & (this.map === "v1" ? 0x103 : CSR_EIWUP | 2)
      if (this.map === "v2" && !this.resetPin) this.regs[3] = csr2 & 0x3f
    }
    if (this.wakePins) {
      this.regs[1] = this.powerOn ? 0 : csr & (this.standbyReset ? 0x183 : 2)
      this.wakeHigh = false
      this.underDriveArmed = false
      this.clearWakeAt = this.switchedAt = Infinity
    }
    if (this.wakePins && !this.standbyReset) this.onWakePins(0)
    if (this.backupDomainReset === false) this.regs[1] = (this.regs[1] & ~(CSR_BRE | CSR_BRR)) | (csr & (CSR_BRE | CSR_BRR))
    this.vddBelowPvd = false
    this.pvdStoppedByStandby = false
  }

  backupDomainWritable(): boolean {
    return (this.regs[0] & CR_DBP) !== 0
  }
  backupRegulatorOn(): boolean {
    return (this.regs[1] & CSR_BRE) !== 0
  }
  resetBackupRegulator() {
    if (this.map !== "l4") this.regs[1] &= ~(CSR_BRE | CSR_BRR)
  }

  setVdd(volts: number) {
    this.vdd = volts
    if (this.map !== "l4") this.updatePvd(this.regs[0])
  }
  stopPvdForStandby() {
    this.pvdStoppedByStandby = true
  }

  private updatePvd(cr: number) {
    if (this.pvdStoppedByStandby) return
    const enabled = (cr & CR_PVDE) !== 0
    if (enabled && this.pvdLevels === null) this.onUnsupported("PVD: no thresholds for this part, PVDO stays 0")
    const levels = this.pvdLevels
    const level = (cr >>> CR_PLS_SHIFT) & 7
    const below = enabled && levels !== null && this.vdd < (this.vddBelowPvd ? levels.rising[level] : levels.falling[level])
    if (below === this.vddBelowPvd) return
    this.vddBelowPvd = below
    this.regs[1] = below ? this.regs[1] | CSR_PVDO : this.regs[1] & ~CSR_PVDO
    this.onPvdOutput(below)
  }

  voltageScale() {
    const selected = (this.regs[0] >>> 14) & 3
    return this.pllState?.() === "off" || !selected ? 3 : 4 - selected
  }

  private settle() {
    if (this.clearWakeAt <= this.now()) {
      this.regs[1] &= ~1
      this.clearWakeAt = Infinity
    }
    if (this.switchedAt <= this.now()) {
      this.regs[1] = (this.regs[1] & ~(1 << 17)) | (this.regs[0] & (1 << 17))
      this.switchedAt = Infinity
    }
  }

  wakePending() {
    this.settle()
    return !!(this.regs[1] & 1)
  }

  sampleWake(enabled = this.regs[1]) {
    this.settle()
    const high = this.rtcHigh() || !!this.wakePins?.some(({ bit, pad }) => enabled & (1 << bit) && this.wakePinHigh(pad))
    const edge = high && !this.wakeHigh
    this.wakeHigh = high
    if (edge) this.regs[1] |= 1
    return edge
  }

  private get overdriveSupplyValid() {
    return this.overdriveAboveVolts === undefined ? this.vdd >= 2.1 : this.vdd > this.overdriveAboveVolts
  }

  overdriveActive() {
    if (this.wakePins) this.settle()
    return this.overdriveSupplyValid && (this.regs[1] & (3 << 16)) === (3 << 16)
  }

  enterStop() {
    if (!this.pllState) return
    this.switchedAt = Infinity
    this.regs[0] &= ~(3 << 16)
    this.regs[1] &= ~(3 << 16)
  }

  protected onWrite(d: RegDef, next: number, old: number, written: number): number | void {
    if (this.map === "l4") {
      if (d.name === "SCR") this.regs[4] &= ~(written & 0x11f)
      if (d.name === "CR1" && (next & 7) === 4) this.onUnsupported("L4 shutdown approximated by standby")
      return
    }
    switch (d.name) {
      case "CR":
      case "CR1": {
        if (this.pvdLocked?.()) next = (next & ~0xf0) | (old & 0xf0)
        if (this.pllState) {
          const pll = this.pllState()
          if (pll !== "off") next = (next & ~0xc000) | (old & 0xc000)
          if (pll === "system") next = (next & ~(3 << 16)) | (old & (3 << 16))
          if (!this.overdriveSupplyValid || !(next & (1 << 16)) || !(old & (1 << 16))) next &= ~(1 << 17)
        }
        if (this.wakePins) {
          this.settle()
          this.underDriveArmed = (next & 0xc0000) === 0xc0000
          if (!this.overdriveSupplyValid || ((next >>> 14) & 3) < 2) next &= ~(3 << 16)
          if (next & ~old & (3 << 20)) this.onUnsupported("PWR FMSSR/FISSR: flash stopped while the system runs")
          if (next & ~old & (1 << 13)) this.onUnsupported("PWR ADCDC1")
        }
        let csr = this.regs[1] & ~((1 << 14) | (1 << 16) | (1 << 17))
        csr |= 1 << 14
        if (this.overdrive && next & (1 << 16)) csr |= 1 << 16
        if (this.overdrive && next & (1 << 17)) csr |= 1 << 17
        // CWUF and CSBF clear their flags and read back as zero.
        if (this.wakePins) {
          if ((old ^ next) & (1 << 17)) this.switchedAt = this.now() + this.switchOverdrive!(!!(next & (1 << 17)))
          if (this.switchedAt !== Infinity) csr = (csr & ~(1 << 17)) | (this.regs[1] & (1 << 17))
          if (written & 4) this.clearWakeAt = this.now() + 2 / this.sysclk()
        } else if (this.map === "v1" && written & (1 << 2)) csr &= ~1
        if (written & (1 << 3)) csr &= ~2
        this.regs[1] = csr >>> 0
        if (this.f411) {
          const turnedOn = next & ~old
          // RM0383 §5.4.1: low-voltage regulator modes in deep sleep, flash in power-down while running, ADCDC1 (AN4073).
          if (turnedOn & (1 << 11)) this.onUnsupported("PWR MRLVDS: main regulator low voltage in Stop")
          if (turnedOn & (1 << 10)) this.onUnsupported("PWR LPLVDS: low-power regulator low voltage in Stop")
          if (turnedOn & (3 << 20)) this.onUnsupported("PWR FMSSR/FISSR: flash stopped while the system runs")
          if (turnedOn & (1 << 13)) this.onUnsupported("PWR ADCDC1")
        }
        this.updatePvd(next)
        return next & ~0xc
      }
      case "CSR":
      case "CSR1": {
        if (this.wakePins) {
          this.sampleWake(next)
          next = (next & ~0x20001) | (this.regs[1] & 0x20001)
          if ((next ^ old) & 0x180) this.onWakePins(next)
        }
        const bre = this.backupDomainWritable() ? next & CSR_BRE : old & CSR_BRE
        if (this.backupRegulatorEiwup && ((bre ^ old) & CSR_BRE || next & CSR_EIWUP)) this.rtcWakeBlocked = !(next & CSR_EIWUP)
        return ((next & ~(CSR_BRE | CSR_BRR)) | bre | (bre ? CSR_BRR : 0)) >>> 0
      }
      case "CSR2": {
        const enabled = (next & ~old) >>> 8
        for (const [i, pad] of WKUP_V2.entries()) if (enabled & (1 << i) && this.wakePinHigh(pad)) next |= 1 << i
        return next
      }
      case "CR2":
        // CWUPF1–6 clear the wake-up pin flags in CSR2.
        this.regs[3] &= ~(written & 0x3f)
        return next & ~0x3f
    }
  }
  protected onRead(d: RegDef, current: number): number {
    if (d.name === "CSR" && this.wakePins) {
      this.settle()
      current = this.regs[1]
    }
    if (d.name === "CSR" || d.name === "CSR1") return this.pllState?.() === "off" ? current & ~(1 << 14) : current | (1 << 14)
    return current
  }

  /** PDDS: the next deep sleep is Standby rather than Stop. */
  standby() {
    if (this.map === "l4") return (this.regs[0] & 7) >= 3
    return (this.regs[0] & 2) !== 0
  }
  /** Which Stop flavour the regulator bits select, for the current and wake-up figures. */
  stopKind(): "stop" | "stopLp" | "stopUd" {
    const cr = this.regs[0]
    if (this.map === "l4") return (cr & 7) ? "stopLp" : "stop"
    const lp = (cr & 1) !== 0
    const underDrive = this.overdrive && (this.wakePins ? this.underDriveArmed : ((cr >>> 18) & 3) === 3) && (cr & (lp ? 1 << 10 : 1 << 11)) !== 0
    return underDrive ? "stopUd" : lp ? "stopLp" : "stop"
  }

  leaveStop(wake: ChipProfile["electrical"]["wakeup"]) {
    const kind = this.stopKind()
    const cr = this.regs[0]
    if (kind === "stopUd") {
      if (this.wakePins) {
        this.underDriveArmed = false
        this.regs[1] |= 3 << 18
      } else if (this.pllState) this.regs[0] &= ~(3 << 18)
      return (cr & 1 ? wake.stopLpUd : undefined) ?? wake.stopUd ?? wake.stopLp
    }
    if (!(cr & (1 << 9))) return wake[kind]
    return kind === "stopLp" ? wake.stopLpFlashDown ?? wake.stopLp : wake.stopFlashDown ?? wake.stop
  }

  /** Whether a pad edge is an enabled wake-up pin event; returns the pin's index (WKUP1 = 0) or −1. */
  wakeupPin(port: number, pin: number, level: boolean): number {
    if (this.map === "v1") return port === 0 && pin === 0 && level && this.regs[1] & (1 << 8) ? 0 : -1
    if (this.map === "l4") {
      const i = [0, 45, 70, 2, 37].indexOf(port * 16 + pin) // PA0, PC13, PE6, PA2, PC5
      if (i < 0 || !(this.regs[2] & (1 << i))) return -1
      return level !== !!(this.regs[3] & (1 << i)) ? i : -1
    }
    const i = WKUP_V2.indexOf(port * 16 + pin)
    if (i < 0 || !(this.regs[3] & (1 << (8 + i)))) return -1
    const falling = (this.regs[2] & (1 << (8 + i))) !== 0
    return level !== falling ? i : -1
  }

  /** Coming back from Standby: SBF, and the wake-up flag when a WKUP pin did it. */
  flagStandbyExit(pin: number) {
    if (this.map === "l4") {
      this.regs[4] |= (1 << 8) | (pin < 0 ? 0 : 1 << pin)
      return
    }
    this.regs[1] |= 2
    if (pin < 0 && !this.wakePins) return
    if (this.map === "v1") this.regs[1] |= 1
    else this.regs[3] |= 1 << pin
  }
}

// --- SYSCFG (RM0090 §9) -------------------------------------------------------------------

function syscfgRegs(line: ChipProfile["line"]): RegDef[] {
  const f40x = line === "f40x"
  // F401: the same MEMRMP/PMC as the F411 (RM0368 Rev 6 §7.2.1, §7.2.2).
  const f411 = line === "f411" || line === "f401"
  return [
    // F40x: MEM_MODE[1:0] only, PMC MII_RMII_SEL only (RM0090 §9.2.1, §9.2.2).
    // F411: MEM_MODE[1:0] only, PMC ADC1DC2 (bit 16) only (RM0383 Rev 4 §7.2.1, §7.2.2).
    f40x || f411 ? { name: "MEMRMP", offset: 0x00, rw: 0x3 } : { name: "MEMRMP", offset: 0x00 },
    f40x ? { name: "PMC", offset: 0x04, rw: 0x00800000 } : f411 ? { name: "PMC", offset: 0x04, rw: 0x00010000 } : { name: "PMC", offset: 0x04 },
    { name: "EXTICR1", offset: 0x08, rw: 0xffff },
    { name: "EXTICR2", offset: 0x0c, rw: 0xffff },
    { name: "EXTICR3", offset: 0x10, rw: 0xffff },
    { name: "EXTICR4", offset: 0x14, rw: 0xffff },
    { name: "CMPCR", offset: 0x20, rw: 1 },
  ]
}

export class Syscfg extends RegBlock {
  constructor(line: ChipProfile["line"] = "f42x", base = 0x40013800, regs = syscfgRegs(line)) {
    super("SYSCFG", base, 0x400, regs)
  }
  /** MEMRMP.MEM_MODE written: what address 0 should alias (0 flash, 1 system memory, 3 SRAM; 2 = FMC, unmodelled). */
  onRemap: (mode: number) => void = () => {}
  bootedFrom(memory: "flash" | "system" | "sram") {
    this.regs[0] = (this.regs[0] & ~7) | { flash: 0, system: 1, sram: 3 }[memory]
  }

  protected onWrite(d: RegDef, next: number, old: number, _written: number): number | void {
    if (d.name === "MEMRMP" && (next & 3) !== (old & 3)) this.onRemap(next & 3)
  }

  /** GPIO port index (0 = A) routed to EXTI line `line`. */
  extiPort(line: number): number {
    const reg = this.regs[(0x08 >>> 2) + (line >>> 2)]
    return (reg >>> ((line & 3) * 4)) & 0xf
  }
  protected onRead(d: RegDef, current: number): number {
    // CMPCR.READY mirrors CMP_PD.
    if (d.name === "CMPCR") return current & 1 ? 0x101 : 0
    return current
  }
}

export class F446Syscfg extends Syscfg {
  private bootMode = 0
  voltage = 0

  bootedFrom(memory: "flash" | "system" | "sram") {
    super.bootedFrom(memory)
    this.bootMode = this.regs[0]
  }

  reset() {
    const mode = this.regs[0] & 7
    super.reset()
    if (this.bootMode === undefined) return
    this.regs[0] = this.bootMode
    if (mode !== this.bootMode) this.onRemap(this.bootMode)
  }

  onUnsupported: (what: string) => void = () => {}

  constructor() {
    super("f446", 0x40013800, [
      { name: "MEMRMP", offset: 0, rw: 0xc07 },
      { name: "PMC", offset: 4, rw: 0x70000 },
      ...syscfgRegs("f446").filter((reg) => reg.offset >= 8),
      { name: "CFGR", offset: 0x2c, rw: 3 },
    ])
  }

  protected onWrite(d: RegDef, next: number, old: number) {
    if (d.name === "MEMRMP") {
      if ((next ^ old) & 7) this.onRemap(next & 7)
      if (next & ~old & 0xc00) this.onUnsupported("SYSCFG FMC swap unavailable on RE")
    }
    if (d.name === "PMC" && next & ~old) this.onUnsupported("SYSCFG ADC DC2 noise control")
    if (d.name === "CFGR" && next & ~old) this.onUnsupported("SYSCFG FMPI2C1 Fast-mode Plus drive")
  }

  protected onRead(d: RegDef, current: number) {
    if (d.name === "CMPCR" && (this.voltage < 2.4 || this.voltage > 3.6)) return current
    return super.onRead(d, current)
  }
}

export class F76xSyscfg extends Syscfg {
  onSwap: (swap: boolean) => void = () => {}
  onBreakChange: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}
  voltage = 0

  constructor() {
    super("f7", 0x40013800, [
      { name: "MEMRMP", offset: 0, rw: 0xd00 },
      { name: "PMC", offset: 4, rw: 0x8700ff },
      ...syscfgRegs("f7").filter((reg) => reg.offset >= 8),
      { name: "CBR", offset: 0x1c, rw: 5 },
    ])
  }

  protected onWrite(d: RegDef, next: number, old: number) {
    if (d.name === "CBR") {
      this.regs[d.offset >>> 2] = old | next
      if (next & ~old) this.onBreakChange()
      return old | next
    }
    if (d.name === "MEMRMP") {
      if ((next ^ old) & 0x100) this.onSwap(!!(next & 0x100))
      if (next & ~old & 0xc00) this.onUnsupported("SYSCFG SWP_FMC memory swap")
    }
    return next
  }

  protected onRead(d: RegDef, current: number) {
    if (d.name === "CMPCR" && (this.voltage < 2.4 || this.voltage > 3.6)) return current
    return super.onRead(d, current)
  }
}

// --- DWT: only CYCCNT, which some code uses for fine delays --------------------------------

export class Dwt extends WordPeripheral {
  ctrl = 0
  private counted = 0
  private countingSince: number | null = null
  private clocked = true
  private readonly cycles: () => number
  constructor(cycles: () => number) {
    super("DWT", 0xe0001000, 0x1000)
    this.cycles = cycles
  }
  reset() {
    this.ctrl = 0
    this.counted = 0
    this.countingSince = null
    this.clocked = true
  }
  /** Stop halts every clock of the 1.2 V domain, the core's free-running one included. */
  stopClock() {
    this.clocked = false
    this.recount()
  }
  startClock() {
    this.clocked = true
    this.recount()
  }
  private count() {
    return this.counted + (this.countingSince === null ? 0 : this.cycles() - this.countingSince)
  }
  private recount(count = this.count()) {
    this.counted = count
    this.countingSince = this.clocked && this.ctrl & 1 ? this.cycles() : null
  }
  readWord(offset: number): number {
    switch (offset) {
      case 0x00:
        return this.ctrl | 0x40000000 // NOCYCCNT = 0, NUMCOMP = 4
      case 0x04:
        return this.count() >>> 0
      default:
        return 0
    }
  }
  writeWord(offset: number, value: number): void {
    switch (offset) {
      case 0x00:
        this.ctrl = value & 1
        this.recount()
        return
      case 0x04:
        this.recount(value >>> 0)
        return
    }
  }
}

// --- DBGMCU ---------------------------------------------------------------------------------

export class Dbgmcu extends RegBlock {
  retain = false

  reset() {
    if (!this.retain) super.reset()
  }

  onUnsupported?: (what: string) => void
  private readonly wordOnly: boolean
  protected onWrite(d: RegDef, next: number, old: number) {
    const enabled = next & ~old
    if (d.name === "CR" && enabled & 7) this.onUnsupported?.("DBGMCU low-power debug clocks")
    if (d.name === "CR" && enabled & 0x20) this.onUnsupported?.("DBGMCU trace output")
    if (d.name.endsWith("FZ") && enabled) this.onUnsupported?.("DBGMCU peripheral freeze")
  }

  read(offset: number, size: 1 | 2 | 4) {
    return this.wordOnly && size !== 4 ? 0 : super.read(offset, size)
  }
  write(offset: number, value: number, size: 1 | 2 | 4) {
    if (!this.wordOnly || size === 4) super.write(offset, value, size)
  }
  constructor(idcode: number, wordOnly = false) {
    super("DBGMCU", 0xe0042000, 0x1000, [
      { name: "IDCODE", offset: 0x00, reset: idcode, rw: 0 },
      { name: "CR", offset: 0x04, rw: wordOnly ? 0xe7 : undefined },
      { name: "APB1FZ", offset: 0x08, rw: wordOnly ? 0x07e01dff : undefined },
      { name: "APB2FZ", offset: 0x0c, rw: wordOnly ? 0x70003 : undefined },
    ])
    this.wordOnly = wordOnly
  }
}
