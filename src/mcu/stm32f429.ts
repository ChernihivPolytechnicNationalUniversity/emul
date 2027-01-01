/**
 * STM32 system-on-chip: the ARMv7-M core, its bus and the peripherals modelled so far, with
 * the pad interface the board model plugs into. Which part it is (F429, F746, ...) comes from
 * the chip profile: memory map, core identity, device id.
 */
import { blockName, windowAt } from "./blocks"
import { Bus, type Peripheral } from "./bus"
import type { Clocked } from "./periph/clocked"
import { blocksOf, internalChannelVolts, STM32F429ZI, type ChipProfile, type MemoryRegion } from "./chip"
import { BACKUP_DRIVE_SHIFT, BACKUP_LSE, BACKUP_REGULATOR, backupDomainAmps, bondedEnables, flashProgramEraseAmps, PSIZE_X64, runAmps, sleepAmps, standbyAmps, stopAmps, type EnableRegisters, type SupplyState, type SupplyTables } from "./supply"
import { Cpu } from "./cpu"
import { CoreDebugger } from "./debugger"
import { parseFirmware, type Firmware } from "./elf"
import { CpuHalt, emulatorError } from "./faults"
import type { BlockInfo, CoreDebugCommand, CoreRegisters, DebugStop, DebugWrite, InspectReply, InspectRequest, MemoryChunk } from "@/debug/protocol"
import { RegBlock } from "./periph/regblock"
import { Lptim } from "./periph/lptim"
import { Exti, f4ExtiMap, Gpio, GPIO_PORTS, L4_EXTI_MAP, type PadDrive } from "./periph/gpio"
import { parsePad, type PadRef } from "./pads"
import { FlashIf } from "./periph/flash"
import { Dbgmcu, Dwt, F446Syscfg, F76xSyscfg, Pwr, Syscfg } from "./periph/misc"
import { L4Syscfg } from "./periph/syscfg-l4"
import { Crc } from "./periph/crc"
import { BxCan, canPads, CAN_SPECS } from "./periph/can"
import { L4Rcc } from "./periph/rcc-l4"
import { Rcc, type ClockSource, type ClockTree } from "./periph/rcc"
import { Rtc } from "./periph/rtc"
import { Iwdg, Wwdg } from "./periph/wdg"
import { L4AdcBlock, l4AdcPad, type L4Adc } from "./periph/adc-l4"
import { L4Dma, L4_DMA_SPECS } from "./periph/dma-l4"
import { AdcBlock, adcPad, Dac, DAC_PADS, Adc, type AdcSource } from "./periph/adc"
import { BackupSram } from "./periph/bkpsram"
import { Dma, DMA_SPECS, RM0390_REQUESTS, RM0410_REQUESTS, DMA1_REQUESTS, DMA2_REQUESTS, F401_DMA1_REQUESTS, F401_DMA2_REQUESTS, F411_DMA1_REQUESTS, F411_DMA2_REQUESTS } from "./periph/dma"
import { Dma2d } from "./periph/dma2d"
import { Eth, type EthCommand, type EthEvent, type RmiiPads } from "./periph/eth"
import { Lan8742a } from "./periph/lan8742a"
import { Fmc } from "./periph/fmc"
import { Ltdc } from "./periph/ltdc"
import { I2c, I2C_SPECS, i2cPads, type I2cLine, type I2cPad } from "./periph/i2c"
import { i2sMckPads, Spi, SPI_SPECS, spiPads, type SpiLine, type SpiPad } from "./periph/spi"
import { connectTimers, Tim, TIM_LINE, L4_TIM_SPECS, TIM_SPECS, timAuxPads, timPads, type TimPad } from "./periph/tim"
import { Usart, USART_SPECS, L4_USART_SPECS, usartPads, type UsartPad } from "./periph/usart"
import { B_SESSION_END_VOLTS, DP_ATTACH_VOLTS, OTG_FS_F4, OTG_FS_F446, OTG_FS_F7, OTG_FS_PADS, OtgFifo, OtgFs, VBUS_VALID_VOLTS } from "./periph/otgfs"
import { UsbHost, type UsbCommand, type UsbEvent } from "@/usb/host"
import type { BusLine, UsartLine } from "@/sim/core-host"
import { OBJECT_PROP } from "@/net/air-props"
import { crc32 } from "@/net/ciphers"

const LOAD_AVERAGED_OVER_SECONDS = 0.01
const FLASH_BASE = 0x08000000
const FLASH_END = 0x08200000
const MAX_SLICE_CYCLES = 20000
const LOAD_VDD_STEP = 0.01
const SUPPLY_TABLES_VDD_MIN = 1.7
const SUPPLY_TABLES_VDD_MAX = 3.6
const LOAD_SLEEP_SHARE_STEP = 1 / 32
const LOAD_SHARE_HYSTERESIS = 0.75

/** Records accesses to peripheral blocks that have no model yet. */
class Unmodelled implements Peripheral {
  readonly name = "unmodelled"
  readonly base = 0x40000000
  readonly size = 0x20000000
  windows?: ChipProfile["windows"]
  covers(addr: number) {
    return !!windowAt(addr, this.windows)
  }
  readonly hits = new Map<number, { reads: number; writes: number }>()
  private note(addr: number, write: boolean) {
    const block = (addr & ~0x3ff) >>> 0
    const h = this.hits.get(block) ?? { reads: 0, writes: 0 }
    if (write) h.writes++
    else h.reads++
    this.hits.set(block, h)
  }
  read(offset: number): number {
    this.note(this.base + offset, false)
    return 0
  }
  write(offset: number): void {
    this.note(this.base + offset, true)
  }
  /** Modes of modelled blocks that the model lacks (e.g. "SPI1 CRC"), with how often they were turned on. */
  readonly features = new Map<string, number>()
  feature(what: string) {
    this.features.set(what, (this.features.get(what) ?? 0) + 1)
  }
  reset() {
    this.hits.clear()
    this.features.clear()
  }
  /** What the firmware has been talking to that is not there, by block name, busiest first. */
  summary(): { block: string; reads: number; writes: number }[] {
    const byBlock = new Map<string, { block: string; reads: number; writes: number }>()
    for (const [what, n] of this.features) byBlock.set(what, { block: what, reads: 0, writes: n })
    for (const [addr, h] of this.hits) {
      const block = blockName(addr, this.windows)
      const b = byBlock.get(block) ?? { block, reads: 0, writes: 0 }
      b.reads += h.reads
      b.writes += h.writes
      byBlock.set(block, b)
    }
    return [...byBlock.values()].sort((a, b) => b.reads + b.writes - a.reads - a.writes)
  }
}

const AMBIENT_CELSIUS = 25
const PVD_EXTI_LINE = 16
const LPTIM_EXTI_LINE = 23
const F4_F7_USART_BITS: Record<string, number> = { USART1: 4, USART2: 17, USART3: 18, UART4: 19, UART5: 20, USART6: 5, UART7: 30, UART8: 31 }
const F4_RTC_EXTI = { alarm: 17, tamper: 21, wakeup: 22 }
const L4_RTC_EXTI = { alarm: 18, tamper: 19, wakeup: 20 }
const L4_SRAM2_BASE = 0x10000000
const AHB1ENR_BKPSRAMEN = 18
const AHB1ENR_CRCEN = 12
const AHB2ENR_OTGFSEN = 7
const AHB1ENR_ETHMACEN = 25
const AHB1ENR_ETHMACTXEN = 26
const AHB1ENR_ETHMACRXEN = 27
const PMC_RMII = 1 << 23
const AF_ETH = 11
const VDDA_RESOLUTION = 1e-4
const INTERNAL_PULL_OHMS = 40e3
const FLOATING_NODE_LEAK_OHMS = 1e10
export { padName, parsePad, type PadRef } from "./pads"
const SYSTEM_RESET_FLAGS = { por: 0, system: 1 << 28, iwdg: 1 << 29, wwdg: 1 << 30, "low-power": 1 << 31 }
export type ResetCause = keyof typeof SYSTEM_RESET_FLAGS | "standby"
export type PowerMode = "run" | "sleep" | "stop" | "standby"
export type ClockStatus = {
  source: ClockTree["source"]
  pllSource: "HSE" | "HSI" | "MSI"
  sysclk: number
  hse: ClockSource | null
  lse: ClockSource | null
  problems: string[]
  waiting: boolean
}

export type PowerStatus = { mode: PowerMode; asleep: number; current: number; regulator: "main" | "low-power" | "under-drive" }

export class Stm32 {
  readonly chip: ChipProfile
  readonly bus: Bus
  readonly cpu: Cpu
  readonly rcc: Rcc
  readonly pwr: Pwr
  readonly flash: FlashIf
  /** BOOT0 as the board has it at reset (BOOT1 is read off PB2). Nothing on the board: low, boot from flash. */
  boot0 = false
  readonly syscfg: Syscfg
  readonly crc: Crc
  /** bxCAN cells (none on the F401/F411). */
  readonly can: BxCan[] = []
  readonly exti: Exti
  readonly gpio: Gpio[] = []
  readonly dwt: Dwt
  readonly dbgmcu: Dbgmcu
  readonly tim: Tim[] = []
  readonly lptim: Lptim | null
  readonly lowPowerTimers: Lptim[]
  readonly usart: Usart[] = []
  /** Each USART's TX/RX pads, as the datasheet's alternate-function table lists them. */
  private readonly usartPadsOf = new Map<Usart, UsartPad[]>()
  private readonly spiPadsOf = new Map<Spi, SpiPad[]>()
  private readonly i2cPadsOf = new Map<I2c, I2cPad[]>()
  readonly spi: Spi[] = []
  readonly i2c: I2c[] = []
  readonly dma: (Dma | L4Dma)[] = []
  readonly adcBlock: AdcBlock | L4AdcBlock
  readonly adc: (Adc | L4Adc)[]
  readonly dac: Dac
  readonly rtc: Rtc
  /** Null on parts without backup SRAM (F411). */
  readonly bkpsram: BackupSram | null
  readonly fmc: Fmc
  readonly ltdc = new Ltdc()
  readonly dma2d: Dma2d
  /** The Ethernet MAC, on the chips that have one, and what is on its wire. */
  readonly eth = new Eth()
  private ethPads: { [K in keyof RmiiPads]: PadRef } | null = null
  private ethEvents: EthEvent[] = []
  private ethLights = ""
  readonly iwdg: Iwdg
  readonly wwdg: Wwdg
  /** The USB OTG FS core in device mode, and the PC at the other end of its cable. */
  readonly otg: OtgFs
  readonly usbHost: UsbHost
  /** Keeps the core and the host on the schedule: the host's next transaction, the core's suspend and SOF timers. */
  private readonly usbLink: Clocked
  private oscillators: Clocked | null = null
  /** Why the core last reset, for RCC's CSR flags. */
  private resetCause: ResetCause = "por"
  /** Resets since the firmware was loaded, other than power-on, and the last one's cause. */
  resets = 0
  lastReset: Exclude<ResetCause, "por"> | null = null
  /** The last power-on kept the backup domain: VBAT held it through the cut. */
  backupKept = false
  lowPower: "stop" | "standby" | null = null
  private lptimInterruptHeldInStop = false
  /** Clocked peripherals taken off the schedule for the deep sleep, put back on wake-up. */
  private readonly frozen = new Set<Clocked>()
  /** WKUP pin index that ended the Standby (−1: the RTC did), for PWR's flags. */
  private standbyWakePin = -1
  private deferredSleep = false
  /** Cycle counters behind the run/sleep duty for the supply current and the status line. */
  private readonly supplyMeter = { cycles: 0, sleep: 0, flashCharge: 0, flashAmps: 0 }
  private readonly statusMeter = { cycles: 0, sleep: 0, flashCharge: 0, flashAmps: 0 }
  private readonly loadMeter = { cycles: 0, sleep: 0, flashCharge: 0, flashAmps: 0 }
  private readonly share = { asleep: 0, flashAmps: 0 }
  private loadAsleep = 0
  private loadSleepShare = 0
  private loadVdd = NaN
  private loadVddShare = NaN
  private readonly supplyKey = new Float64Array(16).fill(NaN)
  private supplyNow: SupplyState | null = null
  private supplyRunAmps = 0
  private supplySleepAmps = 0
  private readonly bonded: EnableRegisters | null
  private flashCharge = 0
  private voltageDelay = 0
  private stallPending = 0
  private stallPendingCharge = 0
  /** Volts on a pad as the circuit has them (set by the board model); null: unknown, reads as 0 V. */
  analogRead: (pad: PadRef) => number | null = () => null
  analogSource: (pad: PadRef) => { ohms: number; farads: number } | null = () => null
  readonly analogLevels = new Map<number, { low: number; high: number }>()
  /** DAC output voltages by pad key while the channel is enabled. */
  private readonly dacOut = new Map<number, number>()
  private readonly canInputs = new Map<number, { can: BxCan; af: number }>()
  /** USART RX taps by pad. */
  /** Pads a USART samples: its RX pads, and its TX pads, which it reads instead in half-duplex mode (HDSEL). */
  private readonly usartInputs = new Map<number, { usart: Usart; af: number; tx: boolean }[]>()
  /** SPI input taps by pad (SCK/MOSI/NSS for a slave, MISO/NSS for a master). */
  private readonly spiInputs = new Map<number, { spi: Spi; af: number; line: SpiLine }[]>()
  /** I²C taps by pad: both lines are inputs too (open-drain bus, ACKs and stretching come back in). */
  private readonly i2cInputs = new Map<number, { i2c: I2c; af: number; line: I2cLine }[]>()
  /** Core cycle each active clocked peripheral (running timer, busy USART) was last advanced to. */
  private readonly synced = new Map<Clocked, number>()
  readonly unmodelled = new Unmodelled()
  /** Timer channel inputs by pad: which timers to tell when a pin changes. */
  private readonly timInputs = new Map<number, { tim: Tim; line: number; af: number }[]>()

  firmware: Firmware | null = null
  firmwareName = ""
  /** Simulated time in seconds since reset (as of the last completed run slice). */
  time = 0
  /** Cycle count and clock at the start of the slice in progress, for sub-slice timestamps. */
  private sliceStart = 0
  private sliceHz = 16e6
  /**
   * Pad levels driven by serial peripherals, with exact timestamps: the digital fast path the
   * board uses to deliver bits to a terminal or another MCU without the analog time step
   * quantizing them. Drained by the owner.
   */
  /** `pull` on a released pad: its weak pull-up (true) or pull-down (false), which then sets the net's level. */
  readonly digitalOut: { pad: PadRef; level: boolean | null; time: number; pull?: boolean }[] = []
  /**
   * Plain GPIO pads whose changes go through the digital fast path too (a bit-banged chip
   * select next to a hardware SPI must arrive in order with its clock). Set by the owner.
   */
  readonly digitalWatch = new Set<number>()
  private readonly digitalLevel = new Map<number, boolean | null>()
  /** The pull last reported for a released watched pad. */
  private readonly digitalPull = new Map<number, boolean | undefined>()
  /**
   * When set, emitting a digital edge ends the current `runUntil` early so the owner can hand
   * the edge to another core before this one runs on (lockstep for MCU-to-MCU links).
   */
  yieldOnOutput = false
  /** Exact time of the pad event being applied, when it is not "now" (a late delivery). */
  private eventTime: number | null = null
  /** Pad changes the outside world scheduled for exact times, earliest first. */
  private readonly padQueue: { pad: PadRef; level: boolean; time: number }[] = []
  /**
   * Time each peripheral-driven pad has spent high, for the board to turn fast switching
   * (PWM above the analog step rate) into a duty instead of sampling one instant of it.
   */
  private readonly afHigh = new Map<number, { level: boolean; since: number; high: number }>()
  private clockVersion = -1
  private clocksCache: ClockTree | null = null
  /** Set by an RCC write: the run slice ends so the new clock applies from that instruction on. */
  private clockDirty = false
  private readonly clockGatedBlocks = new Map<number, RegBlock>()

