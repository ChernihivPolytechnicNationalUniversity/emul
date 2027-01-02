export type EnableRegister = "AHB1ENR" | "AHB2ENR" | "AHB3ENR" | "APB1ENR" | "APB2ENR"
export type EnableRegisters = Record<EnableRegister, number>

type Bus = "ahb" | "apb1" | "apb2"
type PerMhz = { scale1: number; scale2: number; scale3?: number }

export type PeripheralDraw = {
  name: string
  register: EnableRegister
  bits: readonly number[]
  bus: Bus
  microampsPerMhz: PerMhz
  i2s?: { spi: 2 | 3; microampsPerMhz: PerMhz }
}

export type ByFrequency = { mhz: readonly number[]; milliamps: readonly number[] }
export type ByVoltage = { volts: readonly number[]; microamps: readonly number[] }
type ByDrive = ByVoltage | readonly ByVoltage[]
export type BackupRows = { sramAndRtc: ByDrive; rtc: ByDrive; sram: ByVoltage; neither: ByVoltage }

type StopRows = { flashStopped: number; flashPoweredDown: number; underDrive?: number }
type RunPaths = { itcmRam: ByFrequency; dualItcm: ByFrequency; axi: ByFrequency; dualAxi: ByFrequency }

export type BatteryRows = BackupRows & { minVolts?: number }

export type SupplyTables = {
  runPaths?: RunPaths
  runFromCacheOrRam: ByFrequency
  runPrefetch?: ByFrequency
  runUncached: ByFrequency
  sleep: ByFrequency
  sleepFlashOff?: ByFrequency
  sleepIncludesHsiThroughMhz?: number
  scale2Saving?: { fraction: number; fromMhz: number; measuredInScale1AboveMhz: number }
  peripherals: readonly PeripheralDraw[]
  dmaPerStream?: readonly [PerMhz, PerMhz]
  busMatrix: { microampsPerMhz: PerMhz; masters: readonly (readonly [EnableRegister, number])[] }
  analog: { adcOn: number; adcConverting: number; dacChannel: number; compensationCell?: number; hsi: number; lsi: number; hseCrystal: number; hseHz?: number; lseByDrive?: readonly number[] }
  pll: { vcoMhz: readonly [number, number]; amps: readonly [number, number]; inRunTablesAboveMhz: number }
  flashProgramErase: { x8: number; x16: number; x32: number; x64Estimate: string }
  stop: { mainRegulator: StopRows; lowPowerRegulator: StopRows }
  standby: BackupRows
  vbat: BatteryRows
}

export type SupplyState = {
  hclk: number
  pclk1: number
  pclk2: number
  enabled: EnableRegisters
  enabledInSleep: EnableRegisters
  scale: number
  runPath: "runFromCacheOrRam" | "runUncached" | "runPrefetch" | keyof RunPaths
  sleepFlashOff?: boolean
  dmaStreams?: readonly [number, number]
  hsi: boolean
  hseCrystal: boolean
  lsi: boolean
  lse: boolean
  lseDrive?: number
  backupRegulator: boolean
  pllVco: number | null
  pllDrivesHclk: boolean
  plli2sVco: number | null
  pllsaiVco?: number | null
  i2sMode: { 2: boolean; 3: boolean }
  adcsOn: number
  adcsConverting: number
  dacChannels: number
  compensationCell: boolean
}

function interpolate(xs: readonly number[], ys: readonly number[], x: number): number {
  if (x <= xs[0]) return ys[0]
  const last = xs.length - 1
  let i = 1
  while (i < last && xs[i] < x) i++
  const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
  return ys[i - 1] + t * (ys[i] - ys[i - 1])
}

function alongVolts(curve: ByVoltage, volts: number): number {
  const { volts: xs, microamps: ys } = curve
  let i = 1
  while (i < xs.length - 1 && volts > xs[i]) i++
  const t = (volts - xs[i - 1]) / (xs[i] - xs[i - 1])
  return Math.max(0, ys[i - 1] + t * (ys[i] - ys[i - 1])) * 1e-6
}

function inScale(t: SupplyTables, table: ByFrequency, scale1: boolean): readonly number[] {
  const saving = t.scale2Saving
  if (!saving) return table.milliamps
  return table.milliamps.map((ma, i) => {
    const mhz = table.mhz[i]
    const measuredInScale1 = mhz > saving.measuredInScale1AboveMhz
    if (measuredInScale1 === scale1 || mhz < saving.fromMhz) return ma
    const kept = 1 - saving.fraction
    return scale1 ? ma / kept : ma * kept
  })
}

export function baseAmps(t: SupplyTables, table: ByFrequency, hclk: number, scale1: boolean): number {
  return interpolate(table.mhz, inScale(t, table, scale1), hclk / 1e6) * 1e-3
}

function busMhz(bus: Bus, s: SupplyState) {
  return (bus === "ahb" ? s.hclk : bus === "apb1" ? s.pclk1 : s.pclk2) / 1e6
}

