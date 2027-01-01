import { describe, expect, it } from "vitest"
import { STM32F405RG, STM32F407VG, STM32F446RE, STM32F767ZI, type ChipProfile } from "@/mcu/chip"
import { DS8626_SUPPLY as t, runAmps, sleepAmps, standbyAmps, stopAmps, vbatAmps, type EnableRegisters, type SupplyState } from "@/mcu/supply"
import { bareStm32 } from "../lib/bare-stm32"

const MHZ = [2, 4, 8, 16, 25, 30, 60, 90, 120, 144, 168]
const TABLE_20_ALL_ENABLED_MA = [2, 3, 5, 9, 12, 16, 30, 44, 56, 67, 87]
const TABLE_21_ALL_ENABLED_MA = [3, 4, 6, 11, 16, 20, 37, 53, 67, 76, 93]
const TABLE_22_ALL_ENABLED_MA = [2, 2, 3, 6, 8, 11, 20, 30, 38, 46, 59]
const WHOLE_MILLIAMP_ROUNDING = 0.5e-3
/** The tables disagree with their own sum by this much beyond rounding; the worst is Table 20 at 144 MHz, 1.34 mA over. */
const CLOSURE_SLACK = 0.023

const EVERY_PERIPHERAL: EnableRegisters = { AHB1ENR: 0x7fffffff, AHB2ENR: 0xff, AHB3ENR: 1, APB1ENR: 0x3fffffff, APB2ENR: 0x7ffff }
const NONE: EnableRegisters = { AHB1ENR: 0, AHB2ENR: 0, AHB3ENR: 0, APB1ENR: 0, APB2ENR: 0 }

function datasheetConditions(mhz: number, enabled: EnableRegisters, instructionCacheOrRam = true): SupplyState {
  return {
    hclk: mhz * 1e6,
    pclk1: (mhz * 1e6) / 4,
    pclk2: (mhz * 1e6) / 2,
    enabled,
    enabledInSleep: EVERY_PERIPHERAL,
    scale: mhz > 144 ? 1 : 2,
    runPath: instructionCacheOrRam ? "runFromCacheOrRam" : "runUncached",
    hsi: false,
    hseCrystal: false,
    lsi: false,
    lse: false,
    backupRegulator: false,
    pllVco: mhz > 25 ? 336e6 : null,
    pllDrivesHclk: mhz > 25,
    plli2sVco: null,
    i2sMode: { 2: false, 3: false },
    adcsOn: 0,
    adcsConverting: 0,
    dacChannels: 0,
    compensationCell: false,
  }
}