  /** `external`: memory the board hangs on the FMC (an SDRAM), on top of the chip's own map. */
  constructor(chip: ChipProfile = STM32F429ZI, external: MemoryRegion[] = []) {
    this.chip = chip
    // F40x and F411 share the RM0090-F40x shape where they differ from F42x: no over-drive, no PLLSAI, single-bank flash.
    const f40x = chip.line === "f40x" || chip.line === "f411" || chip.line === "f401"
    const l4 = chip.line === "l4"
    const f446 = chip.line === "f446"
    const blocks = blocksOf(chip)
    this.syscfg = l4 ? new L4Syscfg() : f446 ? new F446Syscfg() : chip.flash.bankSelect ? new F76xSyscfg() : new Syscfg(chip.line)
    this.fmc = new Fmc(blocks.fmc === "sdram")
    this.rcc = l4 ? new L4Rcc(chip.lptim) : new Rcc(chip.lptim, chip.rccResets, !f40x, chip.line === "f411" || chip.line === "f401", chip.line === "f411", chip.line === "f7", { masks: chip.rccMasks, rm0390: f446 })
    this.rtc = new Rtc(chip.rtcBackupRegisters, l4 ? "l4" : chip.line === "f7" ? "f7" : "f4", f446)
    this.lptim = chip.lptim ? new Lptim(chip.lptim) : null
    this.lowPowerTimers = this.lptim ? [this.lptim] : []
    if (chip.lptim2) this.lowPowerTimers.push(new Lptim(chip.lptim2, "LPTIM2"))
    this.vdda = chip.electrical.vdd
    this.bus = new Bus(f446 ? chip.memory : [...chip.memory, ...external], chip.core.bitBand, f446)
    if (f446) this.bus.onUnsupportedWidth = (name, size) => this.unmodelled.feature(`${name} ${size * 8}-bit access outside RM0390's allowed widths`)
    this.cpu = new Cpu(this.bus, chip.core)
    this.dma2d = new Dma2d(chip.dma2dTransforms)
    this.dbgmcu = new Dbgmcu(chip.idcode, f446)
    if (f446) this.dbgmcu.onUnsupported = (what) => this.unmodelled.feature(what)
    this.pwr = new Pwr(chip.pwr, chip.electrical.pvd ?? null, chip.electrical.vdd, !f40x, chip.line === "f411" ? "f411" : chip.line === "f401" ? "f401" : null, chip.backupRegulatorEiwup, chip.wakePins)
    const wakePins = chip.wakePins
    this.pwr.overdriveAboveVolts = chip.overdriveAboveVolts
    if (wakePins) {
      this.pwr.now = () => this.now
      this.pwr.sysclk = () => this.clocks.sysclk
      this.pwr.rtcHigh = () => this.rtc.requestsWakeup()
      this.pwr.onWakePins = (enabled) => {
        for (const { pad, bit } of wakePins) this.gpio[pad >>> 4].setWakeInput(pad & 15, !!(enabled & (1 << bit)))
      }
      this.pwr.switchOverdrive = (enable) => {
        const c = this.clocks
        const micros = c.source === "HSI" ? [45, 20] : c.sysclk === 50e6 ? [40, 15] : c.sysclk === 26e6 ? [45, 20] : [100, 80]
        const delay = micros[enable ? 0 : 1] * 1e-6
        this.voltageDelay = delay
        this.cpu.stop = true
        return delay
      }
    }
    if (chip.scaleLimitsMHz) {
      this.pwr.pllState = () => this.rcc.clocks().source === "PLL" ? "system" : this.rcc.regs[0] & (1 << 24) ? "on" : "off"
      this.rcc.sleeping = () => this.cpu.sleeping && !this.cpu.deep
    }
    const bus = this.bus
    const flashRegion = chip.memory.find((m) => m.kind === "flash")!
    this.flash = new FlashIf(chip.flash.map, chip.flash, flashRegion.base, f446 ? "rm0390" : chip.line === "f40x" ? "f40x" : chip.line === "f411" || chip.line === "f401" ? "f411" : "full")
    this.flash.bus = bus
    this.flash.onUnsupported = (what) => this.unmodelled.feature(what)
    this.flash.onActive = (on) => {
      if (f446) this.cpu.waitForFetch = on ? (addr) => this.flash.stallOnRead(addr) : undefined
      this.setActive(this.flash, on)
    }
    this.flash.sync = () => this.sync(this.flash)
    this.flash.onStall = (seconds) => {
      this.stallPending = Math.max(this.stallPending, seconds)
      this.cpu.stop = true
    }
    if (f446) bus.onProtectedWrite = (addr) => this.flash.protectedWrite(addr)
    bus.flashWriter = (addr, value, size) => this.flash.programWrite(addr, value, size)
    this.bonded = chip.electrical.supply ? bondedEnables(chip.electrical.supply, chip.notBonded ?? []) : null
    this.flash.onBusy = (seconds, psize) => {
      const t = chip.electrical.supply
      const limits = chip.flash.programLimits
      if (limits && this.clocks.hclk < limits.minHclk) this.unmodelled.feature(f446 ? "FLASH program/erase below 1 MHz HCLK (RM0390 p. 69)" : "FLASH program/erase below 1 MHz HCLK (RM0410 p. 93)")
      const minVolts = limits?.minVolts[psize]
      if (minVolts !== undefined && this.vdda < minVolts) this.unmodelled.feature(`FLASH x${8 << psize} requires at least ${minVolts} V (${f446 ? "RM0390 Table 6" : "DS11532 Table 18"})`)
      if (t && psize === PSIZE_X64) this.unmodelled.feature(t.flashProgramErase.x64Estimate)
      const draw = t ? flashProgramEraseAmps(t, psize) : 0
      if (this.flash.timed) {
        this.flash.onBusyCycles = (cycles) => { this.flashCharge += cycles * draw }
        if (chip.flash.bankSelect && this.flash.busyAt(this.cpu.pc)) this.flash.onStall(seconds)
        return
      }
      this.stallPending += seconds
      this.stallPendingCharge += seconds * draw
      this.cpu.stop = true
    }
    this.flash.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
    // Wait states: the core pays ACR.LATENCY per new flash line unless the prefetch buffer
    // (sequential code) or the ART / instruction cache has it; data reads likewise (DCEN).
    this.refreshFlashRanges()
    this.flash.onAcr = (acr, resetCaches, resetData = resetCaches) => {
      const v1 = chip.flash.map !== "v2"
      const narrow = v1 || this.flash.dualBank
      this.cpu.flashTiming = {
        latency: acr & ((1 << chip.flash.latencyBits) - 1),
        prefetch: (acr & (1 << 8)) !== 0,
        cache: (acr & (1 << 9)) !== 0,
        lineBytes: narrow ? 16 : 32,
        dataLines: v1 ? (acr & (1 << 10) ? 8 : 0) : acr & (1 << 9) ? 64 : 0,
      }
      this.cpu.lineShift = narrow ? 4 : 5
      if (resetCaches || resetData) this.cpu.resetFlashCaches(resetCaches, resetData)
    }
    bus.onFlashRead = (addr) => {
      if (f446 && this.flash.stallOnRead(addr)) bus.slow = true
      this.cpu.dataPenalty(addr)
    }
    this.installBootloaderStub()
    this.installFactoryBytes()
    this.rcc.startup = chip.electrical.clockStartup
    this.rcc.now = () => this.now
    this.rcc.onChange = () => {
      for (const c of [...this.lowPowerTimers, this.rtc, this.flash]) this.sync(c)
      this.refreshOscillatorPins()
      this.clockDirty = true
      this.cpu.stop = true
    }
    bus.attach(this.rcc)
    bus.attach(this.pwr)
    this.pwr.onUnsupported = (what) => this.unmodelled.feature(what)
    this.rcc.onUnsupported = (what) => this.unmodelled.feature(what)
    this.rcc.backupDomainWritable = () => this.pwr.backupDomainWritable()
    this.rcc.onBackupDomainReset = () => this.resetBackupDomain()
    this.pwr.wakePinHigh = (pad) => this.gpio[pad >>> 4].inputLevel(pad & 15)
    this.pwr.onPvdOutput = (vddBelow) => {
      this.exti.edge(PVD_EXTI_LINE, vddBelow)
      if (this.syscfg instanceof F76xSyscfg) this.syscfg.onBreakChange()
    }
    this.bkpsram = chip.backupSram ? new BackupSram(chip.backupSram.base, chip.backupSram.size) : null
    if (this.bkpsram) {
      this.bkpsram.interfaceClocked = f446 ? () => this.rcc.gate(0x30, AHB1ENR_BKPSRAMEN) : () => this.rcc.enabled("AHB1ENR", AHB1ENR_BKPSRAMEN)
      this.bkpsram.backupDomainWritable = () => this.pwr.backupDomainWritable()
      bus.attach(this.bkpsram)
    }
    bus.attach(this.flash)
    this.syscfg.onRemap = (mode) => {
      if (f446 && (mode === 2 || mode >= 4)) {
        this.unmodelled.feature("SYSCFG unavailable memory remap on RE")
        bus.remap(null)
      } else if (mode === 2) this.unmodelled.feature("SYSCFG remap of the FMC at address 0")
      else if (mode === 6) this.unmodelled.feature("SYSCFG remap of the QUADSPI at address 0")
      else if (mode < 4) bus.remap(mode === 0 ? "flash" : mode === 1 ? "system" : "sram")
      if (f446) {
        this.refreshFlashRanges()
        this.clockDirty = true
        bus.flashDirty = true
        this.cpu.stop = true
      }
    }
    if (this.syscfg instanceof L4Syscfg) {
      this.syscfg.onUnsupported = (what) => this.unmodelled.feature(what)
      this.syscfg.onSram2Erase = () => bus.memoryAt(L4_SRAM2_BASE)!.bytes.fill(0)
    }
    if (this.syscfg instanceof F446Syscfg) {
      this.syscfg.voltage = this.vdda
      this.syscfg.onUnsupported = (what) => this.unmodelled.feature(what)
    }
    let systemBreak: (() => boolean) | undefined
    if (this.syscfg instanceof F76xSyscfg) {
      const syscfg = this.syscfg
      syscfg.voltage = this.vdda
      syscfg.onUnsupported = (what) => this.unmodelled.feature(what)
      syscfg.onSwap = (swap) => {
        const swapped = swap && this.flash.dualBank
        if (swapped === !!bus.flash.bankXor) return
        bus.swapFlashBanks(swapped)
        this.cpu.resetFlashCaches()
        this.cpu.stop = true
      }
      this.flash.onOptions = () => syscfg.onSwap(!!(syscfg.get("MEMRMP") & 0x100))
      this.pwr.pvdLocked = () => !!(syscfg.get("CBR") & 4)
      systemBreak = () => {
        const cbr = syscfg.get("CBR")
        return !!(cbr & 1 && this.cpu.halted?.reason === "lockup") || !!(cbr & 4 && this.pwr.get("CSR1") & 4)
      }
      syscfg.onBreakChange = () => {
        for (const timer of this.tim) timer.systemBreakChanged()
      }
      this.cpu.onLockup = syscfg.onBreakChange
    }
    bus.attach(this.syscfg)
    this.crc = new Crc(l4 || chip.line === "f7")
    this.crc.clocked = () => this.rcc.enabled("AHB1ENR", AHB1ENR_CRCEN)
    if (f446) this.crc.resetLandsLate = { now: () => this.cpu.cycles, report: (what) => this.unmodelled.feature(what) }
    bus.attach(this.crc)
    if (chip.line !== "f401" && chip.line !== "f411") {
      for (const spec of CAN_SPECS.slice(0, chip.canCount ?? (l4 ? 1 : 2))) {
        const c = new BxCan(spec, f446)
        const pads = canPads(spec.name, chip.af)
        const rx = pads.rx.map((n) => ({ port: n.charCodeAt(1) - 65, pin: Number(n.slice(2)) })).filter((p) => blocks.gpio.includes(String.fromCharCode(65 + p.port)))
        if (f446) {
          for (const p of rx) this.canInputs.set(p.port * 16 + p.pin, { can: c, af: pads.af })
          c.sync = () => this.sync(c)
          c.onActive = (on) => this.setActive(c, on)
          c.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
        }
        c.rxLevel = () => {
          for (const p of rx) if (this.padHasAf(p.port, p.pin, pads.af)) return this.gpio[p.port].inputLevel(p.pin)
          return null
        }
        c.clocked = () => this.rcc.apbClockOn(1, spec.rccBit) && (!f446 || spec.rccBit !== 26 || this.rcc.apbClockOn(1, 25))
        if (chip.canCount) this.rcc.apbGated[1] |= 1 << spec.rccBit
        c.onUnsupported = (what) => this.unmodelled.feature(what)
        this.can.push(c)
        bus.attach(c)
      }
    }
    const lines = chip.exti?.lines ?? (chip.lptim ? LPTIM_EXTI_LINE + 1 : LPTIM_EXTI_LINE)
    this.exti = new Exti(this.syscfg, (irq) => this.cpu.scs.raiseIrq(irq), l4 ? L4_EXTI_MAP : f4ExtiMap(lines, chip.exti?.irqs, chip.exti?.triggers))
    this.exti.onEvent = () => {
      this.cpu.eventRegister = true
    }
    this.exti.onLine = (line, rising, bySoftware) => {
      if (f446 && bySoftware) this.dacEvent(`EXTI${line}`)
      else this.timerEvent(`EXTI${line}`, f446 && rising === false ? 2 : 1)
    }
    const rtcExti = l4 ? L4_RTC_EXTI : F4_RTC_EXTI
    this.exti.onWake = (line) => {
      if (this.lowPower === "stop" && line === LPTIM_EXTI_LINE) this.releaseLptimInterrupt()
    }
    bus.attach(this.exti)
    this.cpu.sleepWakeCycles = chip.electrical.wakeup.sleepCycles ?? 0
    this.cpu.onDeepSleep = () => this.enterDeepSleep()
    this.cpu.onDeepWake = () => this.leaveDeepSleep()
    this.cpu.onUnsupported = (what) => this.unmodelled.feature(what)
    const drainSpeeds = Object.entries(chip.electrical.pads?.releaseFromHighDrainsAtSpeed ?? {}).map(([pad, speed]) => ({ ref: parsePad(pad)!, speed }))
    // GPIOA–GPIOI on F40x, A–K on F42x/F7 (RM0090 Table 35 has no GPIOJ/K enable bits), A–E + H on F411
    // (RM0383 Table 1). Ports a die lacks still get an object so `gpio[port]` indexes by letter; only present ones go on the bus.
    const lastPort = Math.max(...[...blocks.gpio].map((l) => l.charCodeAt(0) - 65))
    for (let i = 0; i <= Math.min(lastPort, GPIO_PORTS - 1); i++) {
      const drainSpeed: number[] = []
      for (const { ref, speed } of drainSpeeds) if (ref.port === i) drainSpeed[ref.pin] = speed
      const g = new Gpio(i, drainSpeed, l4, f446)
      g.onPad = (port, pin, level) => {
        if (wakePins) {
          const index = wakePins.findIndex(({ pad }) => pad === port * 16 + pin)
          if (index >= 0 && this.pwr.sampleWake() && this.lowPower === "standby") this.wakeFromStandby(index)
          return
        }
        if (this.lowPower !== "standby") return
        const wkup = this.pwr.wakeupPin(port, pin, level)
        if (wkup >= 0) this.wakeFromStandby(wkup, !level)
      }
      g.onInput = (port, pin, level) => {
        if (f446 && port === 2 && pin === 13 && this.rcc.lseCrystalOn()) this.unmodelled.feature("PC13 switching while the LSE crystal runs: the real LSE frequency is disturbed (silicon erratum ES0298 2.2.10, no workaround)")
        if (!chip.gpioMasks || (chip.gpioMasks[port] & (1 << pin) && g.mode(pin) !== 3)) this.exti.onPinChange(port, pin, level)
        for (const timer of this.lowPowerTimers) {
          for (const p of timer.spec.pads) {
            const pad = parsePad(p.pad)!
            if (p.signal === "OUT" || pad.port !== port || pad.pin !== pin || !this.padHasAf(port, pin, p.af)) continue
            this.sync(timer)
            timer.pinEdge(p.signal, level)
          }
        }
        const can = this.canInputs.get(port * 16 + pin)
        if (can && this.padHasAf(port, pin, can.af)) can.can.rxChanged(level)
        const taps = this.timInputs.get(port * 16 + pin)
        if (taps && !this.lowPower)
          for (const t of taps)
            if (this.padHasAf(port, pin, t.af)) {
              this.sync(t.tim)
              t.tim.input(t.line, level, this.eventTime === null ? 0 : Math.max(0, this.now - this.eventTime))
              this.schedule()
            }
        const rx = this.usartInputs.get(port * 16 + pin)
        if (rx)
          for (const u of rx)
            if (u.tx === u.usart.halfDuplex && this.padHasAf(port, pin, u.af)) {
              if (f446) this.syncAtEdge(u.usart, () => u.usart.rxEdge(level))
              else {
                this.sync(u.usart)
                u.usart.rxEdge(level)
              }
              this.schedule()
            }
        const sp = this.spiInputs.get(port * 16 + pin)
        if (sp)
          for (const x of sp)
            if (this.padHasAf(port, pin, x.af)) {
              this.syncAtEdge(x.spi, () => x.spi.pinEdge(x.line, level))
              this.schedule()
            }
        const ic = this.i2cInputs.get(port * 16 + pin)
        if (ic)
          for (const x of ic)
            if (this.padHasAf(port, pin, x.af)) {
              this.sync(x.i2c)
              x.i2c.pinEdge(x.line, level)
              this.schedule()
            }
      }
      g.onOutput = (port) => this.watchGpio(port)
      this.gpio.push(g)
      if (blocks.gpio.includes(String.fromCharCode(65 + i))) bus.attach(g)
    }
    const tables = chip.dma === "rm0390" ? RM0390_REQUESTS
      : chip.dma === "rm0410" ? RM0410_REQUESTS
      : chip.line === "f411" ? [F411_DMA1_REQUESTS, F411_DMA2_REQUESTS]
      : chip.line === "f401" ? [F401_DMA1_REQUESTS, F401_DMA2_REQUESTS]
      : [DMA1_REQUESTS, DMA2_REQUESTS]
    for (const [i, spec] of (l4 ? L4_DMA_SPECS : DMA_SPECS).entries()) {
      const d = l4 ? new L4Dma(spec, i) : new Dma(spec, tables[i], chip.dma)
      d.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      d.sync = () => this.sync(d)
      d.reschedule = () => this.schedule()
      d.onActive = (on) => this.setActive(d, on)
      if (d instanceof Dma) {
        d.onUnsupported = (what) => this.unmodelled.feature(what)
        d.coreCycles = () => this.cpu.cycles
        d.acknowledge = (source) => {
          if (source === "DAC1" || source === "DAC2") this.dac.acknowledgeDma(source === "DAC1" ? 0 : 1)
          else if (/^I2C\d_RX$/.test(source) && d.transfersLeft(source) === 2) this.i2c.find((x) => source.startsWith(x.spec.name))?.dmaLastButOneReceived()
          else if (f446 && source.endsWith("_RX")) this.usart.find((u) => source.startsWith(`${u.spec.name}_`))?.acknowledgeRxDma()
        }
      }
      d.readBus = (addr, size) => this.bus.masterRead(addr, size)
      d.writeBus = (addr, value, size) => this.bus.masterWrite(addr, value, size)
      d.cyclesUntilReadable = (addr) => this.flash.isInOperatedBank(addr) ? this.cyclesUntilFlashIsFree() : 0
      d.levelOf = (source) => this.dmaLevel(source)
      this.dma.push(d)
      bus.attach(d)
    }
    for (const spec of (l4 ? L4_TIM_SPECS : TIM_SPECS).filter((t) => blocks.tim.includes(t.name))) {
      const t = new Tim(spec, chip.tim, spec.kind === "advanced" ? systemBreak : undefined, chip.missConsecutiveCompare)
      const pads = timPads(spec.name, chip.af)
      const lines = [...pads.filter((p) => !p.complementary).map((p) => ({ ...p, line: p.channel })), ...timAuxPads(spec.name, chip.af).map((p) => ({ ...p, line: TIM_LINE[p.line] }))]
      t.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      t.onDmaRequest = (event) => this.dmaRequest(`${spec.name}_${event}`)
      t.onEvent = (event) => this.timerEvent(`${spec.name}_${event}`, event === "TRGO" ? 1 : 3, this.cpu.cycles - Math.round(t.eventLag * this.sliceHz))
      if (f446) t.listen("TRGO", (level) => {
        if (!level) this.timerEvent(`${spec.name}_TRGO`, 2)
      })
      t.sync = () => this.sync(t)
      t.reschedule = () => this.schedule()
      t.onRunning = (on) => this.setActive(t, on)
      t.onOutput = (index, level) => this.driveTimOutput(pads, index, level, t.eventLag)
      t.onUnsupported = (what) => this.unmodelled.feature(what)
      t.readLine = (line) => {
        for (const p of lines) if (p.line === line && this.padHasAf(p.port, p.pin, p.af)) return this.gpio[p.port].inputLevel(p.pin)
        return null
      }
      t.clockOn = () => this.rcc.apbClockOn(spec.apb, spec.rccBit)
      this.rcc.apbGated[spec.apb] |= 1 << spec.rccBit
      for (const p of lines) {
        const key = p.port * 16 + p.pin
        this.timInputs.set(key, [...(this.timInputs.get(key) ?? []), { tim: t, line: p.line, af: p.af }])
      }
      this.tim.push(t)
      bus.attach(t)
    }
    connectTimers(this.tim)
    this.rcc.onApbChange = (apb, changed, asserted) => {
      if (apb === 1 && chip.canCount) for (const c of this.can) if (asserted & (1 << c.spec.rccBit)) c.reset()
      if (f446 && apb === 1 && changed & (3 << 25)) for (const c of this.can) c.clockChanged()
      for (const t of this.tim) {
        const bit = 1 << t.spec.rccBit
        if (t.spec.apb !== apb || !(changed & bit)) continue
        this.sync(t)
        if (asserted & bit) t.reset()
        t.clockChanged()
      }
      this.schedule()
    }
    for (const spec of (l4 ? L4_USART_SPECS : USART_SPECS).filter((u) => blocks.usart.includes(u.name))) {
      const u = new Usart(spec, chip.usart, chip.usartWakeFlag, f446)
      const pads = usartPads(spec.name, chip.af)
      u.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      u.onDmaRequest = (line) => this.dmaRequest(`${spec.name}_${line.toUpperCase()}`)
      u.sync = () => {
        if (f446) this.drainPadQueue()
        this.sync(u)
      }
      u.reschedule = () => this.schedule()
      u.onActive = (on) => this.setActive(u, on)
      u.onTx = (level, lagCycles) => this.driveUsartTx(pads, level, f446 ? this.momentOf(u, lagCycles) : undefined)
      this.usartPadsOf.set(u, pads)
      u.onUnsupported = (what) => this.unmodelled.feature(what)
      for (const p of pads) {
        const key = p.port * 16 + p.pin
        this.usartInputs.set(key, [...(this.usartInputs.get(key) ?? []), { usart: u, af: p.af, tx: p.dir === "tx" }])
      }
      this.usart.push(u)
      bus.attach(u)
    }
    for (const spec of SPI_SPECS.filter((x) => blocks.spi.includes(x.name))) {
      const x = new Spi(spec, chip.spi, f446)
      const pads = [...spiPads(spec.name, chip.af), ...i2sMckPads(spec.name, chip.af)]
      x.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      x.onDmaRequest = (line) => this.dmaRequest(`${spec.name}_${line.toUpperCase()}`)
      x.sync = () => this.sync(x)
      x.reschedule = () => this.schedule()
      x.onActive = (on) => this.setActive(x, on)
      x.onOut = (line, level, lag) => this.driveSpi(pads, line, level, lag)
      this.spiPadsOf.set(x, pads)
      x.i2sClock = () => this.rcc.rm0390 ? this.rcc.i2sHz(spec.apb) ?? 0 : this.i2sClock()
      x.onUnsupported = (what) => this.unmodelled.feature(what)
      for (const p of pads) {
        if (p.line === "MOSI" || p.line === "SCK" || p.line === "MISO" || p.line === "NSS") {
          const key = p.port * 16 + p.pin
          this.spiInputs.set(key, [...(this.spiInputs.get(key) ?? []), { spi: x, af: p.af, line: p.line }])
        }
      }
      this.spi.push(x)
      bus.attach(x)
    }
    for (const spec of I2C_SPECS.slice(0, chip.i2cCount)) {
      const x = new I2c(spec, chip.i2c, chip.line !== "f40x", chip.i2cAnalogFilterSeconds, chip.i2cTimingLock, f446)
      if (l4 || chip.i2c === "v1") x.onDmaRequest = (line) => this.dmaRequest(spec.name + "_" + line)
      const pads = i2cPads(spec.name, chip.af)
      x.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      x.sync = () => this.sync(x)
      x.reschedule = () => this.schedule()
      x.onActive = (on) => this.setActive(x, on)
      x.onOut = (line, level) => this.driveI2c(pads, line, level)
      this.i2cPadsOf.set(x, pads)
      x.onUnsupported = (what) => this.unmodelled.feature(what)
      for (const p of pads) {
        const key = p.port * 16 + p.pin
        this.i2cInputs.set(key, [...(this.i2cInputs.get(key) ?? []), { i2c: x, af: p.af, line: p.line }])
      }
      this.i2c.push(x)
      bus.attach(x)
    }
    this.adcBlock = l4 ? new L4AdcBlock(chip.adc) : new AdcBlock(0x40012000, blocks.adcs, chip.adc)
    this.adc = this.adcBlock.adcs
    this.dac = new Dac(chip.dac, l4)
    this.adcBlock.common.onUnsupported = (what) => this.unmodelled.feature(what)
    this.adcBlock.common.onDmaRequest = () => this.dmaRequest("ADC1")
    this.adcBlock.common.dmaTransfersLeft = () => this.dmaTransfersLeft("ADC1")
    for (const a of this.adc) {
      a.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      a.sync = () => this.sync(a)
      a.reschedule = () => this.schedule()
      a.onActive = (on) => this.setActive(a, on)
      a.onUnsupported = (what) => this.unmodelled.feature(what)
      a.onDmaRequest = () => this.dmaRequest(`ADC${a.index}`)
      a.dmaTransfersLeft = () => this.dmaTransfersLeft(`ADC${a.index}`)
      a.vref = chip.electrical.vdd
      a.internal = internalChannelVolts(chip, AMBIENT_CELSIUS)
      a.readSource = (channel) => this.adcSource(channel, a.index)
    }
    if (blocks.adcs) bus.attach(this.adcBlock)
    this.dac.vref = chip.electrical.vdd
    this.dac.onUnsupported = (what) => this.unmodelled.feature(what)
    this.dac.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
    this.dac.sync = () => this.sync(this.dac)
    this.dac.onDmaRequest = (ch) => this.dmaRequest(`DAC${ch + 1}`, this.dacTriggerCycle ?? undefined)
    this.dac.onOutput = (ch, volts) => {
      const pad = parsePad(DAC_PADS[ch])!
      const key = pad.port * 16 + pad.pin
      if (volts === null) this.dacOut.delete(key)
      else this.dacOut.set(key, volts)
      this.gpio[pad.port].version++
    }
    if (blocks.dac) bus.attach(this.dac)
    this.wwdg = new Wwdg(f446)
    this.iwdg = new Iwdg(chip.iwdgWindow, f446)
    if (chip.iwdgWindow || f446) {
      this.rcc.watchdogNeedsLsi = () => this.iwdg.running
      this.iwdg.onUnsupported = (what) => this.unmodelled.feature(what)
      this.iwdg.onStart = () => this.rcc.writeWord(0x74, this.rcc.get("CSR") | (f446 ? 0 : 1))
    }
    for (const w of [this.iwdg, this.wwdg]) {
      w.sync = () => this.sync(w)
      w.reschedule = () => this.schedule()
      w.onActive = (on) => this.setActive(w, on)
      w.onReset = () => this.requestReset(w === this.iwdg ? "iwdg" : "wwdg")
      bus.attach(w)
    }
    this.wwdg.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
    for (const timer of this.lowPowerTimers) {
      timer.sync = () => {
        this.sync(timer)
        this.refreshLptimClock()
      }
      timer.reschedule = () => this.schedule()
      timer.onActive = (on) => this.setActive(timer, on)
      timer.raiseIrq = (irq) => {
        if (this.lowPower === "stop" && !l4) this.lptimInterruptHeldInStop = true
        else this.cpu.scs.raiseIrq(irq)
      }
      if (!l4) timer.onWakeupEvent = () => this.exti.event(LPTIM_EXTI_LINE)
      timer.onUnsupported = (what) => this.unmodelled.feature(what)
      timer.onOutput = (level, lag) => this.driveLptim(timer, level, lag)
      timer.readInput = (signal) => {
        for (const p of timer.spec.pads) {
          const pad = parsePad(p.pad)!
          if (p.signal === signal && this.padHasAf(pad.port, pad.pin, p.af)) return this.gpio[pad.port].inputLevel(pad.pin)
        }
        return null
      }
      if (!l4) this.rcc.onLptimReset = () => timer.reset()
      bus.attach(timer)
    }
    this.rtc.onAlarm = (alarm, level) => {
      for (const timer of this.lowPowerTimers) {
        this.sync(timer)
        timer.triggerEdge(alarm === "A" ? 1 : 2, level)
      }
    }
    this.rtc.sync = () => this.sync(this.rtc)
    this.rtc.reschedule = () => this.schedule()
    this.rtc.onActive = (on) => this.setActive(this.rtc, on)
    this.rtc.onUnsupported = (what) => this.unmodelled.feature(what)
    this.rtc.onLine = (line, level) => {
      const wake = wakePins ? this.pwr.sampleWake() : level
      if (this.lowPower !== "standby") this.exti.edge(rtcExti[line], level)
      else if (wake && !this.pwr.rtcWakeBlocked) this.wakeFromStandby(-1)
    }
    this.rtc.clockHz = () => this.rcc.rtcHz()
    this.rtc.backupDomainWritable = () => this.pwr.backupDomainWritable()
    this.rtc.shadowRegistersClocked = () => this.lowPower === null
    const rtcApb = chip.rtcApbBit
    if (rtcApb !== undefined) this.rtc.busEnabled = () => this.rcc.apbClockOn(1, rtcApb)
    bus.attach(this.rtc)
    this.rcc.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
    if (this.rcc instanceof L4Rcc) this.rcc.watchdogNeedsLsi = () => this.iwdg.running
    this.connectGates(this.rcc)
    this.connectOscillators(this.rcc)
    this.cpu.onEvent = () => {
      if (this.edgeAwaitsDelivery()) return
      if (f446) this.drainPadQueue()
      for (const c of this.synced.keys()) this.sync(c)
      if (this.padQueue.length) this.drainPadQueue()
      this.schedule()
    }
    // External memory controller, display controller and the 2D accelerator.
    this.fmc.bus = bus
    this.fmc.onUnsupported = (what) => this.unmodelled.feature(what)
    if (blocks.fmc) bus.attach(this.fmc)
    bus.onUnreadyAccess = (mem, _addr, write) => this.unmodelled.feature(`${mem} ${write ? "written" : "read"} before the FMC initialised it`)
    this.ltdc.bus = bus
    this.ltdc.pixelClock = () => this.rcc.ltdcHz()
    this.ltdc.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
    this.ltdc.onActive = (on) => this.setActive(this.ltdc, on)
    this.ltdc.onUnsupported = (what) => this.unmodelled.feature(what)
    this.dma2d.bus = bus
    this.dma2d.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
    this.dma2d.onUnsupported = (what) => this.unmodelled.feature(what)
    // LTDC and DMA2D are F429/F439 and F7 only (RM0090 §16 p480, §11; Table 62 has no 88–90).
    if (blocks.lcd) {
      bus.attach(this.ltdc)
      bus.attach(this.dma2d)
    }
    if (chip.ethernet) {
      const eth = this.eth
      eth.bus = bus
      eth.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      eth.onUnsupported = (what) => this.unmodelled.feature(what)
      eth.catchUp = () => this.sync(eth)
      eth.reschedule = () => this.schedule()
      eth.now = () => this.now
      eth.hclk = () => this.clocks.hclk
      const clock = (bit: number) => this.rcc.enabled("AHB1ENR", bit)
      eth.clocks = () => ({ mac: clock(AHB1ENR_ETHMACEN), tx: clock(AHB1ENR_ETHMACTXEN), rx: clock(AHB1ENR_ETHMACRXEN) })
      eth.routed = () => {
        const pads = this.ethPads
        if (!pads || !eth.phy?.powered) return { ref: false, mdio: false, tx: false, rx: false }
        const on = (...names: (keyof RmiiPads)[]) => names.every((n) => this.padHasAf(pads[n].port, pads[n].pin, AF_ETH))
        const ref = (this.syscfg.get("PMC") & PMC_RMII) !== 0 && on("refClk")
        return { ref, mdio: on("mdio", "mdc"), tx: ref && on("txEn", "txd0", "txd1"), rx: ref && on("crsDv", "rxd0", "rxd1") }
      }
      eth.onFrame = (frame) => this.ethEvents.push({ kind: "frame", frame, time: this.now })
      bus.attach(eth)
      this.synced.set(eth, 0)
    }
    this.otg = new OtgFs(f446 ? OTG_FS_F446 : chip.line === "f7" ? OTG_FS_F7 : OTG_FS_F4)
    this.usbHost = new UsbHost(this.otg)
    {
      const otg = this.otg
      const host = this.usbHost
      const [dp, dm, vbus] = [OTG_FS_PADS.dp, OTG_FS_PADS.dm, OTG_FS_PADS.vbus].map((p) => parsePad(p)!)
      otg.raiseIrq = (irq) => this.cpu.scs.raiseIrq(irq)
      otg.onUnsupported = (what) => this.unmodelled.feature(what)
      otg.clocked = f446 ? () => this.rcc.gate(0x34, AHB2ENR_OTGFSEN) : () => this.rcc.enabled("AHB2ENR", AHB2ENR_OTGFSEN)
      otg.clock48 = () => this.rcc.pll48Hz()
      otg.clock48Source = () => this.rcc.pll48Source()
      otg.hclk = () => this.clocks.hclk
      otg.padsRouted = () => this.padHasAf(dp.port, dp.pin, OTG_FS_PADS.af) && this.padHasAf(dm.port, dm.pin, OTG_FS_PADS.af)
      otg.vbusPin = () => this.analogRead(vbus)
      otg.dpPin = () => this.analogRead(dp)
      otg.dmPin = () => this.analogRead(dm)
      otg.now = () => this.now
      otg.peer = host
      const link: Clocked = {
        tick: () => {
          otg.tick(0)
          host.run(this.now)
          otg.tick(0)
        },
        cyclesUntilEvent: () => {
          const s = Math.min(otg.secondsUntilEvent(), host.due() - this.now)
          return s === Infinity ? Infinity : Math.max(1, Math.ceil(s * this.sliceHz))
        },
      }
      this.usbLink = link
      otg.sync = () => this.sync(link)
      otg.reschedule = () => this.schedule()
      host.onSchedule = () => this.schedule()
      if (!l4) {
        bus.attach(otg)
        bus.attach(new OtgFifo(otg))
      }
      this.synced.set(link, 0)
    }
    if (chip.core.levelIrqs) this.cpu.scs.irqAsserted = (irq) => this.irqAsserted(irq)
    this.dwt = new Dwt(() => this.cpu.cycles)
    bus.attach(this.dwt)
    bus.attach(this.dbgmcu)
    this.unmodelled.windows = chip.windows
    bus.fallback = this.unmodelled
  }