function clocked(s: SupplyState, register: EnableRegister, bit: number, inSleep: boolean) {
  const on = s.enabled[register] & (inSleep ? s.enabledInSleep[register] : ~0)
  return (on & (1 << bit)) !== 0
}

export function peripheralAmps(t: SupplyTables, s: SupplyState, inSleep: boolean): number {
  const column = (per: PerMhz) => s.scale === 1 ? per.scale1 : s.scale === 3 ? per.scale3! : per.scale2
  let microamps = 0
  for (const p of t.peripherals) {
    if (!p.bits.some((bit) => clocked(s, p.register, bit, inSleep))) continue
    const draw = p.i2s && s.i2sMode[p.i2s.spi] ? p.i2s.microampsPerMhz : p.microampsPerMhz
    microamps += column(draw) * busMhz(p.bus, s)
  }
  if (t.dmaPerStream && s.dmaStreams) {
    for (const [i, rate] of t.dmaPerStream.entries()) {
      if (clocked(s, "AHB1ENR", 21 + i, inSleep)) microamps += s.dmaStreams[i] * column(rate) * busMhz("ahb", s)
    }
  }
  if (t.busMatrix.masters.some(([register, bit]) => clocked(s, register, bit, inSleep))) microamps += column(t.busMatrix.microampsPerMhz) * busMhz("ahb", s)
  return microamps * 1e-6
}

export function bondedEnables(t: SupplyTables, notBonded: readonly string[]): EnableRegisters {
  const mask: EnableRegisters = { AHB1ENR: ~0, AHB2ENR: ~0, AHB3ENR: ~0, APB1ENR: ~0, APB2ENR: ~0 }
  for (const p of t.peripherals) if (notBonded.includes(p.name)) for (const bit of p.bits) mask[p.register] &= ~(1 << bit)
  return mask
}

export function pllAmps(t: SupplyTables, vcoHz: number): number {
  const [lo, hi] = t.pll.vcoMhz
  const share = Math.min(1, Math.max(0, (vcoHz / 1e6 - lo) / (hi - lo)))
  return t.pll.amps[0] + share * (t.pll.amps[1] - t.pll.amps[0])
}

function lowSpeedAmps(t: SupplyTables, s: SupplyState, vdd: number): number {
  const lsi = s.lsi ? t.analog.lsi : 0
  if (!s.lse) return lsi
  const lse = t.analog.lseByDrive?.[s.lseDrive ?? 0] ?? (alongVolts(backupRow(t.standby, false, true), vdd) - alongVolts(t.standby.neither, vdd))
  return lsi + lse
}

function backupRegulatorAmps(t: SupplyTables, s: SupplyState, vdd: number): number {
  if (!s.backupRegulator) return 0
  return alongVolts(t.standby.sram, vdd) - alongVolts(t.standby.neither, vdd)
}

export function analogAmps(t: SupplyTables, s: SupplyState, vdd: number, inSleep = false): number {
  const a = t.analog
  let amps = s.adcsOn * a.adcOn + s.adcsConverting * a.adcConverting + s.dacChannels * a.dacChannel
  if (s.compensationCell) amps += a.compensationCell ?? 0
  const hsiIncluded = inSleep && t.sleepIncludesHsiThroughMhz !== undefined && s.hclk <= t.sleepIncludesHsiThroughMhz * 1e6
  if (s.hsi && !hsiIncluded) amps += a.hsi
  if (s.hseCrystal) amps += a.hseCrystal
  if (s.pllVco !== null && !(s.pllDrivesHclk && s.hclk / 1e6 > t.pll.inRunTablesAboveMhz)) amps += pllAmps(t, s.pllVco)
  if (s.plli2sVco !== null) amps += pllAmps(t, s.plli2sVco)
  if (s.pllsaiVco != null) amps += pllAmps(t, s.pllsaiVco)
  return amps + lowSpeedAmps(t, s, vdd) + backupRegulatorAmps(t, s, vdd)
}

export function runAmps(t: SupplyTables, s: SupplyState, vdd: number): number {
  const table = s.runPath === "runFromCacheOrRam" || s.runPath === "runUncached" || s.runPath === "runPrefetch" ? t[s.runPath]! : t.runPaths![s.runPath]
  return baseAmps(t, table, s.hclk, s.scale === 1) + peripheralAmps(t, s, false) + analogAmps(t, s, vdd)
}

export function sleepAmps(t: SupplyTables, s: SupplyState, vdd: number): number {
  const table = s.sleepFlashOff && t.sleepFlashOff ? t.sleepFlashOff : t.sleep
  return baseAmps(t, table, s.hclk, s.scale === 1) + peripheralAmps(t, s, true) + analogAmps(t, s, vdd, true)
}