describe("STM32F405 supply tables (DS8626 Rev 12 Tables 20–28)", () => {
  it("add every Table 28 clock to the base and land on the 33 'all peripherals enabled' rows", () => {
    for (const [name, table, amps, cached] of [
      ["Table 20, run, ART on", TABLE_20_ALL_ENABLED_MA, runAmps, true],
      ["Table 21, run, ART off", TABLE_21_ALL_ENABLED_MA, runAmps, false],
      ["Table 22, sleep", TABLE_22_ALL_ENABLED_MA, sleepAmps, true],
    ] as const)
      MHZ.forEach((mhz, i) => {
        const got = amps(t, datasheetConditions(mhz, EVERY_PERIPHERAL, cached), 3.3)
        const want = table[i] * 1e-3
        expect.soft(got, `${name} at ${mhz} MHz`).toBeNear(want, WHOLE_MILLIAMP_ROUNDING + CLOSURE_SLACK * want)
      })
  })

  it("make Table 20's 87 mA at 168 MHz from its 40 mA base and 46.77 mA of Table 28", () => {
    const base = runAmps(t, datasheetConditions(168, NONE), 3.3)
    const all = runAmps(t, datasheetConditions(168, EVERY_PERIPHERAL), 3.3)
    expect.soft(base, "Table 20, all disabled").toBeNear(40e-3, 1e-9)
    expect.soft(all - base, "Table 28 at 168/42/84 MHz, Scale 1").toBeNear(46.77078e-3, 1e-8)
    expect.soft(all, "Table 20, all enabled").toBeNear(87e-3, WHOLE_MILLIAMP_ROUNDING)
  })

  // An estimate: the tables do not state VOS, but every column jumps from 144 to 168 MHz.
  it("charge Scale 1 Table 14 note 1's 10 % from 30 to 144 MHz, where the rows are Scale 2", () => {
    const at = (mhz: number, scale1: boolean) => runAmps(t, { ...datasheetConditions(mhz, NONE), scale: scale1 ? 1 : 2 }, 3.3)
    expect.soft(at(120, false), "120 MHz, Scale 2: Table 20's 26 mA").toBeNear(26e-3, 1e-9)
    expect.soft(at(120, true), "120 MHz, Scale 1").toBeNear(26e-3 / 0.9, 1e-9)
    expect.soft(at(16, true), "16 MHz, either scale").toBeNear(at(16, false), 1e-12)
    expect.soft(at(168, true), "168 MHz, Scale 1 as measured").toBeNear(40e-3, 1e-9)
    expect.soft(at(156, true), "between 144 and 168 MHz, both rows in Scale 1").toBeNear((31e-3 / 0.9 + 40e-3) / 2, 1e-9)
  })

  it("give Stop by regulator and flash state, plus an ADC left on (Table 23, RM0090 §5.3.5)", () => {
    const s = datasheetConditions(16, NONE)
    expect.soft(stopAmps(t, s, false, false, 3.3), "main regulator, flash in Stop").toBeNear(0.45e-3, 1e-12)
    expect.soft(stopAmps(t, s, false, true, 3.3), "main regulator, flash powered down").toBeNear(0.4e-3, 1e-12)
    expect.soft(stopAmps(t, s, true, false, 3.3), "low-power regulator, flash in Stop").toBeNear(0.31e-3, 1e-12)
    expect.soft(stopAmps(t, s, true, true, 3.3), "low-power regulator, flash powered down").toBeNear(0.28e-3, 1e-12)
    expect.soft(stopAmps(t, { ...s, adcsOn: 1 }, true, true, 3.3), "ADON left set").toBeNear(0.28e-3 + 1.6e-3, 1e-12)
  })

  it("give Standby and VBAT by backup regulator and LSE, interpolated over VDD (Tables 24 and 25)", () => {
    const s = datasheetConditions(16, NONE)
    const row = (backupRegulator: boolean, lse: boolean) => ({ ...s, backupRegulator, lse })
    expect.soft(standbyAmps(t, row(true, true), 3.3), "Standby, SRAM and RTC on, 3.3 V").toBeNear(4.0e-6, 1e-12)
    expect.soft(standbyAmps(t, row(false, true), 2.4), "Standby, RTC on, 2.4 V").toBeNear(2.7e-6, 1e-12)
    expect.soft(standbyAmps(t, row(false, false), 1.8), "Standby, neither, 1.8 V").toBeNear(1.7e-6, 1e-12)
    expect.soft(standbyAmps(t, row(true, false), 2.85), "Standby, SRAM on, half way from 2.4 to 3.3 V").toBeNear(2.8e-6, 1e-12)
    expect.soft(vbatAmps(t, true, true, 3.3), "VBAT, SRAM and RTC on, 3.3 V").toBeNear(1.68e-6, 1e-12)
    expect.soft(vbatAmps(t, false, true, 3.0), "VBAT, RTC on, a CR2032's 3.0 V").toBeNear(0.73e-6 + (0.96e-6 - 0.73e-6) * (0.6 / 0.9), 1e-12)
    expect.soft(vbatAmps(t, false, false, 2.0), "VBAT, neither").toBeNear(0.1e-6, 1e-12)
    expect.soft(vbatAmps(t, true, false, 3.6), "VBAT at 3.6 V: the 2.4–3.3 V slope carried on").toBeNear(0.86e-6 + (0.05e-6 / 0.9) * 0.3, 1e-12)
  })
})

const RCC = 0x40023800
const PWR = 0x40007000
const FLASH = 0x40023c00
const SYSCFG = 0x40013800
const ADC1 = 0x40012000
const DAC = 0x40007400
const SPI3 = 0x40003c00

function running(chip: ChipProfile = STM32F405RG, sleeping = false) {
  const { mcu, write: w, read: r } = bareStm32(chip, { busy: !sleeping })
  mcu.setClockSources({ hz: 8e6, kind: "crystal", startup: 2e-3 }, { hz: 32768, kind: "crystal", startup: 2 })
  mcu.run(2e-3)
  const amps = () => {
    mcu.supplyCurrent()
    mcu.run(1e-4)
    return mcu.supplyCurrent()
  }
  return { mcu, w, r, amps }
}