  attachImage(data: ArrayBuffer, name = "") {
    this.firmware = parseFirmware(data, name)
    this.firmwareName = name
    this.cpu.dbg?.onImage(this.firmware)
  }

  /**
   * Load a firmware image (ELF, Intel HEX or raw binary): the flash is erased and programmed
   * with it, the option bytes go back to factory values, and the MCU powers on.
   */
  load(data: ArrayBuffer, name = "") {
    // A programmer writes flash and resets: it takes no supply away, so the backup domain lives on.
    const programmed = this.firmware !== null
    this.firmware = parseFirmware(data, name)
    this.firmwareName = name
    this.bus.clearMemories()
    for (const seg of this.firmware.segments) this.bus.load(seg.addr, seg.data)
    this.flash.restoreOptions()
    this.reset("por", { backup: programmed, supplyKept: programmed })
    // Breakpoints go onto the new image before its first instruction runs.
    this.cpu.dbg?.onLoad(this.firmware)
  }

  // --- debugging ---------------------------------------------------------------------------------

  /** The debug unit, made the first time anything debugs this core (plain `cpu.breakpoints` halt it instead). */
  get debugger(): CoreDebugger {
    let d = this.cpu.dbg
    if (!d) {
      d = new CoreDebugger(this.cpu)
      this.cpu.dbg = d
      d.onLoad(this.firmware)
    }
    return d
  }