export function stopAmps(t: SupplyTables, s: SupplyState, lowPowerRegulator: boolean, flashPoweredDown: boolean, vdd: number, underDrive = false): number {
  const regulator = lowPowerRegulator ? t.stop.lowPowerRegulator : t.stop.mainRegulator
  const core = underDrive && regulator.underDrive !== undefined ? regulator.underDrive : flashPoweredDown ? regulator.flashPoweredDown : regulator.flashStopped
  const analogLeftOn = s.adcsOn * t.analog.adcOn + s.dacChannels * t.analog.dacChannel
  return core + analogLeftOn + lowSpeedAmps(t, s, vdd) + backupRegulatorAmps(t, s, vdd)
}

function backupRow(rows: BackupRows, backupRegulator: boolean, lse: boolean, drive = 0): ByVoltage {
  if (!lse) return backupRegulator ? rows.sram : rows.neither
  const curve = backupRegulator ? rows.sramAndRtc : rows.rtc
  return "volts" in curve ? curve : curve[drive]
}

export function standbyAmps(t: SupplyTables, s: SupplyState, vdd: number): number {
  return alongVolts(backupRow(t.standby, s.backupRegulator, s.lse, s.lseDrive), vdd) + (s.lsi ? t.analog.lsi : 0)
}

export function vbatAmps(t: { vbat: BatteryRows }, backupRegulator: boolean, lse: boolean, vbat: number, drive = 0): number {
  return alongVolts(backupRow(t.vbat, backupRegulator, lse, drive), vbat)
}

const RESET_HCLK = 16e6

export function resetRunAmps(t: SupplyTables): number {
  return baseAmps(t, t.runUncached, RESET_HCLK, true) + t.analog.hsi
}

export const BACKUP_REGULATOR = 1
export const BACKUP_LSE = 2
export const BACKUP_DRIVE_SHIFT = 2

export function backupDomainAmps(vbat: BatteryRows, state: number, volts: number): number {
  return vbatAmps({ vbat }, (state & BACKUP_REGULATOR) !== 0, (state & BACKUP_LSE) !== 0, volts, state >>> BACKUP_DRIVE_SHIFT)
}

export const PSIZE_X64 = 3

export function flashProgramEraseAmps(t: SupplyTables, psize: number): number {
  return psize === 0 ? t.flashProgramErase.x8 : psize === 1 ? t.flashProgramErase.x16 : t.flashProgramErase.x32
}

const ahb1 = (name: string, bit: number, scale1: number, scale2: number, scale3?: number): PeripheralDraw => ({ name, register: "AHB1ENR", bits: [bit], bus: "ahb", microampsPerMhz: { scale1, scale2, scale3 } })
const ahb2 = (name: string, bit: number, scale1: number, scale2: number, scale3?: number): PeripheralDraw => ({ name, register: "AHB2ENR", bits: [bit], bus: "ahb", microampsPerMhz: { scale1, scale2, scale3 } })
const apb1 = (name: string, bit: number, scale1: number, scale2: number, scale3?: number): PeripheralDraw => ({ name, register: "APB1ENR", bits: [bit], bus: "apb1", microampsPerMhz: { scale1, scale2, scale3 } })
const apb2 = (name: string, bit: number, scale1: number, scale2: number, scale3?: number): PeripheralDraw => ({ name, register: "APB2ENR", bits: [bit], bus: "apb2", microampsPerMhz: { scale1, scale2, scale3 } })
const DS8626_TABLE_24_25_VOLTS = [1.8, 2.4, 3.3]
const FREQUENCIES_MHZ = [2, 4, 8, 16, 25, 30, 60, 90, 120, 144, 168]