function onPll(mhz: number) {
  const m = running()
  const { w, r, mcu } = m
  w(RCC + 0x00, r(RCC) | (1 << 16))
  mcu.run(3e-3)
  w(RCC + 0x04, (1 << 22) | (7 << 24) | ((mhz * 2) << 6) | 8)
  w(RCC + 0x00, r(RCC) | (1 << 24))
  mcu.run(1e-3)
  w(FLASH + 0x00, 5)
  w(RCC + 0x08, (5 << 10) | (4 << 13) | 2)
  mcu.run(1e-4)
  expect(mcu.clocks.hclk, "the PLL drives HCLK").toBe(mhz * 1e6)
  return m
}

const RM0090_ENABLE_BITS_AND_TABLE_28_SCALE_1: readonly [string, number, number, number][] = [
  ["GPIOA", 0x30, 0, 2.7], ["GPIOB", 0x30, 1, 2.5], ["GPIOC", 0x30, 2, 2.54], ["GPIOD", 0x30, 3, 2.55], ["GPIOE", 0x30, 4, 2.68],
  ["GPIOF", 0x30, 5, 2.53], ["GPIOG", 0x30, 6, 2.51], ["GPIOH", 0x30, 7, 2.51], ["GPIOI", 0x30, 8, 2.5], ["CRC", 0x30, 12, 0.41],
  ["BKPSRAM", 0x30, 18, 0.63], ["DMA1", 0x30, 21, 37.44 + 13.1], ["DMA2", 0x30, 22, 37.69 + 13.1], ["ETHMAC", 0x30, 25, 20.43 + 13.1], ["OTGHS", 0x30, 29, 28.33 + 13.1],
  ["DCMI", 0x34, 0, 5.87], ["RNG", 0x34, 6, 1.5], ["OTGFS", 0x34, 7, 26.45], ["FSMC", 0x38, 0, 12.46],
  ["TIM2", 0x40, 0, 16.71], ["TIM3", 0x40, 1, 12.33], ["TIM4", 0x40, 2, 13.45], ["TIM5", 0x40, 3, 17.14], ["TIM6", 0x40, 4, 2.43],
  ["TIM7", 0x40, 5, 2.43], ["TIM12", 0x40, 6, 6.62], ["TIM13", 0x40, 7, 5.05], ["TIM14", 0x40, 8, 5.26], ["WWDG", 0x40, 11, 1.0],
  ["SPI2", 0x40, 14, 2.43], ["SPI3", 0x40, 15, 2.43], ["USART2", 0x40, 17, 2.69], ["USART3", 0x40, 18, 2.74], ["UART4", 0x40, 19, 3.24],
  ["UART5", 0x40, 20, 2.69], ["I2C1", 0x40, 21, 2.67], ["I2C2", 0x40, 22, 2.83], ["I2C3", 0x40, 23, 2.81], ["CAN1", 0x40, 25, 5.12],
  ["CAN2", 0x40, 26, 4.81], ["PWR", 0x40, 28, 1.0], ["DAC", 0x40, 29, 1.67],
  ["TIM1", 0x44, 0, 16.79], ["TIM8", 0x44, 1, 17.88], ["USART1", 0x44, 4, 3.51], ["USART6", 0x44, 5, 3.55], ["ADC1", 0x44, 8, 4.67],
  ["ADC2", 0x44, 9, 4.67], ["ADC3", 0x44, 10, 4.43], ["SDIO", 0x44, 11, 7.08], ["SPI1", 0x44, 12, 1.32], ["SYSCFG", 0x44, 14, 0.74],
  ["TIM9", 0x44, 16, 7.64], ["TIM10", 0x44, 17, 4.89], ["TIM11", 0x44, 18, 5.19],
]