  debug(cmd: CoreDebugCommand) {
    const d = this.debugger
    switch (cmd.op) {
      case "breakpoints":
        d.setBreakpoints(cmd.list)
        break
      case "catch":
        d.catchFaults = cmd.faults
        break
      case "resume":
        d.resume()
        break
      case "step":
        d.step(cmd.step)
        break
    }
  }

  /** Where the core is stopped for the debugger, when it is. */
  get debugStop(): DebugStop | null {
    return this.cpu.dbg?.stop ?? null
  }

  /**
   * Registers and memory as they are, read without side effects: the debugger's view of a
   * stopped (or any) core. The request's writes come first, so what is read is after them.
   */
  inspect(req: InspectRequest): InspectReply {
    const cpu = this.cpu
    const writeErrors = req.write?.length ? this.applyWrites(req.write) : undefined
    let regs: CoreRegisters | null = null
    if (req.regs) {
      const r = [...cpu.r]
      r[15] = cpu.pc
      regs = {
        arch: "arm",
        pc: cpu.pc,
        sp: cpu.r[13],
        r,
        xpsr: cpu.xpsr,
        msp: cpu.getMsp(),
        psp: cpu.getPsp(),
        primask: cpu.primask,
        basepri: cpu.basepri,
        faultmask: cpu.faultmask,
        control: cpu.control,
        s: [...cpu.sBits],
        fpscr: cpu.fpscr,
        cycles: cpu.cycles,
        instructions: cpu.instructions,
        sleeping: cpu.sleeping,
      }
    }
    const blocks: BlockInfo[] | undefined = req.blocks
      ? this.bus.peripherals
          .filter((p) => p !== this.unmodelled)
          .map((p) => ({ name: p.name, base: p.base, size: p.size, registers: p instanceof RegBlock ? p.registerList().map((d) => ({ name: d.name, offset: d.offset })) : [] }))
          .sort((a, b) => a.base - b.base)
      : undefined
    return { regs, memory: (req.ranges ?? []).map((q) => this.peekRange(q.addr >>> 0, Math.max(0, Math.min(q.size, 1 << 24)))), blocks, stop: this.debugStop, time: this.time, halted: cpu.halted?.message ?? null, writeErrors }
  }

  /** The debugger's changes, in order; what could not be done, one message each. */
  private applyWrites(list: DebugWrite[]): string[] {
    const errors: string[] = []
    let stored = false
    for (const w of list) {
      const error = w.kind === "memory" ? this.pokeMemory(w.addr >>> 0, w.bytes) : this.pokeRegister(w.reg, w.value >>> 0)
      if (error) errors.push(error)
      else stored ||= w.kind === "memory"
    }
    // Code may have been changed under the decoded instructions: they are decoded again.
    if (stored) this.cpu.flushBlocks()
    return errors
  }

  /**
   * Bytes stored as the core's own stores would be: into RAM (a framebuffer notices), and into
   * a peripheral in the widths the bytes allow, so a register takes one store of its size and
   * does what such a store does. Flash is programmed through its controller and ROM not at
   * all; memory its controller has not set up takes nothing.
   */
  private pokeMemory(addr: number, bytes: Uint8Array): string | null {
    const bus = this.bus
    const at = (a: number) => `0x${(a >>> 0).toString(16).padStart(8, "0")}`
    for (let i = 0; i < bytes.length; ) {
      const a = (addr + i) >>> 0
      const mem = bus.memoryAt(a)
      if (mem) {
        if (mem.kind === "rom") return `${at(a)} is read-only memory`
        if (mem.isFlash) return `${at(a)} is in flash, which only a new build changes`
        if (!mem.enabled) return `${at(a)} is in ${mem.name}, which the program has not set up yet`
        if (mem.writeProtected) return `${at(a)} is in ${mem.name}, which the program has write-protected`
        const n = Math.min(bytes.length - i, mem.bytes.length - mem.offsetOf(a))
        for (let k = 0; k < n; k++) bus.write8((a + k) >>> 0, bytes[i + k])
        i += n
        continue
      }
      const left = bytes.length - i
      const size = left >= 4 && (a & 3) === 0 ? 4 : left >= 2 && (a & 1) === 0 ? 2 : 1
      if (bus.peek(a, size) === null) return `nothing answers at ${at(a)}`
      let v = 0
      for (let k = size - 1; k >= 0; k--) v = v * 256 + bytes[i + k]
      try {
        bus.write(a, v, size)
      } catch (e) {
        return `${at(a)}: ${(e as Error).message}`
      }
      i += size
    }
    return null
  }

  /** A core register set from outside, as a probe sets it; the flags only of xPSR (IPSR and EPSR are the core's). */
  private pokeRegister(name: string, v: number): string | null {
    const cpu = this.cpu
    const r = /^r(\d{1,2})$/.exec(name)
    const n = r ? Number(r[1]) : ({ sp: 13, lr: 14, pc: 15 } as Record<string, number>)[name] ?? -1
    const s = /^s(\d{1,2})$/.exec(name)
    if (n >= 0 && n <= 12) cpu.r[n] = v
    else if (n === 13) cpu.r[13] = v & ~3
    else if (n === 14) cpu.r[14] = v
    else if (n === 15) {
      cpu.pc = cpu.nextPc = (v & ~1) >>> 0
      // The stop is where the core now goes on from.
      const d = cpu.dbg
      if (d?.stop) d.stop = { ...d.stop, pc: cpu.pc }
    } else if (s && Number(s[1]) < 32) cpu.sBits[Number(s[1])] = v
    else
      switch (name) {
        case "xpsr":
          cpu.apsr = v
          break
        case "msp":
          cpu.setMsp(v & ~3)
          break
        case "psp":
          cpu.setPsp(v & ~3)
          break
        case "primask":
          cpu.primask = v & 1
          break
        case "faultmask":
          cpu.faultmask = v & 1
          cpu.updateAccess()
          break
        case "basepri":
          cpu.basepri = v & 0xff
          break
        case "control":
          cpu.setControl(v)
          break
        case "fpscr":
          cpu.fpscr = v
          break
        default:
          return `no register ${name}`
      }
    return null
  }

  /** `size` bytes from `addr`: memories copied as they are, registers peeked a word at a time. */
  private peekRange(addr: number, size: number): MemoryChunk {
    const bytes = new Uint8Array(size)
    const invalid: [number, number][] = []
    const bad = (lo: number, hi: number) => {
      const last = invalid[invalid.length - 1]
      if (last && last[1] === lo) last[1] = hi
      else invalid.push([lo, hi])
    }
    const end = addr + size
    for (let a = addr; a < end; ) {
      const mem = this.bus.memoryAt(a)
      if (mem) {
        const off = mem.offsetOf(a)
        const n = Math.min(end - a, mem.bytes.length - off)
        bytes.set(mem.bytes.subarray(off, off + n), a - addr)
        a += n
        continue
      }
      const word = a & ~3
      const v = this.bus.peek(word >>> 0, 4)
      const stop = Math.min(end, word + 4)
      if (v === null) bad(a, stop)
      else for (let b = a; b < stop; b++) bytes[b - addr] = (v >>> ((b - word) * 8)) & 0xff
      a = stop
    }
    return invalid.length ? { addr, bytes, invalid } : { addr, bytes }
  }

  /**
   * System memory holds ST's bootloader (UART/USB DFU), which is not modelled: a stub that
   * sleeps forever sits there, and booting into it is reported in the inspector.
   */
  private installBootloaderStub() {
    const at = this.bus.bytesAt(this.chip.flash.system.base)
    if (!at) return
    const view = new DataView(at.bytes.buffer, at.offset)
    view.setUint32(0, 0x20000400, true)
    view.setUint32(4, this.chip.flash.system.base + 0x41, true)
    view.setUint16(0x40, 0xbf30, true) // wfi
    view.setUint16(0x42, 0xe7fd, true) // b.n back to the wfi
  }

  private refreshFlashRanges() {
    const flash = this.bus.flash
    this.cpu.flashRanges = flash.bases.map((base) => [base, base + flash.bytes.length, !!this.chip.flash.bankSelect && base === flash.base])
  }

  private resetBackupDomain() {
    this.rtc.resetBackupDomain()
    this.pwr.resetBackupRegulator()
  }

  private refreshOscillatorPins() {
    const count = (control: number) => !(control & 1) ? 0 : this.chip.bypassOutputGpio && control & 4 ? 1 : 2
    this.gpio[7].reserveOscillatorPins(0, count(this.rcc.get("CR") >>> 16))
    this.gpio[2].reserveOscillatorPins(14, count(this.rcc.get("BDCR")))
  }

  private connectOscillators(rcc: Rcc) {
    this.oscillators = {
      tick: () => rcc.settle(),
      cyclesUntilEvent: () => {
        const seconds = rcc.secondsUntilOscillatorReady()
        return seconds === Infinity ? Infinity : Math.max(1, Math.ceil(seconds * rcc.clocks().hclk))
      },
    }
  }

  private irqAsserted(irq: number) {
    if (irq === 0) return !!(this.wwdg.regs[0] & 0x80 && this.wwdg.regs[1] & (1 << 9) && this.wwdg.regs[2] & 1)
    if (irq === 4) return this.flash.irqAsserted()
    if (irq === 5) return !!(this.rcc.regs[3] & (this.rcc.regs[3] >>> 8) & 0x7f)
    if (irq === 18) return this.adc.some((a) => a instanceof Adc && a.irqAsserted())
    if (irq === 54 && this.dac.irqAsserted()) return true
    if (irq === this.otg.profile.irq) return this.otg.irqAsserted()
    return this.exti.irqAsserted(irq)
      || this.dma.some((d) => d instanceof Dma && d.irqAsserted(irq))
      || this.usart.some((u) => u.spec.irq === irq && u.irqAsserted())
      || this.can.some((c) => c.irqAsserted(irq))
      || this.spi.some((s) => s.spec.irq === irq && s.irqAsserted())
      || this.i2c.some((i) => i.v1IrqAsserted(irq))
      || this.tim.some((t) => t.irqAsserted(irq))
  }

  /** ES0298 2.2.7: a block may miss an access made within 2 AHB cycles, or 1 + AHB/APB prescaler cycles on APB, of its clock enable. */
  private watchAccessAfterClockEnable(rcc: Rcc) {
    const blocks = this.clockGatedBlocks
    const at = (bank: number, bit: number) => bank * 32 + bit
    for (const port of this.gpio) blocks.set(at(0x30, port.index), port)
    blocks.set(at(0x34, 7), this.otg)
    for (const t of this.tim) blocks.set(at(t.spec.apb === 1 ? 0x40 : 0x44, t.spec.rccBit), t)
    for (const can of this.can) blocks.set(at(0x40, can.spec.rccBit), can)
    let fresh: { block: RegBlock; from: number; cycles: number }[] = []
    const forget = () => {
      fresh = []
      this.bus.onPeripheralAccess = null
    }
    this.cpu.onBarrier = forget
    rcc.onClockEnabled = (bank, turnedOn) => {
      const cycles = bank < 0x40 ? 2 : 1 + this.clocks.hclk / (bank === 0x40 ? this.clocks.pclk1 : this.clocks.pclk2)
      for (const [key, block] of blocks) if (key >>> 5 === bank && turnedOn & (1 << (key & 31))) fresh.push({ block, from: this.cpu.cycles, cycles })
      if (!fresh.length) return
      this.bus.onPeripheralAccess = (block, write) => {
        const now = this.cpu.cycles
        fresh = fresh.filter((f) => now - f.from <= f.cycles)
        if (!fresh.length || (block === rcc && !write)) return forget()
        const hit = fresh.find((f) => f.block === block && now > f.from)
        if (!hit) return
        this.unmodelled.feature(`${block.name} accessed within ${hit.cycles} cycles of its clock enable, the access may be lost (silicon erratum ES0298 2.2.7)`)
        forget()
      }
    }
  }