export const DS8626_SUPPLY: SupplyTables = {
  runFromCacheOrRam: { mhz: FREQUENCIES_MHZ, milliamps: [2, 2, 3, 5, 6, 8, 14, 20, 26, 31, 40] },
  runUncached: { mhz: FREQUENCIES_MHZ, milliamps: [2, 3, 4, 7, 10, 12, 22, 30, 37, 40, 46] },
  sleep: { mhz: FREQUENCIES_MHZ, milliamps: [1, 1, 1, 2, 2, 3, 5, 7, 8, 9, 12] },
  scale2Saving: { fraction: 0.1, fromMhz: 30, measuredInScale1AboveMhz: 144 },
  peripherals: [
    ahb1("GPIOA", 0, 2.7, 2.4),
    ahb1("GPIOB", 1, 2.5, 2.22),
    ahb1("GPIOC", 2, 2.54, 2.28),
    ahb1("GPIOD", 3, 2.55, 2.28),
    ahb1("GPIOE", 4, 2.68, 2.4),
    ahb1("GPIOF", 5, 2.53, 2.28),
    ahb1("GPIOG", 6, 2.51, 2.22),
    ahb1("GPIOH", 7, 2.51, 2.22),
    ahb1("GPIOI", 8, 2.5, 2.22),
    ahb1("CRC", 12, 0.41, 0.4),
    ahb1("BKPSRAM", 18, 0.63, 0.58),
    ahb1("DMA1", 21, 37.44, 33.58),
    ahb1("DMA2", 22, 37.69, 33.93),
    { name: "ETH_MAC", register: "AHB1ENR", bits: [25, 26, 27, 28], bus: "ahb", microampsPerMhz: { scale1: 20.43, scale2: 18.39 } },
    { name: "OTG_HS+ULPI", register: "AHB1ENR", bits: [29, 30], bus: "ahb", microampsPerMhz: { scale1: 28.33, scale2: 25.38 } },
    ahb2("DCMI", 0, 5.87, 5.35),
    ahb2("RNG", 6, 1.5, 1.67),
    ahb2("OTG_FS", 7, 26.45, 26.67),
    { name: "FSMC", register: "AHB3ENR", bits: [0], bus: "ahb", microampsPerMhz: { scale1: 12.46, scale2: 11.31 } },
    apb1("TIM2", 0, 16.71, 16.5),
    apb1("TIM3", 1, 12.33, 11.94),
    apb1("TIM4", 2, 13.45, 12.92),
    apb1("TIM5", 3, 17.14, 16.58),
    apb1("TIM6", 4, 2.43, 3.06),
    apb1("TIM7", 5, 2.43, 2.22),
    apb1("TIM12", 6, 6.62, 6.83),
    apb1("TIM13", 7, 5.05, 5.47),
    apb1("TIM14", 8, 5.26, 5.61),
    apb1("WWDG", 11, 1.0, 0.83),
    { ...apb1("SPI2", 14, 2.43, 2.22), i2s: { spi: 2, microampsPerMhz: { scale1: 2.43, scale2: 2.22 } } },
    { ...apb1("SPI3", 15, 2.43, 2.22), i2s: { spi: 3, microampsPerMhz: { scale1: 2.26, scale2: 2.22 } } },
    apb1("USART2", 17, 2.69, 2.78),
    apb1("USART3", 18, 2.74, 2.78),
    apb1("UART4", 19, 3.24, 3.33),
    apb1("UART5", 20, 2.69, 2.78),
    apb1("I2C1", 21, 2.67, 2.5),
    apb1("I2C2", 22, 2.83, 2.78),
    apb1("I2C3", 23, 2.81, 2.78),
    apb1("CAN1", 25, 5.12, 5.56),
    apb1("CAN2", 26, 4.81, 5.28),
    apb1("PWR", 28, 1.0, 0.56),
    apb1("DAC", 29, 1.67, 1.67),
    apb2("TIM1", 0, 16.79, 15.51),
    apb2("TIM8", 1, 17.88, 16.53),
    apb2("USART1", 4, 3.51, 3.72),
    apb2("USART6", 5, 3.55, 3.75),
    apb2("ADC1", 8, 4.67, 4.58),
    apb2("ADC2", 9, 4.67, 4.58),
    apb2("ADC3", 10, 4.43, 4.44),
    apb2("SDIO", 11, 7.08, 7.92),
    apb2("SPI1", 12, 1.32, 1.39),
    apb2("SYSCFG", 14, 0.74, 0.56),
    apb2("TIM9", 16, 7.64, 7.28),
    apb2("TIM10", 17, 4.89, 4.82),
    apb2("TIM11", 18, 5.19, 4.82),
  ],
  busMatrix: { microampsPerMhz: { scale1: 13.1, scale2: 11.81 }, masters: [["AHB1ENR", 21], ["AHB1ENR", 22], ["AHB1ENR", 25], ["AHB1ENR", 29]] },
  analog: { adcOn: 1.6e-3, adcConverting: 0.3e-3, dacChannel: 0.8e-3, compensationCell: 0.22e-3, hsi: 60e-6, lsi: 0.4e-6, hseCrystal: 532e-6 },
  pll: { vcoMhz: [100, 432], amps: [(0.15 + 0.4) / 2 * 1e-3 + (0.3 + 0.4) / 2 * 1e-3, (0.45 + 0.75) / 2 * 1e-3 + (0.55 + 0.85) / 2 * 1e-3], inRunTablesAboveMhz: 25 },
  flashProgramErase: { x8: 5e-3, x16: 8e-3, x32: 12e-3, x64Estimate: "flash program/erase current at x64 parallelism (DS8626 Table 39 gives none: x64 needs VPP); taken as x32's" },
  stop: { mainRegulator: { flashStopped: 0.45e-3, flashPoweredDown: 0.4e-3 }, lowPowerRegulator: { flashStopped: 0.31e-3, flashPoweredDown: 0.28e-3 } },
  standby: {
    sramAndRtc: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [3.0, 3.4, 4.0] },
    rtc: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [2.4, 2.7, 3.3] },
    sram: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [2.4, 2.6, 3.0] },
    neither: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [1.7, 1.9, 2.2] },
  },
  vbat: {
    sramAndRtc: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [1.29, 1.42, 1.68] },
    rtc: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [0.62, 0.73, 0.96] },
    sram: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [0.79, 0.81, 0.86] },
    neither: { volts: DS8626_TABLE_24_25_VOLTS, microamps: [0.1, 0.1, 0.1] },
  },
}