describe("STM32 supply current", () => {
  it("is Table 21's 7 mA and the HSI's 60 µA out of reset (Table 34)", () => {
    const { amps } = running()
    expect.soft(amps(), "reset state").toBeNear(7e-3 + 60e-6, 1e-9)
  })

  it("follows the instruction path and cache (DS8626 Tables 20–21, DS10693 pp. 81–84, 106, DS11532 pp. 115–121, 139)", () => {
    const { w, amps } = running()
    w(FLASH, 1 << 10)
    expect.soft(amps(), "DCEN only: Table 21").toBeNear(7e-3 + 60e-6, 1e-9)
    w(FLASH, 1 << 9)
    expect.soft(amps(), "ICEN only: Table 20").toBeNear(5e-3 + 60e-6, 1e-9)
    w(FLASH, (1 << 9) | (1 << 10))
    expect.soft(amps(), "both").toBeNear(5e-3 + 60e-6, 1e-9)

    const f4 = running(STM32F446RE)
    expect.soft(f4.amps(), "F446 reset with HSI").toBeNear(5e-3 + 60e-6, 1e-9)
    f4.w(RCC + 4, (5 << 24) | (240 << 6) | 16)
    f4.w(RCC, f4.r(RCC) | (1 << 24))
    f4.mcu.run(0.001)
    f4.w(RCC + 8, (4 << 13) | (5 << 10) | 2)
    for (const [pc, acr, ma] of [[0x08000200, 3, 29], [0x08000200, 0x603, 18], [0x08000200, 0x703, 32], [0x20000200, 3, 18]]) {
      f4.mcu.cpu.pc = pc
      f4.w(FLASH, acr)
      expect.soft(f4.mcu.supplyCurrent(), `F446 at 120 MHz, PC ${pc.toString(16)}, ACR ${acr.toString(16)}`).toBeNear(ma * 1e-3 + 60e-6, 1e-9)
    }

    const f7 = running(STM32F767ZI)
    f7.w(RCC + 4, (6 << 24) | (144 << 6) | 8)
    f7.w(RCC, f7.r(RCC) | (1 << 24))
    f7.mcu.run(0.001)
    f7.w(FLASH, 4)
    f7.w(RCC + 8, (4 << 13) | (5 << 10) | 2)
    f7.mcu.supplyCurrent()
    for (const [pc, art, icache, single, dual] of [
      [0x00200200, false, true, 79, 65],
      [0x00200200, true, false, 52, 52],
      [0x08000200, true, false, 60, 50],
      [0x08000200, false, true, 52, 52],
      [0x00000200, false, false, 60, 60],
      [0x20020200, false, false, 60, 60],
    ] as const) {
      f7.mcu.cpu.pc = pc
      f7.w(FLASH, 4 | (art ? 1 << 9 : 0))
      f7.w(0xe000ed14, icache ? 1 << 17 : 0)
      for (const [banks, ma] of [[1, single], [2, dual]]) {
        f7.w(FLASH + 8, 0x08192a3b)
        f7.w(FLASH + 8, 0x4c5d6e7f)
        f7.w(FLASH + 0x14, banks === 1 ? 0xffffaafe : 0xdfffaafe)
        expect.soft(f7.mcu.supplyCurrent(), `144 MHz at 0x${pc.toString(16)}, ART ${art}, I-cache ${icache}, ${banks} bank(s)`).toBeNear(ma * 1e-3 + 60e-6, 1e-9)
      }
    }
  })

  it("charges enabled peripherals by bus and voltage scale (DS8626 Table 28, DS10693 pp. 97–100, RM0390 pp. 225–230, DS11532 pp. 129–132)", () => {
    for (const chip of [STM32F405RG, STM32F407VG]) {
      const { w, amps } = running(chip)
      const base = amps()
      for (const [name, offset, bit, perMhz] of RM0090_ENABLE_BITS_AND_TABLE_28_SCALE_1) {
        w(RCC + offset, 1 << bit)
        const notBonded = chip === STM32F405RG && (name === "ETHMAC" || name === "DCMI")
        expect.soft(amps() - base, `${chip.name} ${name}${notBonded ? ", not on the F405 (DS8626 Table 2)" : ""}`).toBeNear(notBonded ? 0 : perMhz * 16e-6, 1e-9)
        w(RCC + offset, offset === 0x30 ? 1 << 20 : 0)
      }
    }
    const at96MHz = (chip: ChipProfile, vos: number) => {
      const { w, r, amps, mcu } = running(chip)
      w(RCC + 0x40, 1 << 28)
      w(PWR, vos << 14)
      w(RCC + 0x40, 0)
      w(RCC + 4, (4 << 24) | (192 << 6) | 16)
      w(RCC, r(RCC) | (1 << 24))
      mcu.run(0.001)
      w(FLASH, 3)
      w(RCC + 8, (4 << 13) | (5 << 10) | 2)
      return { w, amps, base: amps() }
    }
    for (const [vos, dma1, n1, dma2, n2, matrix, uart, spi] of [
      [3, 4.13, 2.39, 4.45, 2.39, 8.15, 4.20, 1.88],
      [2, 3.56, 2.23, 3.72, 2.19, 8.10, 3.83, 1.75],
      [1, 3.51, 1.97, 3.66, 2.00, 7.13, 3.40, 1.57],
    ]) {
      const { w, amps, base } = at96MHz(STM32F446RE, vos)
      w(RCC + 0x30, 3 << 21)
      w(RCC + 0x40, 1 << 17)
      w(RCC + 0x44, 1 << 13)
      const gates = ((dma1 + dma2 + matrix) * 96 + uart * 24 + spi * 48) * 1e-6
      expect.soft(amps() - base, `F446 VOS ${vos}, idle DMA, matrix, USART2 and SPI4`).toBeNear(gates, 1e-9)
      for (const stream of [0x40026010, 0x40026028, 0x40026410]) {
        w(stream + 4, 1)
        w(stream + 8, 0x40000024)
        w(stream + 12, 0x20000000)
        w(stream, 1)
      }
      expect.soft(amps() - base, `F446 VOS ${vos}, two DMA1 streams and one DMA2 stream`).toBeNear(gates + (2 * n1 + n2) * 96e-6, 1e-9)
    }
    for (const [vos, gpio, can3, jpeg, ltdc, matrix] of [[3, 2.9, 7.4, 74.8, 51.2, 3.94], [2, 2.8, 7.1, 73.4, 50.3, 3.25], [1, 2.2, 5.6, 61.9, 41.8, 2.12]]) {
      const { w, amps, base } = at96MHz(STM32F767ZI, vos)
      w(RCC + 0x30, 1)
      w(RCC + 0x34, 2)
      w(RCC + 0x40, 1 << 13)
      w(RCC + 0x44, 1 << 26)
      expect.soft(amps() - base, `VOS ${vos}, GPIOA, JPEG, CAN3, LTDC and matrix`).toBeNear(((gpio + jpeg + matrix) * 96 + can3 * 24 + ltdc * 48) * 1e-6, 1e-9)
    }
  })

  it("takes I2S3's 2.26 µA/MHz instead of SPI3's 2.43 in I²S mode (Table 28)", () => {
    const { w, r, amps } = running()
    w(RCC + 0x40, 1 << 15)
    const spi = amps()
    w(SPI3 + 0x1c, r(SPI3 + 0x1c) | (1 << 11))
    expect.soft(amps() - spi, "I2S3 against SPI3 at 16 MHz").toBeNear((2.26 - 2.43) * 16e-6, 1e-9)
  })

  it("grows by the PLLI2S's current at its VCO, from the midpoints of Table 37", () => {
    const { w, r, amps } = running()
    const off = amps()
    w(RCC + 0x84, (2 << 28) | (192 << 6))
    w(RCC + 0x04, (r(RCC + 0x04) & ~0x3f) | 16)
    w(RCC, r(RCC) | (1 << 26))
    const at100 = (0.15 + 0.4) / 2 + (0.3 + 0.4) / 2
    const at432 = (0.45 + 0.75) / 2 + (0.55 + 0.85) / 2
    expect.soft(amps() - off, "PLLI2S at a 192 MHz VCO").toBeNear((at100 + ((192 - 100) / 332) * (at432 - at100)) * 1e-3, 1e-9)
  })

  it.each([
    { chip: STM32F405RG, adc: 4.67, on: 1.6, converting: 0.3, dac: 1.67, channel: 0.8, source: "DS8626 Tables 28, 67" },
    { chip: STM32F446RE, adc: 3.85, on: 1.6, converting: 0.3, dac: 2.40, channel: 0.475 + 0.050, source: "DS10693 pp. 82, 99–100, 141, 147" },
    { chip: STM32F767ZI, adc: 3.5, on: 1.73, converting: 0, dac: 3.6, channel: 0.75, source: "DS11532 pp. 131–132, 165" },
  ])("charges $chip.name for ADC and DAC clocks and enabled channels ($source)", ({ chip, adc, on, converting, dac, channel }) => {
    const { w, r, amps, mcu } = running(chip)
    const before = amps()
    w(RCC + 0x44, r(RCC + 0x44) | (1 << 8))
    expect.soft(amps() - before, "ADC1 clock at PCLK2 = 16 MHz").toBeNear(adc * 16e-6, 1e-9)
    w(ADC1 + 0x08, 1)
    expect.soft(amps() - before, "and ADON").toBeNear(adc * 16e-6 + on * 1e-3, 1e-9)
    w(ADC1 + 0x08, 1 | (1 << 1) | (1 << 30))
    mcu.run(1e-5)
    expect.soft(mcu.adc[0].converting, "continuous conversion running").toBe(true)
    expect.soft(amps() - before, "and converting").toBeNear(adc * 16e-6 + (on + converting) * 1e-3, 1e-9)
    w(ADC1 + 0x08, 0)
    w(RCC + 0x44, r(RCC + 0x44) & ~(1 << 8))
    w(RCC + 0x40, r(RCC + 0x40) | (1 << 29))
    w(DAC, 1 | (1 << 16))
    w(DAC + 0x20, 0x0f1c0f1c)
    expect.soft(amps() - before, "DAC clock at PCLK1 = 16 MHz and both channels").toBeNear(dac * 16e-6 + 2 * channel * 1e-3, 1e-9)
  })

  it("grows by 0.22 mA for SYSCFG's compensation cell (Table 28 note 1)", () => {
    const { w, r, amps } = running()
    w(RCC + 0x44, r(RCC + 0x44) | (1 << 14))
    const before = amps()
    w(SYSCFG + 0x20, 1)
    expect.soft(amps() - before, "CMP_PD").toBeNear(0.22e-3, 1e-9)
  })

  // 532 µA for the HSE oscillator is an estimate: DS8626 Rev 4 Table 31 gives it at 25 MHz.
  it("is Table 21's 46 mA plus the oscillators at 168 MHz from the crystal, the PLL inside it", () => {
    const { amps } = onPll(168)
    expect.soft(amps(), "busy loop at 168 MHz, ICEN off, flash latency 5").toBeNear(46e-3 + 532e-6 + 60e-6, 1e-9)
  })

  it("saves the estimated 10 % in Scale 2 at 120 MHz, PWR's clock its 1.00 to 0.56 µA/MHz", () => {
    const { w, r, amps } = onPll(120)
    w(FLASH, r(FLASH) | (1 << 9))
    w(RCC + 0x40, r(RCC + 0x40) | (1 << 28))
    const oscillators = 532e-6 + 60e-6
    expect.soft(amps(), "VOS = 1 (Scale 1, the reset value)").toBeNear(26e-3 / 0.9 + 1.0 * 30e-6 + oscillators, 1e-9)
    w(PWR, r(PWR) & ~(1 << 14))
    expect.soft(amps(), "VOS = 0 (Scale 2)").toBeNear(26e-3 + 0.56 * 30e-6 + oscillators, 1e-9)
  })

  it("drops the HSE and the PLL that Stop turned off, though HCLK is the same after it", () => {
    const { w, r, amps, mcu } = running()
    w(RCC + 0x00, r(RCC) | (1 << 16))
    mcu.run(3e-3)
    w(RCC + 0x04, (1 << 22) | (7 << 24) | (192 << 6) | 8)
    w(RCC + 0x00, r(RCC) | (1 << 24))
    mcu.run(1e-3)
    const pll = 0.275e-3 + 0.35e-3 + ((192 - 100) / 332) * (0.6e-3 + 0.7e-3 - (0.275e-3 + 0.35e-3))
    expect.soft(amps(), "HSI system clock with the HSE and the PLL running beside it").toBeNear(7e-3 + 60e-6 + 532e-6 + pll, 1e-9)
    mcu.rcc.enterStop()
    expect.soft(mcu.supplyCurrent(), "after Stop: HSI alone").toBeNear(7e-3 + 60e-6, 1e-9)
  })

  it.each([
    { chip: STM32F405RG, source: "DS8626 Table 23", rows: [[0, 450], [1 << 9, 400], [1, 310], [(1 << 9) | 1, 280]] },
    { chip: STM32F446RE, source: "DS10693 p. 88", rows: [[0, 234], [1 << 9, 205], [1, 150], [(1 << 9) | 1, 121], [0xc0800, 119], [0xc0401, 55]] },
    { chip: STM32F767ZI, source: "DS11532 p. 124", rows: [[0, 550], [1 << 9, 500], [1, 420], [(1 << 9) | 1, 370], [0xc0800, 180], [0xc0401, 130]] },
  ])("selects $chip.name Stop current by regulator, flash and under-drive ($source)", ({ chip, rows }) => {
    const { w, mcu } = running(chip)
    w(RCC + 0x40, 1 << 28)
    mcu.lowPower = "stop"
    for (const [cr, ua] of rows) {
      w(PWR, cr)
      expect.soft(mcu.supplyCurrent(), `PWR 0x${cr.toString(16)}`).toBeNear(ua * 1e-6, 1e-12)
    }
  })

  it.each([
    { chip: STM32F405RG, source: "DS8626 Tables 24–25", rows: [[0, 3.4, 1.42]] },
    { chip: STM32F446RE, source: "DS10693 pp. 89–90, RM0390 p. 159", rows: [[0, 3.44, 1.62], [1, 4.33, 2.40]] },
    { chip: STM32F767ZI, source: "DS11532 pp. 125–126, 137", rows: [[0, 3.4, 1.54], [1, 3.7, 1.73], [2, 3.5, 1.57], [3, 3.7, 1.87]] },
  ])("uses $chip.name backup SRAM and LSE drive in Standby and on VBAT ($source)", ({ chip, rows }) => {
    const { w, r, mcu } = running(chip)
    w(RCC + 0x40, r(RCC + 0x40) | (1 << 28))
    w(PWR, r(PWR) | (1 << 8))
    w(RCC + 0x70, 1)
    w(PWR + 0x04, r(PWR + 0x04) | (1 << 9))
    mcu.setSupply(2.4)
    mcu.lowPower = "standby"
    for (const [drive, standby, battery] of rows) {
      w(RCC + 0x70, 0x8100)
      w(RCC + 0x70, 0x8101 | (drive << 3))
      expect.soft(mcu.supplyCurrent(), `Standby at 2.4 V, LSEDRV ${drive}`).toBeNear(standby * 1e-6, 1e-12)
      expect.soft(mcu.backupDomainCurrent(2.4), `VBAT at 2.4 V, LSEDRV ${drive}`).toBeNear(battery * 1e-6, 1e-12)
    }
  })

  it.each([
    { chip: STM32F405RG, cr: 0, sleep: 2e-3 + 60e-6, tim2: 16.71, source: "DS8626 Tables 22, 28, 34" },
    { chip: STM32F446RE, cr: 0, sleep: 3.89e-3, tim2: 15.07, source: "DS10693 pp. 87, 99" },
    { chip: STM32F446RE, cr: 0x100000, sleep: 1e-3, tim2: 15.07, source: "DS10693 pp. 87, 99, RM0390 pp. 111–112" },
    { chip: STM32F446RE, cr: 0x100200, sleep: 1e-3, tim2: 15.07, source: "DS10693 pp. 87, 99, RM0390 pp. 111–112" },
    { chip: STM32F767ZI, cr: 0, sleep: 4e-3 + 60e-6, tim2: 14.7, source: "DS11532 pp. 123, 130–131, 139" },
  ])("counts TIM2 in $chip.name Sleep with PWR_CR=$cr only while LPENR keeps its clock ($source)", ({ chip, cr, sleep: base, tim2 }) => {
    const { w, r, amps } = running(chip, true)
    if (cr) {
      w(RCC + 0x40, 1 << 28)
      w(PWR, cr)
      w(RCC + 0x40, 0)
    }
    expect.soft(amps(), "asleep at reset HCLK with HSI").toBeNear(base, 1e-9)
    w(RCC + 0x40, r(RCC + 0x40) | 1)
    expect.soft(amps(), "TIM2 enabled, LPENR's reset value keeping it").toBeNear(base + tim2 * 16e-6, 1e-9)
    w(RCC + 0x60, r(RCC + 0x60) & ~1)
    expect.soft(amps(), "TIM2LPEN cleared").toBeNear(base, 1e-9)
  })

  it.each([
    { chip: STM32F405RG, ma: 12, bank: 1, source: "DS8626 Table 39" },
    { chip: STM32F446RE, ma: 12, bank: 1, sector: 7, source: "DS10693 pp. 111–112, RM0390 p. 65" },
    { chip: STM32F767ZI, ma: 24, bank: 1, source: "DS11532 pp. 150–151" },
    { chip: STM32F767ZI, ma: 24, bank: 2, source: "DS11532 pp. 150–151" },
  ])("charges $chip.name for x32 sector erase in bank $bank while busy ($source)", ({ chip, ma, bank, sector = bank === 2 ? 27 : 11 }) => {
    const { w, amps, mcu } = running(chip)
    if (chip === STM32F767ZI) {
      w(FLASH + 8, 0x08192a3b)
      w(FLASH + 8, 0x4c5d6e7f)
      w(FLASH + 0x14, 0xdfffaafe)
    }
    const before = amps()
    w(FLASH + 0x04, 0x45670123)
    w(FLASH + 0x04, 0xcdef89ab)
    w(FLASH + 0x10, (2 << 8) | (1 << 1) | (sector << 3) | (1 << 16))
    mcu.runUntil(mcu.time + 0.5)
    expect.soft(mcu.supplyCurrent() - before, "the first half second of erasing, PSIZE x32 set with STRT").toBeNear(ma * 1e-3, 1e-9)
    mcu.runUntil(mcu.time + 3)
    expect.soft(amps() - before, "after it").toBeNear(0, 1e-9)
  })

  it("carries each word program's charge, 16 µs at its own PSIZE's current, to the circuit's load", () => {
    const program = (psize: number, at: number) => {
      const { w, mcu } = running()
      for (let k = 0; k < 20; k++) {
        mcu.runUntil(mcu.time + 20e-6)
        mcu.supplyLoad()
      }
      const base = mcu.supplyLoad()
      w(FLASH + 0x04, 0x45670123)
      w(FLASH + 0x04, 0xcdef89ab)
      let charge = 0
      for (const size of [psize, 2].slice(0, at)) {
        w(FLASH + 0x10, (size << 8) | 1)
        mcu.bus.write(0x08080000 + 4 * size, 0, (1 << size) as 1 | 2 | 4)
      }
      for (let k = 0; k < 50; k++) {
        mcu.runUntil(mcu.time + 20e-6)
        charge += (mcu.supplyLoad() - base) * 20e-6
      }
      return charge
    }
    expect.soft(program(2, 1), "one x32 word").toBeNearRel(12e-3 * 16e-6, 0.03)
    expect.soft(program(0, 2), "an x8 byte, then an x32 word").toBeNearRel((5e-3 + 12e-3) * 16e-6, 0.03)
  })

  it("follows a PLL's VCO when the board's crystal changes and no register does", () => {
    const { w, r, amps, mcu } = running()
    w(RCC + 0x00, r(RCC) | (1 << 16))
    mcu.run(3e-3)
    w(RCC + 0x04, (1 << 22) | (7 << 24) | (100 << 6) | 8)
    w(RCC + 0x00, r(RCC) | (1 << 24))
    mcu.run(1e-3)
    const at100 = amps()
    mcu.setClockSources({ hz: 16e6, kind: "crystal", startup: 2e-3 }, { hz: 32768, kind: "crystal", startup: 2 })
    mcu.run(3e-3)
    const vcoAmps = (mhz: number) => 0.625e-3 + ((mhz - 100) / 332) * (1.3e-3 - 0.625e-3)
    expect.soft(amps() - at100, "VCO 100 → 200 MHz").toBeNear(vcoAmps(200) - vcoAmps(100), 1e-9)
  })

  it("loads the circuit with the table's current at any VDD", () => {
    const { mcu } = running()
    for (const vdd of [1.8, 2.4, 3.3, 3.6]) {
      mcu.setSupply(vdd)
      for (let k = 0; k < 5000; k++) {
        mcu.runUntil(mcu.time + 20e-6)
        mcu.supplyLoad()
      }
      const amps = mcu.supplyCurrent()
      const resistance = STM32F405RG.electrical.vdd / mcu.supplyLoad()
      expect.soft(vdd / resistance, `at ${vdd} V, within the 10 mV the load's VDD is held to`).toBeNearRel(amps, 0.005 / vdd)
    }
  })

  it("takes Table 25's row on VBAT by BRE and the LSE", () => {
    const { w, r, mcu } = running()
    w(RCC + 0x40, r(RCC + 0x40) | (1 << 28))
    w(PWR, r(PWR) | (1 << 8))
    expect.soft(mcu.backupDomainCurrent(3.3), "nothing on").toBeNear(0.1e-6, 1e-12)
    w(RCC + 0x70, 1)
    mcu.run(2.1)
    expect.soft(mcu.backupDomainCurrent(3.3), "LSE on").toBeNear(0.96e-6, 1e-12)
    w(PWR + 0x04, r(PWR + 0x04) | (1 << 9))
    expect.soft(mcu.backupDomainCurrent(1.8), "and BRE, at 1.8 V").toBeNear(1.29e-6, 1e-12)
  })
})