  private connectGates(rcc: Rcc) {
    const gate = (bank: number, bit: number) => rcc instanceof L4Rcc || this.chip.gateGpioUsart
      ? () => rcc.gate(bank, bit)
      : () => rcc.outOfReset(bank, bit)
    const gates: { bank: number; mask: number; update: (reset: boolean) => void }[] = []
    const add = (block: RegBlock, bank: number, bit: number) => {
      const enabled = gate(bank, bit)
      block.busEnabled = enabled
      this.clockGatedBlocks.set(bank * 32 + bit, block)
      const device = block instanceof Usart || block instanceof Spi || block instanceof I2c || block instanceof Dma || block instanceof Adc || block instanceof Dac ? block : null
      let active = false
      if (device) device.onActive = (on) => {
        active = on
        this.setActive(device, on && enabled())
      }
      gates.push({ bank, mask: 1 << bit, update: (reset) => {
        if (reset) block.reset()
        else if (device && active) {
          this.sync(device)
          this.setActive(device, enabled() && (!rcc.rm0390 || active))
        }
      } })
    }
    const adc = this.adcBlock
    const gpioBank = rcc instanceof L4Rcc ? 0x4c : 0x30
    const wwdgBank = rcc instanceof L4Rcc ? 0x58 : 0x40
    for (const g of this.gpio) g.clocked = gate(gpioBank, g.index)
    rcc.onGate = (bank, changed, asserted) => {
      for (const g of gates) if (g.bank === bank && (changed & g.mask)) g.update(!!(asserted & g.mask))
      if (bank === wwdgBank && (changed & (1 << 11))) this.wwdg.clockEnabled(rcc.gate(bank, 11))
      if (bank === gpioBank && asserted) for (const g of this.gpio) if (asserted & (1 << g.index)) {
        g.reset()
        this.watchGpio(g.index)
      }
      if (rcc.rm0390 && bank === 0x44 && asserted & (1 << 8)) adc.reset()
      if (rcc.rm0390 && bank === 0x34 && asserted & (1 << 7)) this.otg.reset()
      if (!(adc instanceof L4AdcBlock)) return
      if (bank === 0x4c) {
        if (asserted & (1 << 13)) adc.reset()
        if (changed & (1 << 13)) for (const a of adc.adcs) a.refresh()
      }
      if (bank === 0x48) this.dma.forEach((d, i) => {
        if (asserted & (1 << i)) d.reset()
        if ((changed & (1 << i)) && d instanceof L4Dma) d.refresh()
      })
      if (bank === 0x58 && (asserted & (1 << 31))) this.lptim?.reset()
      if (bank === 0x5c && (asserted & (1 << 5))) this.lowPowerTimers[1]?.reset()
      if (bank === 0x58 && (asserted & (1 << 25))) this.can[0].reset()
    }
    if (!(rcc instanceof L4Rcc)) {
      for (const u of this.usart) add(u, u.spec.apb === 1 ? 0x40 : 0x44, F4_F7_USART_BITS[u.name])
      if (rcc.rm0390 && adc instanceof AdcBlock) {
        add(this.syscfg, 0x44, 14)
        add(this.pwr, 0x40, 28)
        add(this.dac, 0x40, 29)
        add(this.wwdg, 0x40, 11)
        add(this.crc, 0x30, 12)
        this.dma.forEach((d, i) => add(d, 0x30, 21 + i))
        this.watchAccessAfterClockEnable(rcc)
        this.i2c.forEach((x, i) => add(x, 0x40, 21 + i))
        this.spi.forEach((x, i) => add(x, x.spec.apb === 1 ? 0x40 : 0x44, [12, 14, 15, 13][i]))
        adc.adcs.forEach((a, i) => add(a, 0x44, 8 + i))
        adc.commonClocked = () => adc.adcs.some((a) => a.busEnabled!())
        this.cpu.onSleepChange = (sleeping) => {
          const wake = this.chip.electrical.wakeup
          if (sleeping && wake.sleepFlashDown) {
            const flashDown = (this.pwr.regs[0] & 0x100200) === 0x100200
            this.cpu.sleepWakeCycles = flashDown ? Math.round(wake.sleepFlashDown * this.clocks.hclk) : wake.sleepCycles!
          }
          for (const g of gates) if (!(rcc.regs[(g.bank + 0x20) >>> 2] & g.mask)) g.update(false)
          for (const c of this.can) c.clockChanged()
          if (!(rcc.get("APB1LPENR") & (1 << 11))) this.wwdg.clockEnabled(rcc.gate(0x40, 11))
          for (const t of this.tim) {
            if (rcc.regs[(t.spec.apb === 1 ? 0x60 : 0x64) >>> 2] & (1 << t.spec.rccBit)) continue
            this.sync(t)
            t.clockChanged()
          }
          this.schedule()
        }
      }
      return
    }
    const serial: Record<string, [number, number]> = {
      USART1: [0x60, 14], USART2: [0x58, 17], USART3: [0x58, 18],
      UART4: [0x58, 19], UART5: [0x58, 20], LPUART1: [0x5c, 0],
      SPI1: [0x60, 12], SPI2: [0x58, 14], SPI3: [0x58, 15],
      I2C1: [0x58, 21], I2C2: [0x58, 22], I2C3: [0x58, 23],
    }
    for (const x of [...this.usart, ...this.spi, ...this.i2c]) add(x, ...serial[x.name])
    add(this.dac, 0x58, 29)
    add(this.wwdg, 0x58, 11)
    add(this.crc, 0x48, 12)
    add(this.syscfg, 0x60, 0)
    add(this.pwr, 0x58, 28)
    if (!(adc instanceof L4AdcBlock)) return
    adc.clocked = () => rcc.gate(0x4c, 13)
    this.dma.forEach((d, i) => {
      if (d instanceof L4Dma) d.clocked = () => rcc.gate(0x48, i)
    })
  }

  private installUid(words: readonly number[]) {
    const where = this.bus.bytesAt(this.chip.factory!.uid.at)!
    const view = new DataView(where.bytes.buffer, where.bytes.byteOffset + where.offset)
    words.forEach((word, i) => view.setUint32(4 * i, word, true))
  }

  private uidOf: string | undefined
  /** No two chips share a unique ID, and one keeps its own from run to run: it comes from the board's object. */
  configure(props: Record<string, string>) {
    const board = props[OBJECT_PROP]
    if (board === this.uidOf || !this.chip.factory) return
    this.uidOf = board
    const [die, wafer, lot] = this.chip.factory.uid.words
    if (!board) return this.installUid([die, wafer, lot])
    // One lot, as chips off one reel: the place on the wafer and the wafer differ (RM0090 §39.1).
    const h = crc32(new TextEncoder().encode(board))
    const waferNumber = this.chip.line === "f446" ? 0x30 + ((h >>> 16) % 10) : 1 + ((h >>> 16) % 25)
    this.installUid([(h & 0xff) | (((h >>> 8) & 0xff) << 16), ((wafer & ~0xff) | waferNumber) >>> 0, lot])
  }

  private installFactoryBytes() {
    const factory = this.chip.factory
    if (!factory) return
    const viewAt = (addr: number) => {
      const where = this.bus.bytesAt(addr)!
      return new DataView(where.bytes.buffer, where.bytes.byteOffset + where.offset)
    }
    const otp = this.bus.bytesAt(factory.otp.base)!
    otp.bytes.fill(0xff, otp.offset, otp.offset + factory.otp.size)
    if (factory.otp.lockBytes) this.bus.memoryAt(factory.otp.base + factory.otp.size)!.bytes.fill(0xff, 0, factory.otp.lockBytes)
    this.installUid(factory.uid.words)
    for (const half of [factory.flashSizeKb, factory.vrefintCal, factory.tsCal1, factory.tsCal2, factory.packageData]) if (half) viewAt(half.at).setUint16(0, half.value, true)
  }

  /** A watchdog or SYSRESETREQ: the core restarts at the next slice boundary with the cause flagged. */
  private requestReset(cause: Exclude<ResetCause, "por">) {
    this.resetCause = cause
    this.cpu.requestReset()
    this.cpu.stop = true
  }

  // --- low-power modes (RM0090 §5.3) -----------------------------------------------------

  private enterDeepSleep() {
    const standby = this.pwr.standby()
    if (this.chip.wakePins) {
      this.sync(this.rtc)
      this.sync(this.flash)
      const pending = this.exti.pendingLines() || this.cpu.scs.pendingCount || (this.rtc.get("ISR") & 0x7f00)
      if (pending || (standby && this.pwr.wakePending())) {
        this.cpu.sleeping = this.cpu.deep = false
        return
      }
      if (this.flash.busy) {
        this.flash.stallOnRead(this.bus.flash.base)
        this.deferredSleep = true
        return
      }
    }
    // The nRST_STOP / nRST_STDBY option bytes turn the mode into a reset.
    if (standby ? this.flash.resetOnStandby() : this.flash.resetOnStop()) {
      this.requestReset("low-power")
      return
    }
    for (const c of [...this.lowPowerTimers, this.rtc]) this.sync(c)
    this.lowPower = standby ? "standby" : "stop"
    this.dwt.stopClock()
    this.refreshLptimClock()
    if (!standby) {
      this.sync(this.iwdg)
      this.iwdg.enterStop()
    }
    for (const c of [...this.synced.keys()]) {
      this.sync(c)
      if (c === this.rtc || (c === this.iwdg && this.flash.iwdgRunsInSleep(standby)) || c === this.oscillators || (c instanceof Lptim && !standby)) continue
      this.frozen.add(c)
      this.synced.delete(c)
    }
    if (standby) {
      this.pwr.stopPvdForStandby()
      this.standbyWakePin = -1
      for (const g of this.gpio) g.powerDown()
    }
    this.rcc.enterStop()
    this.pwr.enterStop()
    this.schedule()
  }

  /** A wake-up event ended a Stop: the regulator and HSI take their time, then the clocks resume. */
  private leaveDeepSleep() {
    if (!this.lowPower) return
    this.sync(this.rtc)
    const wake = this.chip.electrical.wakeup
    const seconds = this.lowPower === "standby" ? wake.standby : this.pwr.leaveStop(wake)
    this.cpu.cycles += Math.round(seconds * this.sliceHz)
    for (const c of this.frozen) this.synced.set(c, this.cpu.cycles)
    this.frozen.clear()
    this.lowPower = null
    this.dwt.startClock()
    this.releaseLptimInterrupt()
    this.refreshLptimClock()
    for (const t of this.tim) t.clockChanged()
    this.schedule()
  }

  private releaseLptimInterrupt() {
    if (!this.lptimInterruptHeldInStop) return
    this.lptimInterruptHeldInStop = false
    this.cpu.scs.raiseIrq(this.chip.lptim!.irq)
  }

  /** Standby ends in a reset after the regulator's wake-up time; PWR remembers it was one (SBF) and which WKUP pin did it. */
  private wakeFromStandby(pin: number, falling = false) {
    this.standbyWakePin = pin
    const wake = this.chip.electrical.wakeup
    this.cpu.cycles += Math.round((falling ? wake.standbyFalling ?? wake.standby : wake.standby) * this.sliceHz)
    this.requestReset("standby")
  }

  /** VDD below this holds the core in reset: the BOR level from the option bytes, else the POR threshold. */
  /**
   * What the circuit puts on the oscillator pins. Without a board the bench defaults apply
   * (the Nucleo's 8 MHz MCO into OSC_IN and an LSE crystal already running); a board or the
   * crystals wired to a bare chip replace them, null meaning nothing is there.
   */
  setClockSources(hse: ClockSource | null, lse: ClockSource | null) {
    this.rcc.hse = hse
    this.rcc.lse = lse
  }

  /** The system clock source and its rate, plus what is wrong with HSE/LSE if firmware waits on one. */
  clockStatus(): ClockStatus {
    const c = this.clocks
    const problems = this.rcc.clockProblems()
    const overdrive = this.pwr.overdriveActive()
    const apb = this.chip.apbLimitsMHz
    const [max1, max2] = overdrive && apb.overdrive ? apb.overdrive : apb.normal
    if (c.pclk1 > max1 * 1e6) problems.push(`PCLK1 exceeds ${max1} MHz`)
    if (c.pclk2 > max2 * 1e6) problems.push(`PCLK2 exceeds ${max2} MHz`)
    for (const spi of this.spi) {
      const problem = spi.clockProblem(this.vdda)
      if (problem) problems.push(problem)
      const sck = this.spiPadsOf.get(spi)?.find((p) => p.line === "SCK" && this.padHasAf(p.port, p.pin, p.af))
      const late = sck && spi.lateSckFeedback(this.gpio[sck.port].speed(sck.pin), spi.spec.apb === 1 ? c.pclk1 : c.pclk2)
      if (late) problems.push(late)
    }
    const maxSck = this.chip.electrical.spi1Pa5MaxHz
    if (maxSck && this.padHasAf(0, 5, 5) && this.spi[0].fullDuplexMasterHz > maxSck) problems.push(`SPI1 SCK on PA5 exceeds ${maxSck / 1e6} MHz in full duplex`)
    const limits = this.chip.scaleLimitsMHz
    if (limits) {
      const scale = this.pwr.voltageScale()
      const maximum = limits[scale - 1][overdrive ? 1 : 0]
      if (c.hclk > maximum * 1e6) problems.push(`PWR voltage scale ${scale} limits HCLK to ${maximum} MHz`)
    }
    if (this.chip.line === "f446" && (this.vdda < 1.8 || this.vdda > 3.6)) problems.push("STM32F446RE requires 1.8–3.6 V")
    if (this.chip.line === "f446" && this.vdda < 2.1 && this.cpu.flashTiming.prefetch) problems.push("FLASH prefetch requires at least 2.1 V")
    const rate = this.chip.flash.waitStates?.find(([min, , bound]) => bound === "exclusive" ? this.vdda > min : this.vdda >= min)
    if (rate && this.bus.memoryAt(this.cpu.pc)?.isFlash) {
      const threshold = this.chip.overdriveAboveVolts
      const maxMHz = threshold === undefined || !limits ? Infinity : limits[0][this.vdda > threshold ? 1 : 0]
      const hz = Math.min(c.hclk, maxMHz * 1e6)
      const minimum = Math.ceil(hz / (rate[1] * 1e6)) - 1
      if (this.cpu.flashTiming.latency < minimum) problems.push(`FLASH needs ${minimum} wait states at ${hz / 1e6} MHz and ${this.vdda} V`)
    }
    return { source: c.source, pllSource: this.rcc.pllSource(), sysclk: c.sysclk, hse: this.rcc.hse, lse: this.rcc.lse, problems, waiting: this.rcc.waitsForClock() }
  }

  get porThreshold() {
    return this.chip.electrical.bor?.falling[this.flash.borLevel] ?? this.flash.borThreshold()
  }

  get porRelease() {
    return this.chip.electrical.bor?.rising[this.flash.borLevel] ?? this.porThreshold
  }

  get coreVoltage() {
    const regulator = this.chip.electrical.coreRegulator
    if (!regulator || this.lowPower === "standby") return 0
    return regulator.byScale?.[this.pwr.voltageScale() - 1] ?? regulator.volts
  }

  /** Where the core is, power-wise: running, in Sleep after WFI/WFE, or in a deep sleep. */
  get powerMode(): PowerMode {
    if (this.lowPower) return this.lowPower
    return this.cpu.sleeping ? "sleep" : "run"
  }

  private meterShares(meter: { cycles: number; sleep: number; flashCharge: number; flashAmps: number }) {
    if (this.flash.onBusyCycles) this.sync(this.flash)
    const dc = this.cpu.cycles - meter.cycles
    const ds = this.cpu.sleepCycles - meter.sleep
    const dq = this.flashCharge - meter.flashCharge
    meter.cycles = this.cpu.cycles
    meter.sleep = this.cpu.sleepCycles
    meter.flashCharge = this.flashCharge
    if (dc > 0) meter.flashAmps = dq / dc
    this.share.asleep = dc > 0 ? ds / dc : this.cpu.sleeping ? 1 : 0
    this.share.flashAmps = meter.flashAmps
    return this.share
  }

  /**
   * Typical supply current, A, for the mode and clock: the datasheet's figures, run and sleep
   * blended by how much of the time the core slept (`asleep`, 0–1). Not an activity model —
   * the same value for a busy loop and for a NOP loop.
   */
  private supplyOf(asleep: number, flashAmps = 0): number {
    const e = this.chip.electrical
    if (e.supply) return this.supplyFromTables(e.supply, asleep, flashAmps)
    if (this.lowPower === "standby") return e.idd.standby
    if (this.lowPower === "stop") return e.idd[this.pwr.stopKind()] ?? e.idd.stopLp
    const mhz = this.clocks.hclk / 1e6
    const run = e.idd.run[0] + e.idd.run[1] * mhz
    const sleep = e.idd.sleep[0] + e.idd.sleep[1] * mhz
    return run * (1 - asleep) + sleep * asleep
  }
  private supplyFromTables(t: SupplyTables, asleep: number, flashAmps: number): number {
    const state = this.supplyState(t)
    if (this.lowPower === "standby") return standbyAmps(t, state, this.vdda)
    const pwrCr = this.pwr.regs[0]
    if (this.lowPower === "stop") return stopAmps(t, state, (pwrCr & 1) !== 0, (pwrCr & (1 << 9)) !== 0, this.vdda, this.pwr.stopKind() === "stopUd")
    return this.supplyRunAmps * (1 - asleep) + this.supplySleepAmps * asleep + flashAmps
  }

  private runPath(t: SupplyTables): SupplyState["runPath"] {
    const pc = this.cpu.pc
    const art = (this.flash.regs[0] & (1 << 9)) !== 0
    const axiFlash = pc >= FLASH_BASE && pc < FLASH_END
    const memory = axiFlash ? this.bus.flash : this.bus.memoryAt(pc)
    if (t.runPrefetch && art && this.cpu.flashTiming.prefetch && memory?.isFlash) return "runPrefetch"
    if (!t.runPaths) return art || memory?.kind === "ram" ? "runFromCacheOrRam" : "runUncached"
    if (memory?.name === "ITCM") return "itcmRam"
    if (memory?.isFlash && !axiFlash) {
      if (art) return "runFromCacheOrRam"
      return this.flash.dualBank ? "dualItcm" : "runUncached"
    }
    if (this.cpu.scs.ccr & (1 << 17)) return "runFromCacheOrRam"
    return axiFlash && this.flash.dualBank ? "dualAxi" : "axi"
  }