const ds10693Current = (milliamps: number[]): ByFrequency => ({ mhz: [2, 4, 8, 16, 25, 30, 60, 90, 120, 144, 150, 168, 180], milliamps })
const backupAt1V7To3V3 = (...microamps: number[]): ByVoltage => ({ volts: [1.7, 2.4, 3.3], microamps })

export const DS10693_SUPPLY: SupplyTables = {
  runFromCacheOrRam: ds10693Current([1.4, 1.7, 2, 3, 5, 6, 10, 14, 18, 24, 26, 29, 32]),
  runPrefetch: ds10693Current([1.8, 2.4, 3, 5, 9, 10, 18, 26, 32, 38, 41, 43, 46]),
  runUncached: ds10693Current([1.8, 2.3, 3, 5, 8, 10, 17, 24, 29, 34, 37, 38, 41]),
  sleep: ds10693Current([1.28, 1.69, 2.45, 3.89, 4.23, 4.43, 5.28, 6.39, 7.35, 8.90, 9.53, 10.2, 11.36]),
  sleepFlashOff: ds10693Current([0.9, 0.9, 0.9, 1, 1.8, 2, 2.8, 3.8, 4.7, 6.1, 6.7, 7.3, 8.3]),
  sleepIncludesHsiThroughMhz: 16,
  peripherals: [
    ahb1("GPIOA", 0, 2.29, 2.14, 1.89),
    ahb1("GPIOB", 1, 2.29, 2.13, 1.89),
    ahb1("GPIOC", 2, 2.33, 2.17, 1.93),
    ahb1("GPIOD", 3, 2.34, 2.19, 1.94),
    ahb1("GPIOE", 4, 2.39, 2.19, 1.93),
    ahb1("GPIOF", 5, 2.31, 2.14, 1.91),
    ahb1("GPIOG", 6, 2.36, 2.19, 1.94),
    ahb1("GPIOH", 7, 2.13, 1.98, 1.75),
    ahb1("CRC", 12, 0.53, 0.51, 0.46),
    ahb1("BKPSRAM", 18, 0.76, 0.72, 0.65),
    ahb1("DMA1", 21, 4.13, 3.56, 3.51),
    ahb1("DMA2", 22, 4.45, 3.72, 3.66),
    { name: "OTG_HS+ULPI", register: "AHB1ENR", bits: [29, 30], bus: "ahb", microampsPerMhz: { scale1: 45.45, scale2: 42.08, scale3: 37.28 } },
    ahb2("DCMI", 0, 3.74, 3.42, 3.01),
    ahb2("OTGFS", 7, 30.04, 27.88, 24.69),
    { name: "QSPI", register: "AHB3ENR", bits: [1], bus: "ahb", microampsPerMhz: { scale1: 16.78, scale2: 15.60, scale3: 13.84 } },
    apb1("TIM2", 0, 18.18, 16.92, 15.07),
    apb1("TIM3", 1, 14.49, 13.47, 12.00),
    apb1("TIM4", 2, 15.18, 14.11, 12.50),
    apb1("TIM5", 3, 16.91, 15.69, 14.07),
    apb1("TIM6", 4, 2.69, 2.47, 2.20),
    apb1("TIM7", 5, 2.56, 2.44, 2.17),
    apb1("TIM12", 6, 7.07, 6.56, 5.83),
    apb1("TIM13", 7, 4.96, 4.64, 4.07),
    apb1("TIM14", 8, 5.09, 4.72, 4.27),
    apb1("WWDG", 11, 1.07, 1.00, 0.93),
    apb1("SPI2", 14, 1.89, 1.78, 1.57),
    apb1("SPI3", 15, 1.93, 1.81, 1.67),
    apb1("SPDIFRX", 16, 6.91, 6.44, 5.80),
    apb1("USART2", 17, 4.20, 3.83, 3.40),
    apb1("USART3", 18, 4.22, 3.94, 3.50),
    apb1("UART4", 19, 4.13, 3.89, 3.40),
    apb1("UART5", 20, 4.04, 3.78, 3.33),
    apb1("I2C1", 21, 3.98, 3.69, 3.33),
    apb1("I2C2", 22, 3.91, 3.61, 3.17),
    apb1("I2C3", 23, 3.76, 3.53, 3.13),
    apb1("FMPI2C1", 24, 5.51, 5.19, 4.57),
    apb1("CAN1", 25, 6.58, 6.14, 5.43),
    apb1("CAN2", 26, 5.91, 5.56, 4.90),
    apb1("CEC", 27, 0.71, 0.69, 0.60),
    apb1("DAC", 29, 2.96, 2.72, 2.40),
    apb2("TIM1", 0, 17.51, 16.28, 14.43),
    apb2("TIM8", 1, 18.40, 17.10, 15.22),
    apb2("USART1", 4, 4.53, 4.21, 3.72),
    apb2("USART6", 5, 4.53, 4.21, 3.72),
    apb2("ADC1", 8, 4.69, 4.35, 3.85),
    apb2("ADC2", 9, 4.70, 4.35, 3.87),
    apb2("ADC3", 10, 4.66, 4.31, 3.82),
    apb2("SDIO", 11, 9.06, 8.38, 7.47),
    apb2("SPI1", 12, 1.97, 1.89, 1.67),
    apb2("SPI4", 13, 1.88, 1.75, 1.57),
    apb2("SYSCFG", 14, 1.51, 1.40, 1.23),
    apb2("TIM9", 16, 8.17, 7.64, 6.77),
    apb2("TIM10", 17, 5.07, 4.75, 4.22),
    apb2("TIM11", 18, 5.37, 5.06, 4.50),
    apb2("SAI1", 22, 3.89, 3.64, 3.17),
  ],
  dmaPerStream: [{ scale1: 2.39, scale2: 2.23, scale3: 1.97 }, { scale1: 2.39, scale2: 2.19, scale3: 2.00 }],
  busMatrix: { microampsPerMhz: { scale1: 8.15, scale2: 8.10, scale3: 7.13 }, masters: [["AHB1ENR", 21], ["AHB1ENR", 22], ["AHB1ENR", 29]] },
  analog: { adcOn: 1.6e-3, adcConverting: 300e-6, dacChannel: 475e-6 + 50e-6, hsi: 60e-6, lsi: 0.4e-6, hseCrystal: 530e-6, hseHz: 25e6, lseByDrive: [1e-6, 1e-6] },
  pll: { vcoMhz: [100, 432], amps: [0.625e-3, 1.3e-3], inRunTablesAboveMhz: 16 },
  flashProgramErase: { x8: 5e-3, x16: 8e-3, x32: 12e-3, x64Estimate: "FLASH x64 current estimated at x32 (DS10693 Table 47)" },
  stop: { mainRegulator: { flashStopped: 234e-6, flashPoweredDown: 205e-6, underDrive: 119e-6 }, lowPowerRegulator: { flashStopped: 150e-6, flashPoweredDown: 121e-6, underDrive: 55e-6 } },
  standby: {
    neither: backupAt1V7To3V3(1.28, 1.97, 2.03),
    sram: backupAt1V7To3V3(2.03, 2.73, 3.50),
    rtc: [backupAt1V7To3V3(1.81, 2.81, 3.33), backupAt1V7To3V3(2.57, 3.59, 4.16)],
    sramAndRtc: [backupAt1V7To3V3(2.43, 3.44, 4.12), backupAt1V7To3V3(3.32, 4.33, 4.95)],
  },
  vbat: {
    minVolts: 1.65,
    neither: backupAt1V7To3V3(0.05, 0.05, 0.05),
    sram: backupAt1V7To3V3(0.74, 0.75, 0.78),
    rtc: [backupAt1V7To3V3(0.72, 0.85, 1.00), backupAt1V7To3V3(1.50, 1.64, 1.86)],
    sramAndRtc: [backupAt1V7To3V3(1.46, 1.62, 1.83), backupAt1V7To3V3(2.24, 2.40, 2.64)],
  },
}

const ds11532Current = (milliamps: number[]): ByFrequency => ({ mhz: [25, 60, 144, 168, 180, 200, 216], milliamps })
const ds11532Backup = backupAt1V7To3V3

export const DS11532_SUPPLY: SupplyTables = {
  runPaths: {
    itcmRam: ds11532Current([12, 24, 60, 70, 78, 88, 95]),
    axi: ds11532Current([16, 32, 60, 71, 79, 86, 92]),
    dualAxi: ds11532Current([15, 29, 50, 60, 67, 72, 77]),
    dualItcm: ds11532Current([16, 35, 65, 75, 83, 87, 93]),
  },
  runFromCacheOrRam: ds11532Current([11, 23, 52, 67, 76, 86, 92]),
  runUncached: ds11532Current([18, 37, 79, 94, 104, 110, 118]),
  sleep: ds11532Current([4, 6, 10, 13, 14, 17, 18]),
  peripherals: [
    ahb1("GPIOA", 0, 2.9, 2.8, 2.2),
    ahb1("GPIOB", 1, 3.0, 2.9, 2.2),
    ahb1("GPIOC", 2, 2.9, 2.8, 2.2),
    ahb1("GPIOD", 3, 3.1, 3.0, 2.3),
    ahb1("GPIOE", 4, 3.1, 3.0, 2.3),
    ahb1("GPIOF", 5, 2.9, 2.8, 2.2),
    ahb1("GPIOG", 6, 2.9, 2.8, 2.2),
    ahb1("GPIOH", 7, 3.1, 3.1, 2.4),
    ahb1("GPIOI", 8, 3.0, 2.9, 2.2),
    ahb1("GPIOJ", 9, 2.9, 2.9, 2.2),
    ahb1("GPIOK", 10, 2.8, 2.8, 2.4),
    ahb1("CRC", 12, 1.0, 0.9, 0.8),
    ahb1("BKPSRAM", 18, 0.9, 0.9, 0.7),
    ahb1("DMA1", 21, 11.63, 11.39, 9.64),
    ahb1("DMA2", 22, 12.84, 11.84, 10.1),
    ahb1("DMA2D", 23, 77.7, 76.3, 63.5),
    { name: "ETH_MAC", register: "AHB1ENR", bits: [25, 26, 27, 28], bus: "ahb", microampsPerMhz: { scale1: 40.1, scale2: 39.5, scale3: 32.8 } },
    { name: "OTG_HS+ULPI", register: "AHB1ENR", bits: [29, 30], bus: "ahb", microampsPerMhz: { scale1: 58.5, scale2: 57.4, scale3: 48.1 } },
    ahb2("DCMI", 0, 2.9, 2.8, 2.1),
    ahb2("JPEG", 1, 74.8, 73.4, 61.9),
    ahb2("RNG", 6, 6.7, 6.7, 5.4),
    ahb2("USB_OTG_FS", 7, 32.4, 31.9, 26.7),
    { name: "FMC", register: "AHB3ENR", bits: [0], bus: "ahb", microampsPerMhz: { scale1: 18.6, scale2: 18.2, scale3: 15.1 } },
    { name: "QSPI", register: "AHB3ENR", bits: [1], bus: "ahb", microampsPerMhz: { scale1: 22.3, scale2: 21.8, scale3: 18.1 } },
    apb1("TIM2", 0, 19.1, 18.7, 14.7),
    apb1("TIM3", 1, 14.6, 14.0, 10.6),
    apb1("TIM4", 2, 15.4, 14.7, 11.4),
    apb1("TIM5", 3, 18.1, 17.6, 13.6),
    apb1("TIM6", 4, 3.1, 2.7, 1.4),
    apb1("TIM7", 5, 3.0, 2.7, 1.1),
    apb1("TIM12", 6, 8.1, 7.8, 5.6),
    apb1("TIM13", 7, 5.4, 5.1, 3.1),
    apb1("TIM14", 8, 5.6, 5.3, 3.3),
    apb1("LPTIM1", 9, 9.8, 9.6, 6.9),
    apb1("WWDG", 11, 1.9, 1.6, 1.4),
    apb1("SPI2/I2S2", 14, 3.0, 2.9, 1.4),
    apb1("SPI3/I2S3", 15, 3.0, 3.3, 1.4),
    apb1("SPDIFRX", 16, 2.4, 2.0, 1.7),
    apb1("USART2", 17, 12.6, 12.7, 9.2),
    apb1("USART3", 18, 12.4, 12.4, 9.4),
    apb1("UART4", 19, 10.7, 10.9, 8.1),
    apb1("UART5", 20, 10.7, 10.7, 8.1),
    apb1("I2C1", 21, 8.9, 8.9, 6.4),
    apb1("I2C2", 22, 8.3, 8.2, 6.1),
    apb1("I2C3", 23, 8.1, 8.2, 6.1),
    apb1("I2C4", 24, 8.0, 8.2, 5.8),
    apb1("CAN1", 25, 6.3, 6.4, 4.4),
    apb1("CAN2", 26, 5.7, 5.8, 3.9),
    apb1("CAN3", 13, 7.4, 7.1, 5.6),
    apb1("HDMI-CEC", 27, 2.2, 1.8, 1.4),
    apb1("PWR", 28, 1.3, 0.9, 0.8),
    apb1("DAC", 29, 4.8, 4.2, 3.6),
    apb1("UART7", 30, 10.4, 10.4, 7.8),
    apb1("UART8", 31, 11.1, 11.3, 8.3),
    apb2("TIM1", 0, 24.1, 23.8, 19.6),
    apb2("TIM8", 1, 24.5, 24.2, 20.0),
    apb2("USART1", 4, 17.7, 17.4, 14.3),
    apb2("USART6", 5, 11.9, 11.8, 9.4),
    apb2("ADC1", 8, 4.5, 4.7, 3.5),
    apb2("ADC2", 9, 4.5, 4.7, 3.3),
    apb2("ADC3", 10, 4.5, 4.6, 3.3),
    apb2("SDMMC1", 11, 8.4, 8.3, 6.9),
    apb2("SDMMC2", 7, 8.2, 8.2, 6.4),
    apb2("SPI1/I2S1", 12, 3.9, 3.6, 3.1),
    apb2("SPI4", 13, 3.9, 3.6, 3.1),
    apb2("SYSCFG", 14, 2.5, 2.2, 1.9),
    apb2("TIM9", 16, 8.0, 8.0, 6.2),
    apb2("TIM10", 17, 5.0, 5.1, 3.7),
    apb2("TIM11", 18, 6.9, 6.9, 5.3),
    apb2("SPI5", 20, 2.7, 2.8, 1.8),
    apb2("SPI6", 21, 3.1, 3.2, 2.2),
    apb2("SAI1", 22, 3.2, 3.3, 2.2),
    apb2("DFSDM1", 29, 10.9, 10.7, 9.0),
    apb2("SAI2", 23, 3.9, 3.9, 2.8),
    apb2("MDIO", 30, 7.1, 7.0, 5.8),
    apb2("LTDC", 26, 51.2, 50.3, 41.8),
  ],
  busMatrix: { microampsPerMhz: { scale1: 3.94, scale2: 3.25, scale3: 2.12 }, masters: [["AHB1ENR", 21], ["AHB1ENR", 22], ["AHB1ENR", 23], ["AHB1ENR", 25], ["AHB1ENR", 29], ["APB2ENR", 26]] },
  analog: { adcOn: 1.73e-3, adcConverting: 0, dacChannel: 0.75e-3, compensationCell: 0.22e-3, hsi: 60e-6, lsi: 0.4e-6, hseCrystal: 530e-6, hseHz: 25e6, lseByDrive: [250e-9, 370e-9, 300e-9, 480e-9] },
  pll: { vcoMhz: [192, 432], amps: [0.625e-3, 1.3e-3], inRunTablesAboveMhz: 25 },
  flashProgramErase: { x8: 14e-3, x16: 17e-3, x32: 24e-3, x64Estimate: "FLASH x64 current estimated at x32 (DS11532 Table 55)" },
  stop: { mainRegulator: { flashStopped: 550e-6, flashPoweredDown: 500e-6, underDrive: 180e-6 }, lowPowerRegulator: { flashStopped: 420e-6, flashPoweredDown: 370e-6, underDrive: 130e-6 } },
  standby: {
    neither: ds11532Backup(1.1, 1.9, 2.4),
    sram: ds11532Backup(1.9, 2.7, 3.2),
    rtc: [ds11532Backup(1.7, 2.7, 3.5), ds11532Backup(1.8, 2.8, 3.6), ds11532Backup(1.7, 2.7, 3.5), ds11532Backup(1.9, 2.9, 3.7)],
    sramAndRtc: [ds11532Backup(2.4, 3.4, 4.3), ds11532Backup(2.6, 3.7, 4.5), ds11532Backup(2.4, 3.5, 4.3), ds11532Backup(2.6, 3.7, 4.5)],
  },
  vbat: {
    neither: ds11532Backup(0.03, 0.04, 0.04),
    sram: ds11532Backup(0.77, 0.78, 0.83),
    rtc: [ds11532Backup(0.62, 0.8, 1.13), ds11532Backup(0.75, 0.94, 1.28), ds11532Backup(0.65, 0.83, 1.17), ds11532Backup(0.9, 1.08, 1.43)],
    sramAndRtc: [ds11532Backup(1.35, 1.54, 1.91), ds11532Backup(1.53, 1.73, 2.11), ds11532Backup(1.38, 1.57, 1.93), ds11532Backup(1.67, 1.87, 2.26)],
  },
}