  private enabledDmaStreams(controller: number): number {
    const regs = this.dma[controller].regs
    let enabled = 0
    for (let stream = 0; stream < 8; stream++) enabled += regs[(0x10 + 0x18 * stream) >>> 2] & 1
    return enabled
  }

  private supplyState(t: SupplyTables): SupplyState {
    let adcOn = 0
    let converting = 0
    for (let i = 0; i < this.adc.length; i++) {
      if (this.adc[i].regs[0x08 >>> 2] & 1) adcOn |= 1 << i
      if (this.adc[i].converting) converting |= 1 << i
    }
    let i2s = 0
    for (let i = 0; i < this.spi.length; i++) if (this.spi[i].regs[0x1c >>> 2] & (1 << 11)) i2s |= 1 << i
    const path = this.runPath(t)
    const hclk = this.clocks.hclk
    const dma1 = t.dmaPerStream ? this.enabledDmaStreams(0) : 0
    const dma2 = t.dmaPerStream ? this.enabledDmaStreams(1) : 0
    const k = this.supplyKey
    const fresh =
      this.supplyNow !== null &&
      k[0] === this.rcc.changes &&
      k[1] === this.rcc.version &&
      k[2] === this.pwr.regs[0] &&
      k[3] === this.pwr.regs[1] &&
      k[4] === this.flash.regs[0] &&
      k[5] === this.syscfg.regs[0x20 >>> 2] &&
      k[6] === this.dac.regs[0] &&
      k[7] === adcOn &&
      k[8] === converting &&
      k[9] === i2s &&
      this.supplyNow.runPath === path &&
      k[10] === hclk &&
      k[11] === this.vdda &&
      k[12] === (this.rcc.hse?.hz ?? 0) &&
      k[13] === dma1 &&
      k[14] === dma2
    if (fresh) return this.supplyNow!
    k[0] = this.rcc.changes
    k[1] = this.rcc.version
    k[2] = this.pwr.regs[0]
    k[3] = this.pwr.regs[1]
    k[4] = this.flash.regs[0]
    k[5] = this.syscfg.regs[0x20 >>> 2]
    k[6] = this.dac.regs[0]
    k[7] = adcOn
    k[8] = converting
    k[9] = i2s
    k[10] = hclk
    k[11] = this.vdda
    k[12] = this.rcc.hse?.hz ?? 0
    k[13] = dma1
    k[14] = dma2
    const state = this.readSupplyState(t, adcOn, converting, path)
    if (t.dmaPerStream) state.dmaStreams = [dma1, dma2]
    this.supplyNow = state
    this.supplyRunAmps = runAmps(t, state, this.vdda)
    this.supplySleepAmps = sleepAmps(t, state, this.vdda)
    return state
  }

  private readSupplyState(t: SupplyTables, adcOn: number, converting: number, runPath: SupplyState["runPath"]): SupplyState {
    const r = this.rcc.regs
    const cr = r[0]
    const bdcr = r[0x70 >>> 2]
    const c = this.clocks
    const bonded = this.bonded!
    const reg = (offset: number) => r[offset >>> 2]
    const i2sMode = (name: string) => ((this.spi.find((x) => x.spec.name === name)?.regs[0x1c >>> 2] ?? 0) & (1 << 11)) !== 0
    const dacCr = this.dac.regs[0]
    const count = (mask: number) => {
      let n = 0
      for (let m = mask; m; m &= m - 1) n++
      return n
    }
    return {
      hclk: c.hclk,
      pclk1: c.pclk1,
      pclk2: c.pclk2,
      enabled: { AHB1ENR: reg(0x30) & bonded.AHB1ENR, AHB2ENR: reg(0x34) & bonded.AHB2ENR, AHB3ENR: reg(0x38) & bonded.AHB3ENR, APB1ENR: reg(0x40) & bonded.APB1ENR, APB2ENR: reg(0x44) & bonded.APB2ENR },
      enabledInSleep: { AHB1ENR: reg(0x50), AHB2ENR: reg(0x54), AHB3ENR: reg(0x58), APB1ENR: reg(0x60), APB2ENR: reg(0x64) },
      scale: this.chip.scaleLimitsMHz ? this.pwr.voltageScale() : this.pwr.regs[0] & (1 << 14) ? 1 : 2,
      runPath,
      sleepFlashOff: (this.pwr.regs[0] & (1 << 20)) !== 0,
      hsi: (cr & 1) !== 0,
      hseCrystal: (cr & (1 << 16)) !== 0 && (cr & (1 << 18)) === 0 && (!t.analog.hseHz || this.rcc.hse?.hz === t.analog.hseHz),
      lsi: (reg(0x74) & 1) !== 0,
      lse: (bdcr & 1) !== 0 && (bdcr & (1 << 2)) === 0,
      lseDrive: (bdcr >>> 3) & 3,
      backupRegulator: this.pwr.backupRegulatorOn(),
      pllVco: cr & (1 << 24) ? this.rcc.pllVcoHz() : null,
      pllDrivesHclk: c.source === "PLL",
      plli2sVco: cr & (1 << 26) ? this.rcc.plli2sVcoHz() : null,
      pllsaiVco: cr & (1 << 28) ? this.rcc.pllsaiVcoHz() : null,
      i2sMode: { 2: i2sMode("SPI2"), 3: i2sMode("SPI3") },
      adcsOn: count(adcOn),
      adcsConverting: count(converting),
      dacChannels: (dacCr & 1) + ((dacCr >>> 16) & 1),
      compensationCell: (this.syscfg.regs[0x20 >>> 2] & 1) !== 0,
    }
  }

  backupDomainState(): number {
    const bdcr = this.rcc.regs[0x70 >>> 2]
    const lse = (bdcr & 1) && !(bdcr & (1 << 2)) ? BACKUP_LSE | (((bdcr >>> 3) & 3) << BACKUP_DRIVE_SHIFT) : 0
    return (this.pwr.backupRegulatorOn() ? BACKUP_REGULATOR : 0) | lse
  }

  backupDomainCurrent(vbat: number): number {
    const t = this.chip.electrical.supply
    return t ? backupDomainAmps(t, this.backupDomainState(), vbat) : 0
  }

  /** Supply current, A, averaged over the cycles since the previous call (the board's load). */
  supplyCurrent(): number {
    const { asleep, flashAmps } = this.meterShares(this.supplyMeter)
    return this.supplyOf(asleep, flashAmps)
  }
  supplyLoad(): number {
    const cycles = this.cpu.cycles - this.loadMeter.cycles
    const { asleep, flashAmps } = this.meterShares(this.loadMeter)
    const k = -Math.expm1(-cycles / this.clocks.hclk / LOAD_AVERAGED_OVER_SECONDS)
    this.loadAsleep += (asleep - this.loadAsleep) * k
    if (Math.abs(this.loadAsleep - this.loadSleepShare) > LOAD_SHARE_HYSTERESIS * LOAD_SLEEP_SHARE_STEP) this.loadSleepShare = Math.round(this.loadAsleep / LOAD_SLEEP_SHARE_STEP) * LOAD_SLEEP_SHARE_STEP
    const amps = this.supplyOf(this.loadSleepShare, flashAmps)
    if (!this.chip.electrical.supply) return amps
    const vdd = Math.min(SUPPLY_TABLES_VDD_MAX, Math.max(SUPPLY_TABLES_VDD_MIN, this.vdda))
    this.loadVdd = Number.isNaN(this.loadVdd) ? vdd : this.loadVdd + (vdd - this.loadVdd) * k
    if (Number.isNaN(this.loadVddShare) || Math.abs(this.loadVdd - this.loadVddShare) > LOAD_SHARE_HYSTERESIS * LOAD_VDD_STEP) this.loadVddShare = Math.round(this.loadVdd / LOAD_VDD_STEP) * LOAD_VDD_STEP
    return (amps * this.chip.electrical.vdd) / this.loadVddShare
  }
  /** The power line for the inspector: mode, sleep duty since the last call, and the current estimate. */
  powerStatus(): PowerStatus {
    const { asleep: measured, flashAmps } = this.meterShares(this.statusMeter)
    const asleep = this.lowPower ? 1 : measured
    const kind = this.pwr.stopKind()
    return { mode: this.powerMode, asleep, current: this.supplyOf(asleep, flashAmps), regulator: kind === "stop" ? "main" : kind === "stopLp" ? "low-power" : "under-drive" }
  }

  /**
   * Reset. A power-on ("por", the default: firmware load, the board's VDD coming up) clears
   * everything — unless `backup` says VBAT held the backup domain (RTC, backup registers,
   * BDCR) through the outage; a system reset keeps it too and leaves the cause in RCC's CSR
   * reset flags. A Standby exit is a reset too, flagged in PWR rather than RCC.
   */
  /**
   * Time passed with VDD off and VBAT on: the RTC counts on if its clock is the LSE (the LSI
   * and HSE die with VDD). Called once when VDD returns, with the length of the outage.
   */
  runOnBattery(seconds: number) {
    if (seconds <= 0 || ((this.rcc.get("BDCR") >>> 8) & 3) !== 1) return
    this.rtc.refreshClock()
    this.rtc.tickSeconds(seconds)
  }

  reset(cause: ResetCause = "por", opts: { backup?: boolean; supplyKept?: boolean } = {}) {
    this.sync(this.rtc)
    const backupSramKept = this.backupSramSurvives(cause, opts)
    // VDD back with VBAT still up: everything restarts but the backup domain stays as it was.
    this.rcc.powerOn = this.rtc.powerOn = cause === "por" && !opts.backup
    const vddCameUp = cause === "por" && !opts.supplyKept
    this.rcc.resetKind = cause === "standby" ? "standby" : vddCameUp ? "power" : "system"
    this.pwr.powerOn = vddCameUp
    this.iwdg.standbyReset = cause === "standby"
    this.pwr.standbyReset = cause === "standby"
    this.pwr.resetPin = cause === "por"
    this.dbgmcu.retain = !!this.chip.core.retainDebug && !vddCameUp
    this.pwr.backupDomainReset = cause === "por" && !opts.backup
    if (cause === "por") {
      this.resets = 0
      this.lastReset = null
      if (!opts.supplyKept) this.backupKept = !!opts.backup
    } else {
      this.resets++
      this.lastReset = cause
    }
    const ramKeepsItsCharge = this.chip.line === "f446" && cause !== "por" && cause !== "standby"
    this.bus.resetRam(ramKeepsItsCharge)
    if (this.firmware) for (const seg of this.firmware.segments) if (this.bus.memoryAt(seg.addr)?.kind === "ram") this.bus.load(seg.addr, seg.data)
    this.bus.resetPeripherals()
    this.refreshOscillatorPins()
    if (this.syscfg instanceof F76xSyscfg) {
      this.bus.swapFlashBanks(false)
      this.syscfg.set("MEMRMP", Number(this.flash.selectAdd1(this.boot0)))
    }
    if (!backupSramKept) this.bkpsram?.loseContents()
    if (cause === "standby") {
      this.pwr.flagStandbyExit(this.standbyWakePin)
      if (this.chip.wakePins) {
        this.pwr.onWakePins(this.pwr.get("CSR"))
        this.pwr.sampleWake()
      }
    } else this.rcc.flagReset((1 << 26) | SYSTEM_RESET_FLAGS[cause])
    this.synced.clear()
    this.frozen.clear()
    this.lowPower = null
    this.lptimInterruptHeldInStop = false
    for (const meter of [this.supplyMeter, this.statusMeter, this.loadMeter]) meter.cycles = meter.sleep = meter.flashCharge = meter.flashAmps = 0
    this.loadAsleep = this.loadSleepShare = this.flashCharge = this.stallPending = this.stallPendingCharge = 0
    this.supplyNow = null
    if (cause === "por") this.padQueue.length = 0
    this.digitalOut.length = 0
    this.digitalLevel.clear()
    this.digitalPull.clear()
    this.dacOut.clear()
    this.afHigh.clear()
    this.cpu.nextEventCycle = Infinity
    this.time = 0
    this.sliceStart = 0
    this.clockVersion = -1
    this.cpu.resetRequested = false
    this.deferredSleep = false
    this.cpu.waitForFetch = undefined
    this.voltageDelay = vddCameUp ? this.chip.electrical.powerOnDelay ?? 0 : 0
    if (this.firmware) {
      const vector = this.flash.bootAddress(this.boot0, this.gpio[1].inputLevel(2))
      // The F4 aliases the booted memory at address 0 (the F7 keeps its fixed ITCM map).
      if (this.chip.boot === "pins") {
        const booted = vector === 0x20000000 ? "sram" : vector === this.chip.flash.system.base ? "system" : "flash"
        this.bus.remap(booted)
        if (this.chip.bootVector === 0) this.refreshFlashRanges()
        this.syscfg.bootedFrom(booted)
      }
      this.cpu.reset(this.chip.bootVector === 0 ? 0 : vector)
      if (this.chip.flash.bankSelect && this.bus.memoryAt(vector)?.name === "SYSTEM") this.unmodelled.feature("system bootloader and dual-bank image selection")
      else if (vector === this.chip.flash.system.base) this.unmodelled.feature("system bootloader (BOOT0 high)")
      if (this.flash.iwdgHardware()) this.iwdg.hardwareStart()
      if (this.flash.wwdgHardware()) this.wwdg.writeWord(0, 0xff)
    } else this.cpu.halted = new CpuHalt("fault", "no firmware loaded", 0)
    this.cpu.dbg?.onReset()
    // The PC on the USB cable lives on through the reset: back on the schedule from the core's new cycle 0.
    this.synced.set(this.usbLink, this.cpu.cycles)
    if (this.chip.ethernet) {
      this.eth.reset()
      this.eth.phy?.reset(0)
      this.synced.set(this.eth, this.cpu.cycles)
    }
    if (this.iwdg.cyclesUntilEvent() !== Infinity) this.synced.set(this.iwdg, this.cpu.cycles)
    if (this.rtc.running) this.synced.set(this.rtc, this.cpu.cycles)
    // VBUS on PA9 and what the board holds D+ at are read afresh: a worker core is sent a pad's voltage
    // only when it changes, and a board's RTS or DISC pull-up can hold D+ at the same level through the
    // power cycle. The host looks at the line itself, whatever the core last told it.
    const vbus = this.analogRead(this.otgVbusPad) ?? 0
    this.otgVbusValid = vbus >= VBUS_VALID_VOLTS
    this.otgVbusEnded = this.otg.profile.gccfg === "f446" && vbus < B_SESSION_END_VOLTS
    this.otgDpHigh = (this.analogRead(this.otgDpPad) ?? 0) >= DP_ATTACH_VOLTS
    this.otg.lineChanged()
    this.usbHost.wake(this.now)
    this.schedule()
  }

  private refreshLptimClock(hclk = this.rcc.clocks().hclk) {
    for (const timer of this.lowPowerTimers) {
      const clock = this.rcc.lptimClock(this.lowPower !== null, timer.spec)
      timer.setClock(clock.hz, hclk, clock.enabled, clock.operational && this.lowPower !== "standby")
    }
  }

  private driveLptim(timer: Lptim, level: boolean, lag: number, port?: number) {
    for (const p of timer.spec.pads) {
      if (p.signal !== "OUT") continue
      const pad = parsePad(p.pad)!
      if (port !== undefined && port !== pad.port) continue
      if (!this.padHasAf(pad.port, pad.pin, p.af)) continue
      this.gpio[pad.port].setAfOutput(pad.pin, level, true)
      this.trackAf(pad.port, pad.pin, level)
      const key = pad.port * 16 + pad.pin
      if (this.digitalWatch.has(key) && this.digitalLevel.get(key) !== level) {
        this.digitalLevel.set(key, level)
        this.emit(pad, level, this.now - lag)
      }
    }
  }