const withoutBackupRam = (neither: ByVoltage, rtc: ByDrive): BatteryRows => ({ neither, sram: neither, rtc, sramAndRtc: rtc })

/** DS10314 Rev 8 Table 31. */
export const DS10314_VBAT = withoutBackupRam(backupAt1V7To3V3(0.1, 0.1, 0.1), [backupAt1V7To3V3(0.7, 0.8, 1.0), backupAt1V7To3V3(1.5, 1.6, 1.9)])
/** DS9716 Rev 11 and DS10086 Rev 5, Table 31 of both. */
export const DS9716_VBAT = withoutBackupRam(backupAt1V7To3V3(0.1, 0.1, 0.1), backupAt1V7To3V3(0.66, 0.76, 0.97))
/** DS9405 Rev 13 Table 29. */
export const DS9405_VBAT: BatteryRows = {
  neither: backupAt1V7To3V3(0.1, 0.1, 0.1),
  sram: backupAt1V7To3V3(0.7, 0.72, 0.74),
  rtc: backupAt1V7To3V3(0.66, 0.76, 0.97),
  sramAndRtc: backupAt1V7To3V3(1.28, 1.4, 1.62),
}
/** DS10916 Rev 5 Table 34, by LSEDRV. */
export const DS10916_VBAT: BatteryRows = {
  neither: backupAt1V7To3V3(0.03, 0.03, 0.04),
  sram: backupAt1V7To3V3(0.74, 0.75, 0.78),
  rtc: [backupAt1V7To3V3(0.4, 0.52, 0.72), backupAt1V7To3V3(0.4, 0.52, 0.72), backupAt1V7To3V3(0.54, 0.64, 0.85), backupAt1V7To3V3(0.62, 0.73, 0.94)],
  sramAndRtc: [backupAt1V7To3V3(1.06, 1.18, 1.41), backupAt1V7To3V3(1.16, 1.28, 1.51), backupAt1V7To3V3(1.18, 1.3, 1.54), backupAt1V7To3V3(1.36, 1.48, 1.73)],
}
/** DS10198 Rev 11 Table 50, 25 °C, the LSE on a quartz. */
export const DS10198_VBAT = withoutBackupRam({ volts: [1.8, 2.4, 3, 3.6], microamps: [0.004, 0.00527, 0.006, 0.01] }, { volts: [1.8, 2.4, 3, 3.6], microamps: [0.302, 0.388, 0.494, 0.63] })