  get clocks(): ClockTree {
    if (this.clockVersion !== this.rcc.version || !this.clocksCache) {
      const c = this.rcc.clocks()
      this.clocksCache = c
      this.clockVersion = this.rcc.version
      for (const t of this.tim) t.setClock(t.spec.apb === 1 ? c.timclk1 : c.timclk2, c.hclk, t.spec.apb === 1 ? c.pclk1 : c.pclk2)
      const l4 = this.rcc instanceof L4Rcc ? this.rcc : null
      for (const [i, u] of this.usart.entries()) {
        const pclk = u.spec.apb === 1 ? c.pclk1 : c.pclk2
        u.setClock(this.rcc.kernelHz(2 * i, c, pclk), c.hclk)
      }
      for (const x of this.spi) x.setClock(x.spec.apb === 1 ? c.pclk1 : c.pclk2, c.hclk)
      for (const [i, x] of this.i2c.entries()) x.setClock(this.rcc.kernelHz((l4 ? 12 : 16) + 2 * i, c, c.pclk1, true), c.hclk)
      for (const a of this.adc) a.setClock(l4 ? l4.adcHz(c.sysclk) : c.pclk2, c.hclk)
      const lsiReady = !!(this.rcc.get("CSR") & 2)
      if (this.iwdg.lsiRunning !== lsiReady) {
        this.sync(this.iwdg)
        this.iwdg.lsiRunning = lsiReady
      }
      this.iwdg.setClock(c.hclk, c.pclk1)
      this.flash.setClock(c.hclk)
      for (const can of this.can) can.apbCycles = c.hclk / c.pclk1
      this.dac.apbCycles = c.hclk / c.pclk1
      this.wwdg.setClock(c.pclk1, c.hclk)
      this.rtc.setClock(c.hclk, c.pclk1)
      this.rtc.refreshClock()
      this.refreshLptimClock(c.hclk)
      this.ltdc.setClock(c.hclk)
      if (this.oscillators) this.setActive(this.oscillators, this.rcc.secondsUntilOscillatorReady() !== Infinity)
    }
    return this.clocksCache
  }

  /** Firmware loaded, not halted, and not stopped by the debugger. */
  get running() {
    return this.firmware !== null && this.cpu.halted === null && !this.cpu.dbg?.stop
  }

  /**
   * Advance by `seconds` of simulated time. The core clock may change on the way (RCC writes),
   * so time is accounted in slices. Returns false once the core has halted.
   */
  run(seconds: number): boolean {
    return this.runUntil(this.time + seconds)
  }

  /**
   * Advance until simulated time `end`; a caller driving the core from an external clock uses
   * this so an instruction's overshoot in one call is absorbed by the next, not compounded.
   */
  runUntil(end: number): boolean {
    if (!this.running) return false
    for (const g of this.gpio) g.settleDrains()
    try {
      while (this.time < end) {
        if (this.voltageDelay > 0) {
          const elapsed = Math.min(end - this.time, this.voltageDelay)
          this.time += elapsed
          this.voltageDelay -= elapsed
          this.rcc.settle()
          this.schedule()
          continue
        }
        if (this.stallPending > 0) {
          this.waitOnFlash(end)
          if (this.cpu.resetRequested) return this.restart(end)
          if (this.edgeAwaitsDelivery()) {
            this.cpu.stop = false
            return true
          }
          continue
        }
        const hz = this.clocks.hclk
        const version = this.rcc.version
        // Run in slices small enough that a clock switch mid-way costs little accuracy.
        const cycles = Math.max(1, Math.round((end - this.time) * hz))
        const slice = Math.min(cycles, MAX_SLICE_CYCLES)
        // Cycles added between slices (a Standby wake-up from a pad edge) count in this one.
        const before = this.sliceStart
        this.sliceHz = hz
        if (!this.overdueEventStops()) this.cpu.run(slice)
        const spent = this.cpu.cycles - before
        this.time += spent / hz
        this.sliceStart = this.cpu.cycles
        // A breakpoint halts the core without spending cycles; stop instead of spinning.
        if (this.cpu.halted) return false
        // Stopped for the debugger (a breakpoint, a finished step): the slice ends here.
        if (this.cpu.dbg?.stop) return false
        if (this.cpu.resetRequested) return this.restart(end)
        if (this.cpu.stop) {
          this.cpu.stop = false
          // A clock change: the slice ended so the next one runs at the new rate.
          if (this.clockDirty || this.stallPending > 0 || this.voltageDelay > 0) {
            this.clockDirty = false
            continue
          }
          // An edge went out and the owner wants to pass it on before this core runs further.
          return true
        }
        void version
      }
    } catch (e) {
      if (!(e instanceof CpuHalt)) this.cpu.halted = emulatorError(e, this.cpu.pc)
      return false
    }
    return true
  }

  private restart(end: number) {
    const cause = this.resetCause === "por" ? "system" : this.resetCause
    this.resetCause = "por"
    // The timeline goes on across the reset (only the core's own clock restarts).
    const now = this.time
    const undelivered = this.digitalOut.slice()
    this.reset(cause)
    this.digitalOut.unshift(...undelivered)
    this.time = Math.max(end, now)
    return true
  }

  private cyclesUntilFlashIsFree() {
    if (!this.flash.timed) return Math.ceil(this.stallPending * this.clocks.hclk)
    this.sync(this.flash)
    return this.flash.busy ? this.flash.cyclesUntilEvent() : 0
  }

  private waitOnFlash(end: number) {
    const hz = this.clocks.hclk
    this.sliceHz = hz
    const untilEvent = Math.min(this.cpu.nextEventCycle, this.cpu.scs.systDue) - this.cpu.cycles
    const cycles = Math.max(1, Math.min(Math.round(Math.min(this.stallPending, end - this.time) * hz), untilEvent))
    const seconds = Math.min(this.stallPending, cycles / hz)
    const amps = this.stallPendingCharge / this.stallPending
    this.cpu.cycles += cycles
    this.flashCharge += cycles * amps
    this.stallPendingCharge = Math.max(0, this.stallPendingCharge - seconds * amps)
    this.stallPending = Math.max(0, this.stallPending - seconds)
    if (this.stallPending < 0.5 / hz) this.stallPending = this.stallPendingCharge = 0
    this.time += cycles / hz
    this.sliceStart = this.cpu.cycles
    this.sync(this.flash)
    this.cpu.service()
    if (!this.stallPending && this.deferredSleep) {
      this.deferredSleep = false
      this.enterDeepSleep()
    }
  }

  /**
   * Run up to `n` of the loop's steps in one go, as the loop would one at a time (step `j`
   * ends at the loop's clock `time` plus `j` steps, less `base`), while nothing the loop
   * reads changes: the pads, the supply current (`idd` before the first step), an edge out, a
   * stop. The step where something did change, or the `n`th, is the last one run; `quiet` is
   * asked after each step before it and makes it the last by returning false. Returns the
   * steps run; `stepIdd` is the last step's supply current, which the loop takes instead of
   * reading the meter again.
   */
  runSteps(time: number, base: number, dt: number, n: number, idd: number, quiet: () => boolean): number {
    const version = this.padVersion()
    let t = time
    for (let k = 1; ; k++) {
      const end = t + dt - base
      this.runUntil(end)
      this.stepIdd = this.supplyLoad()
      if (k >= n || !this.running || this.time < end || this.digitalOut.length !== 0 || this.padVersion() !== version || this.stepIdd !== idd || !quiet()) return k
      t += dt
    }
  }
  stepIdd = 0

  // --- clocked peripherals ---------------------------------------------------------------
  //
  // Timers and serial shifters are not ticked per instruction. Each active one remembers the
  // core cycle it was last advanced to; it is caught up when its registers are touched, when a
  // pin it listens to changes, and when its next event comes due — the core keeps the earliest
  // due cycle of all of them in `nextEventCycle`, one compare per instruction.

  /** Advance an active peripheral to the present core cycle. */
  private sync(c: Clocked) {
    this.advance(c, this.cpu.cycles)
  }
  private advance(c: Clocked, toCycle: number) {
    const caughtUpTo = this.synced.get(c)
    if (caughtUpTo === undefined || toCycle <= caughtUpTo) return
    this.synced.set(c, toCycle)
    c.tick(toCycle - caughtUpTo)
  }
  private syncAtEdge(c: Clocked, applyEdge: () => void) {
    const lateSeconds = this.eventTime === null ? 0 : Math.max(0, this.now - this.eventTime)
    const edgeCycle = this.cpu.cycles - Math.round(lateSeconds * this.sliceHz)
    this.advance(c, edgeCycle)
    const wasActive = this.synced.has(c)
    applyEdge()
    if (!wasActive && this.synced.has(c)) this.synced.set(c, edgeCycle)
  }
  /** Point the core at the earliest pending event. */
  private schedule() {
    let next = Infinity
    for (const [c, caughtUpTo] of this.synced) {
      const due = caughtUpTo + c.cyclesUntilEvent()
      if (due < next) next = due
    }
    if (this.padQueue.length) {
      const due = this.cpu.cycles + Math.max(1, Math.ceil((this.padQueue[0].time - this.now) * this.sliceHz))
      if (due < next) next = due
    }
    this.cpu.nextEventCycle = next
  }
  /** Apply every scheduled pad change whose time has come. */
  private drainPadQueue() {
    const now = this.now
    while (this.padQueue.length && this.padQueue[0].time <= now + 1e-12) {
      const ev = this.padQueue.shift()!
      this.eventTime = ev.time
      this.setPad(ev.pad, ev.level)
      this.eventTime = null
    }
  }
  private setActive(c: Clocked, on: boolean) {
    if (on) {
      if (!this.synced.has(c)) this.synced.set(c, this.cpu.cycles)
    } else this.synced.delete(c)
    this.schedule()
  }

  // --- DMA requests ----------------------------------------------------------------------

  /** A peripheral's request line fired (or turned on): every stream routed to it gets one. */
  private dmaRequest(source: string, atCycle = this.cpu.cycles) {
    for (const d of this.dma) {
      this.advance(d, atCycle)
      const wasActive = this.synced.has(d)
      d.request(source)
      if (!wasActive && this.synced.has(d)) this.synced.set(d, atCycle)
    }
    this.schedule()
  }

  /** A timer event by name ("TIM3_UP", "TIM2_TRGO", "TIM1_CH2"): the ADC and DAC triggers that name it. */
  private timerEvent(name: string, edge: number, atCycle = this.cpu.cycles) {
    for (const a of this.adc) {
      if (a instanceof Adc && a.busEnabled && !a.busEnabled()) continue
      if (a.regularTrigger !== name && a.injectedTrigger !== name) continue
      this.sync(a)
      if (a instanceof Adc) a.trigger(name, edge)
      else a.trigger(name)
    }
    if (edge & 1) this.dacEvent(name, atCycle)
    this.schedule()
  }
  private dacEvent(name: string, atCycle = this.cpu.cycles) {
    if (this.dac.busEnabled && !this.dac.busEnabled()) return
    if (this.dac.triggerOf(0) !== name && this.dac.triggerOf(1) !== name) return
    for (const d of this.dma) this.advance(d, atCycle)
    this.dacTriggerCycle = atCycle
    this.dac.trigger(name)
    this.dacTriggerCycle = null
  }
  private dacTriggerCycle: number | null = null

  /** Current level of a level-type request line; null for pulse sources (timers) and the unmodelled. */
  private dmaLevel(source: string): boolean | null {
    if (source === "DAC1" || source === "DAC2") return this.dac.dmaLevel(source === "DAC1" ? 0 : 1)
    const m = /^((?:USART|UART|LPUART)\d)_(TX|RX)$/.exec(source)
    if (m) {
      const u = this.usart.find((x) => x.spec.name === m[1])
      return u ? u.dmaLevel(m[2] === "TX" ? "tx" : "rx") : null
    }
    const i2c = /^(I2C\d)_(TX|RX)$/.exec(source)
    if (i2c) {
      const x = this.i2c.find((x) => x.spec.name === i2c[1])
      return x?.onDmaRequest ? x.dmaLevel(i2c[2] === "TX" ? "TX" : "RX") : null
    }
    const sp = /^(SPI\d)_(TX|RX)$/.exec(source)
    if (sp) {
      const x = this.spi.find((y) => y.spec.name === sp[1])
      return x ? x.dmaLevel(sp[2] === "TX" ? "tx" : "rx") : null
    }
    return null
  }

  // --- pads ------------------------------------------------------------------------------

  /**
   * The serial lines as the firmware set them up, each with the pads it may use and how each pad is
   * switched now ("AF7" routed to it, or "input"/"output"/"analog"/another AF): what tells a silent
   * PC port's story.
   */
  uartLines(): UsartLine[] {
    const MODES = ["input", "output", "AF", "analog"] as const
    return this.usart.map((u) => {
      const f = u.lineFormat()
      const pads = (this.usartPadsOf.get(u) ?? []).map((p) => {
        const g = this.gpio[p.port]
        const m = g.mode(p.pin)
        return { pad: { port: p.port, pin: p.pin }, dir: p.dir, af: p.af, routed: m === 2 && g.af(p.pin) === p.af, mode: m === 2 ? `AF${g.af(p.pin)}` : MODES[m] }
      })
      return { name: u.spec.name, ...f, pads }
    })
  }

  /**
   * The I²C and SPI blocks switched on, each with the pads routed to it now (MODER = AF and AFR its
   * function): what the firmware says the wires carry, whatever is wired to them (B11, T2).
   */
  busLines(): BusLine[] {
    const out: BusLine[] = []
    for (const x of this.i2c) {
      if (!x.on) continue
      const pads = (this.i2cPadsOf.get(x) ?? []).filter((p) => this.padHasAf(p.port, p.pin, p.af)).map((p) => ({ pad: { port: p.port, pin: p.pin }, role: p.line === "SDA" ? ("sda" as const) : ("scl" as const) }))
      if (pads.length) out.push({ name: x.spec.name, protocol: "i2c", pads })
    }
    const SPI_ROLE = { SCK: "sck", MOSI: "mosi", MISO: "miso", NSS: "cs" } as const
    for (const x of this.spi) {
      if (!x.spiOn) continue
      const pads = (this.spiPadsOf.get(x) ?? []).flatMap((p) => {
        if (p.line === "MCK" || !this.padHasAf(p.port, p.pin, p.af)) return []
        // NSS managed in software (SSM): the pad is not the block's, whatever its AF says.
        if (p.line === "NSS" && x.softNss) return []
        return [{ pad: { port: p.port, pin: p.pin }, role: SPI_ROLE[p.line as keyof typeof SPI_ROLE] }]
      })
      if (pads.length) out.push({ name: x.spec.name, protocol: "spi", pads })
    }
    return out
  }

  private padHasAf(port: number, pin: number, af: number) {
    const g = this.gpio[port]
    return g?.mode(pin) === 2 && g.af(pin) === af
  }

  /** The alternate function a pad is switched to, or null while it is a plain GPIO/analog pin. */
  padAf(p: PadRef): number | null {
    const g = this.gpio[p.port]
    return g.mode(p.pin) === 2 ? g.af(p.pin) : null
  }

  /** What the PC does on the board's USB (the cable, a port opened, bytes typed), taken at the core's present. */
  usbCommand(cmd: UsbCommand) {
    this.sync(this.usbLink)
    this.usbHost.command(cmd, this.now)
    this.otg.lineChanged()
    this.schedule()
  }
  private readonly otgVbusPad = parsePad(OTG_FS_PADS.vbus)!
  private otgVbusValid = false
  private otgVbusEnded = false
  private readonly otgDpPad = parsePad(OTG_FS_PADS.dp)!
  private otgDpHigh = false
  /**
   * The circuit moved a pad's voltage. PA9 crossing the B-session threshold is VBUS arriving or
   * leaving on a board that wires it there (a Discovery's CN5): the OTG core's comparator sees it
   * at once, so with VBUS sensing on the pull-up follows without waiting for a register write.
   */
  analogChanged(pad: PadRef, volts: number) {
    let changed = false
    if (pad.port === this.otgVbusPad.port && pad.pin === this.otgVbusPad.pin) {
      const valid = volts >= VBUS_VALID_VOLTS
      const ended = this.otg.profile.gccfg === "f446" && volts < B_SESSION_END_VOLTS
      if (valid !== this.otgVbusValid || ended !== this.otgVbusEnded) {
        this.otgVbusEnded = ended
        this.otgVbusValid = valid
        changed = true
      }
    }
    // D+ held up by the board's own circuit (an Olimex H405's DISC pull-up, a bridge's RTS on PA12): the PC sees that too.
    if (pad.port === this.otgDpPad.port && pad.pin === this.otgDpPad.pin) {
      const high = volts >= DP_ATTACH_VOLTS
      if (high !== this.otgDpHigh) {
        this.otgDpHigh = high
        changed = true
      }
    }
    if (!changed) return
    this.sync(this.usbLink)
    this.otg.lineChanged()
    this.schedule()
  }
  /** The PC's view of the native USB port and what keeps it from working. */
  usbStatus(): import("@/sim/core-host").UsbStatus {
    const h = this.usbHost
    const o = this.otg.status()
    return { state: h.state, pulledUp: o.pulledUp, device: h.device, failure: h.failure, problems: o.problems }
  }
  /** The board's Ethernet: its PHY, the cable, a frame off it. Taken at the core's present. */
  ethCommand(cmd: EthCommand) {
    if (!this.chip.ethernet) return
    const eth = this.eth
    this.sync(eth)
    switch (cmd.kind) {
      case "phy": {
        this.ethPads = Object.fromEntries(Object.entries(cmd.pads).map(([line, pad]) => [line, parsePad(pad)!])) as NonNullable<typeof this.ethPads>
        eth.phy = new Lan8742a(cmd.model)
        eth.phy.onChange = () => {
          const link = eth.phy?.link() ?? null
          const lights = JSON.stringify(link)
          if (lights === this.ethLights) return
          this.ethLights = lights
          this.ethEvents.push({ kind: "link", mbps: link?.mbps ?? null })
        }
        break
      }
      case "power":
        if (eth.phy) {
          eth.phy.powered = cmd.on
          eth.phy.reset(this.now)
        }
        break
      case "link":
        eth.phy?.plug(cmd.partner, this.now)
        break
      case "frame":
        eth.arrive(cmd.frame)
    }
    this.schedule()
  }
  drainEthEvents(): EthEvent[] {
    return this.ethEvents.length ? this.ethEvents.splice(0) : []
  }
  /** What happened on the cable since the last look (attach, enumeration, data), oldest first. */
  drainUsbEvents(): UsbEvent[] {
    return this.usbHost.events.length ? this.usbHost.events.splice(0) : []
  }

  /** Simulated time right now, inside a run slice. */
  get now(): number {
    return this.time + (this.cpu.cycles - this.sliceStart) / this.sliceHz
  }

  /**
   * Log an edge on the digital fast path, stamped with the exact time of its cause. An
   * open-drain pad never drives high: its "high" is a release (null), and the bus decides.
   */
  private emit(pad: PadRef, level: boolean | null, time = this.eventTime ?? this.now) {
    if (level && this.gpio[pad.port].openDrain(pad.pin)) level = null
    const pull = level === null ? this.weakPull(pad.port, pad.pin) : undefined
    if (level === null) this.digitalPull.set(pad.port * 16 + pad.pin, pull)
    this.digitalOut.push(pull === undefined ? { pad, level, time } : { pad, level, time, pull })
    if (this.yieldOnOutput) this.cpu.stop = true
  }

  private overdueEventStops() {
    if (this.cpu.cycles < this.cpu.nextEventCycle) return false
    this.cpu.stop = false
    this.cpu.onEvent()
    return this.cpu.stop
  }

  private edgeAwaitsDelivery() {
    return this.yieldOnOutput && this.cpu.stop && this.digitalOut.length > 0
  }

  /** A released pad's own pull: up (true), down (false), or none. */
  private weakPull(port: number, pin: number): boolean | undefined {
    const pull = this.gpio[port].pull(pin)
    return pull === 1 ? true : pull === 2 ? false : undefined
  }

  /** A GPIO register changed: watched pads that now drive a different level go out as edges. */
  private watchGpio(port: number) {
    // PA11/PA12 going to AF10 (or away) connects the USB transceiver to its pads.
    if (port === 0 && this.otg) this.otg.lineChanged()
    for (const timer of this.lowPowerTimers) this.driveLptim(timer, timer.level, 0, port)
    if (!this.digitalWatch.size) return
    const g = this.gpio[port]
    for (let pin = 0; pin < 16; pin++) {
      const key = port * 16 + pin
      if (!this.digitalWatch.has(key)) continue
      const d = g.driveOf(pin)
      const level = d === "high" ? true : d === "low" ? false : null
      // A released pad whose pull changed is an edge too: the pull alone sets the net (an SPI's SCK
      // held at its idle level by PUPDR before SPE, RM0090 §28.3.1).
      if (this.digitalLevel.get(key) === level && (level !== null || this.digitalPull.get(key) === this.weakPull(port, pin))) continue
      this.digitalLevel.set(key, level)
      this.emit({ port, pin }, level)
    }
  }

  /** Note a peripheral-driven pad level for the duty accounting. */
  private trackAf(port: number, pin: number, level: boolean | null) {
    const key = port * 16 + pin
    if (this.gpio[port].openDrain(pin)) {
      this.afHigh.delete(key)
      return
    }
    const now = this.now
    const t = this.afHigh.get(key)
    if (!t) {
      if (level !== null) this.afHigh.set(key, { level, since: now, high: 0 })
      return
    }
    if (t.level) t.high += now - t.since
    t.since = now
    if (level === null) this.afHigh.delete(key)
    else t.level = level
  }

  /**
   * Fraction of the interval since the last call that a peripheral-driven pad was high, or
   * null when nothing drives it that way. Resets the accounting.
   */
  /** Whether any pad is being toggled by a peripheral (a PWM), so duties are worth taking. */
  hasDuty(): boolean {
    return this.afHigh.size !== 0
  }
  /** The pads (port*16+pin) a peripheral drives, whose duty `takeDuty` reports. */
  dutyPads(): IterableIterator<number> {
    return this.afHigh.keys()
  }
  /** What `takeDuty` would return now, leaving the accounting as it is. */
  peekDuty(p: PadRef, interval: number): number | null {
    const t = this.afHigh.get(p.port * 16 + p.pin)
    if (!t) return null
    const high = t.level ? t.high + (this.now - t.since) : t.high
    return interval > 0 ? Math.min(1, high / interval) : t.level ? 1 : 0
  }
  takeDuty(p: PadRef, interval: number): number | null {
    const t = this.afHigh.get(p.port * 16 + p.pin)
    if (!t) return null
    const now = this.now
    if (t.level) t.high += now - t.since
    t.since = now
    const duty = interval > 0 ? Math.min(1, t.high / interval) : t.level ? 1 : 0
    t.high = 0
    return duty
  }

  /** An I²C line changed: drive (low) or release every pad configured for it, and log the edge. */
  private driveI2c(pads: I2cPad[], line: I2cLine, level: boolean) {
    for (const p of pads) {
      if (p.line !== line || !this.padHasAf(p.port, p.pin, p.af)) continue
      this.gpio[p.port].setAfOutput(p.pin, level, true)
      this.trackAf(p.port, p.pin, level)
      this.emit({ port: p.port, pin: p.pin }, level)
    }
  }

  /** A USART TX level changed: drive every TX pad configured for it, and log the edge. */
  private momentOf(c: Clocked, lagCycles: number): number {
    const behind = this.cpu.cycles - (this.synced.get(c) ?? this.cpu.cycles)
    return this.now - (behind + lagCycles) / this.sliceHz
  }

  private driveUsartTx(pads: UsartPad[], level: boolean | null, time?: number) {
    for (const p of pads) {
      if (p.dir !== "tx") continue
      if (level === null) {
        this.gpio[p.port].setAfOutput(p.pin, false, false)
        this.trackAf(p.port, p.pin, null)
        const key = p.port * 16 + p.pin
        if (this.digitalWatch.has(key) && this.digitalLevel.get(key) !== null) {
          this.digitalLevel.set(key, null)
          this.emit({ port: p.port, pin: p.pin }, null, time)
        }
      } else if (this.padHasAf(p.port, p.pin, p.af)) {
        this.gpio[p.port].setAfOutput(p.pin, level, true)
        this.trackAf(p.port, p.pin, level)
        this.emit({ port: p.port, pin: p.pin }, level, time)
      }
    }
  }

  private i2sClockVersion = -1
  private i2sClockHz = 0
  /** I2S2/I2S3 kernel clock: PLLI2S R, re-read when the RCC changes (I2S_CKIN, I2SSRC = 1, is not modelled: no clock). */
  private i2sClock(): number {
    if (this.i2sClockVersion !== this.rcc.version) {
      this.i2sClockVersion = this.rcc.version
      this.i2sClockHz = this.rcc.i2sHz() ?? 0
    }
    return this.i2sClockHz
  }

  /** An SPI line changed (`lag` seconds ago): drive every pad configured for it, and log the edge. */
  private driveSpi(pads: SpiPad[], line: SpiLine, level: boolean | null, lag = 0) {
    for (const p of pads) {
      if (p.line !== line) continue
      const key = p.port * 16 + p.pin
      const time = (this.eventTime ?? this.now) - lag
      if (level === null) {
        this.gpio[p.port].setAfOutput(p.pin, false, false)
        this.trackAf(p.port, p.pin, null)
        // Released (SPE or I2SE cleared): the pad falls back to its pull, and the net learns it now.
        if (this.digitalWatch.has(key) && this.digitalLevel.get(key) !== null) {
          this.digitalLevel.set(key, null)
          this.emit({ port: p.port, pin: p.pin }, null, time)
        }
      } else if (this.padHasAf(p.port, p.pin, p.af)) {
        this.gpio[p.port].setAfOutput(p.pin, level, true)
        this.trackAf(p.port, p.pin, level)
        this.digitalLevel.set(key, level)
        this.emit({ port: p.port, pin: p.pin }, level, time)
      }
    }
  }

  /** Set a pad level at an exact simulated time (now or later): the digital fast path in. */
  hasPad(p: PadRef): boolean {
    if (this.chip.gpioMasks && !(this.chip.gpioMasks[p.port] & (1 << p.pin))) return false
    return !!this.gpio[p.port] && Number.isInteger(p.pin) && p.pin >= 0 && p.pin < 16
  }
  setPadAt(p: PadRef, level: boolean, time: number) {
    if (!this.hasPad(p)) return
    if (time <= this.now) {
      // Already due (or late): apply now, but let responses carry the cause's own time.
      this.eventTime = Math.min(time, this.now)
      this.setPad(p, level)
      this.eventTime = null
      return
    }
    const ev = { pad: p, level, time }
    let i = this.padQueue.length
    while (i > 0 && this.padQueue[i - 1].time > time) i--
    this.padQueue.splice(i, 0, ev)
    this.schedule()
  }

  /** A timer channel output changed: drive every pad that is configured for it. */
  private driveTimOutput(pads: TimPad[], index: number, level: boolean | null, lag: number) {
    const channel = index >> 1
    const complementary = (index & 1) === 1
    for (const p of pads) {
      if (p.channel !== channel || !!p.complementary !== complementary) continue
      if (level === null) {
        this.gpio[p.port].setAfOutput(p.pin, false, false)
        this.trackAf(p.port, p.pin, null)
      } else if (this.padHasAf(p.port, p.pin, p.af)) {
        this.gpio[p.port].setAfOutput(p.pin, level, true)
        this.trackAf(p.port, p.pin, level)
        const key = p.port * 16 + p.pin
        if (this.digitalWatch.has(key) && this.digitalLevel.get(key) !== level) {
          this.digitalLevel.set(key, level)
          // The compare or update happened `lag` before the core's present (a late catch-up).
          this.emit({ port: p.port, pin: p.pin }, level, this.now - lag)
        }
      }
    }
  }

  setBattery(volts: number) {
    for (const a of this.adc) a.vbat = volts
  }

  private adcSource(channel: number, adc: number): AdcSource | null {
    const pad = this.chip.line === "l4" ? l4AdcPad(adc, channel) : adcPad(adc, channel)
    if (!pad || (this.chip.gpioMasks && !this.hasPad(pad))) return null
    // RM0351 §8.5. GPIOx_ASCR connects the pad to the analog input multiplexer.
    if (this.chip.line === "l4" && !(this.gpio[pad.port].regs[0x2c / 4] & (1 << pad.pin))) return null
    const dacChannel = DAC_PADS.indexOf(`P${"ABCDEFGHIJK"[pad.port]}${pad.pin}`)
    const throughDacBuffer = dacChannel >= 0 && this.dacDrive(pad) !== undefined && this.dac.buffered(dacChannel)
    const volts = this.padVolts(pad)
    if (volts === null) return { ...this.loneNetSource(pad), throughDacBuffer }
    const source = this.analogSource(pad)
    return { volts, ohms: source?.ohms ?? 0, farads: source?.farads ?? 0, throughDacBuffer }
  }

  setAnalogLevels(p: PadRef, low: number, high: number) {
    const key = p.port * 16 + p.pin
    if (Number.isNaN(low) || Number.isNaN(high)) {
      this.analogLevels.delete(key)
      return
    }
    const levels = this.analogLevels.get(key)
    if (!levels) this.analogLevels.set(key, { low, high })
    else {
      levels.low = low
      levels.high = high
    }
  }

  private padVolts(pad: PadRef): number | null {
    const key = pad.port * 16 + pad.pin
    const levels = this.analogLevels.size ? this.analogLevels.get(key) : undefined
    if (levels && !this.dacOut.has(key)) {
      const mode = this.gpio[pad.port].mode(pad.pin)
      if (mode === 0 || mode === 3) return this.gpio[pad.port].inputLevel(pad.pin) ? levels.high : levels.low
    }
    return this.analogRead(pad)
  }

  private loneNetSource(pad: PadRef): Omit<AdcSource, "throughDacBuffer"> {
    const drive = this.padDrive(pad)
    const farads = this.chip.electrical.pinCapacitance
    const driverOhms = this.chip.electrical.outputOhms ?? 0
    if (typeof drive === "number") return { volts: drive, ohms: 0, farads }
    switch (drive) {
      case "high":
        return { volts: this.vdda, ohms: driverOhms, farads }
      case "low":
        return { volts: 0, ohms: driverOhms, farads }
      case "pullup":
        return { volts: this.vdda, ohms: INTERNAL_PULL_OHMS, farads }
      case "pulldown":
        return { volts: 0, ohms: INTERNAL_PULL_OHMS, farads }
      default:
        return { volts: 0, ohms: FLOATING_NODE_LEAK_OHMS, farads }
    }
  }

  private dmaTransfersLeft(source: string): number {
    let left = 0
    for (const d of this.dma) {
      this.sync(d)
      left = Math.max(left, d.transfersLeft(source))
    }
    return left
  }

  private backupSramSurvives(cause: ResetCause, opts: { backup?: boolean; supplyKept?: boolean }): boolean {
    if (opts.supplyKept) return true
    if (cause === "por") return !!opts.backup && this.pwr.backupRegulatorOn()
    if (cause === "standby") return this.pwr.backupRegulatorOn()
    return true
  }

  private vdda: number
  private vrefPlus: number | null = null
  setSupply(volts: number, analog = volts) {
    if ((this.chip.electrical.reference || this.chip.adc.rm0390) && Math.abs(analog - this.dac.vdda) >= VDDA_RESOLUTION) {
      this.dac.vdda = analog
      for (const a of this.adc) if ("vdda" in a) a.vdda = analog
      if (this.chip.adc.rm0390) this.referTo(analog)
      else this.dac.setVref(this.dac.vref)
    }
    if (Math.abs(volts - this.vdda) < VDDA_RESOLUTION) return
    this.vdda = volts
    if (this.syscfg instanceof F76xSyscfg || this.syscfg instanceof F446Syscfg) this.syscfg.voltage = volts
    this.pwr.setVdd(volts)
    if (this.vrefPlus === null && !this.chip.adc.rm0390) this.referTo(volts)
  }
  setReference(volts: number) {
    if (this.vrefPlus !== null && Math.abs(volts - this.vrefPlus) < VDDA_RESOLUTION) return
    this.vrefPlus = volts
    this.referTo(volts)
  }
  private referTo(volts: number) {
    for (const a of this.adc) a.vref = volts
    this.dac.setVref(volts)
  }

  private dacDrive(p: PadRef) {
    const volts = this.dacOut.get(p.port * 16 + p.pin)
    if (volts !== undefined && this.chip.line === "l4" && this.gpio[p.port].mode(p.pin) !== 3) return undefined
    return volts
  }

  padDrive(p: PadRef): PadDrive {
    return this.dacDrive(p) ?? this.gpio[p.port].padDrive(p.pin)
  }
  setPad(p: PadRef, level: boolean, sampledUnder?: PadDrive) {
    if (!this.hasPad(p)) return
    const g = this.gpio[p.port]
    if (sampledUnder !== undefined && g.readsBack(p.pin) && sampledUnder !== g.currentDrive(p.pin)) return
    g.setInput(p.pin, level)
  }
  setReadback(p: PadRef, code: number) {
    this.gpio[p.port].setReadback(p.pin, code)
  }
  setWiredPads(keys: Iterable<number>) {
    const masks = new Array<number>(this.gpio.length).fill(0)
    for (const key of keys) if (key >>> 4 < masks.length) masks[key >>> 4] |= 1 << (key & 15)
    this.gpio.forEach((port, i) => port.setSensed(masks[i]))
  }
  /** Sum of GPIO versions: cheap "anything changed on the pads?" check. */
  padVersion(): number {
    let v = 0
    for (const g of this.gpio) v += g.version
    return v
  }
}

/** The part on the NUCLEO-F429ZI; what the older scripts and tests instantiate. */
export class Stm32F429 extends Stm32 {
  constructor() {
    super(STM32F429ZI)
  }
}
