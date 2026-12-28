import { describe, expect, it } from "vitest"
import { l476 } from "../lib/l476"

const RCC = 0x40021000
const GPIO = 0x48000000
const SYSCFG = 0x40010000
const EXTI = 0x40010400
const DMA1 = 0x40020000
const ADC1 = 0x50040000
const ADC_COMMON = ADC1 + 0x300
const USART2 = 0x40004400
const TIM2 = 0x40000000
const TIM3 = 0x40000400
const I2C1 = 0x40005400
const SPI1 = 0x40013000
const AHB1ENR = RCC + 0x48
const AHB2ENR = RCC + 0x4c
const APB1ENR1 = RCC + 0x58
const APB1ENR2 = RCC + 0x5c
const APB2ENR = RCC + 0x60

const ALL = 0xffffffff
const hex = (v: number) => `0x${(v >>> 0).toString(16).padStart(8, "0")}`

type Register = { name: string; at: number; reset: number; keeps?: number; page: number }

const REGISTERS: Record<string, Register[]> = {
  RCC: [
    { name: "CR", at: RCC, reset: 0x00000063, page: 224 },
    { name: "ICSCR", at: RCC + 0x04, reset: 0x10000000, keeps: 0x1f00ff00, page: 227 },
    { name: "CFGR", at: RCC + 0x08, reset: 0, page: 228 },
    { name: "PLLCFGR", at: RCC + 0x0c, reset: 0x1000, keeps: 0x07737f73, page: 230 },
    { name: "PLLSAI1CFGR", at: RCC + 0x10, reset: 0x1000, keeps: 0x07737f00, page: 233 },
    { name: "PLLSAI2CFGR", at: RCC + 0x14, reset: 0x1000, keeps: 0x07037f00, page: 236 },
    { name: "CIER", at: RCC + 0x18, reset: 0, keeps: 0x2ff, page: 238 },
    { name: "CIFR", at: RCC + 0x1c, reset: 0, keeps: 0, page: 239 },
    { name: "CICR", at: RCC + 0x20, reset: 0, keeps: 0, page: 240 },
    { name: "AHB1SMENR", at: RCC + 0x68, reset: 0x00011303, keeps: 0x00011303, page: 260 },
    { name: "AHB2SMENR", at: RCC + 0x6c, reset: 0x000532ff, page: 261 },
    { name: "AHB3SMENR", at: RCC + 0x70, reset: 0x00000101, keeps: 0x00000101, page: 263 },
    { name: "APB1SMENR1", at: RCC + 0x78, reset: 0xf2feca3f, keeps: 0xf2feca3f, page: 264 },
    { name: "APB1SMENR2", at: RCC + 0x7c, reset: 0x00000025, keeps: 0x00000025, page: 267 },
    { name: "APB2SMENR", at: RCC + 0x80, reset: 0x01677c01, keeps: 0x01677c01, page: 269 },
    { name: "CCIPR", at: RCC + 0x88, reset: 0, keeps: ALL, page: 270 },
    { name: "BDCR", at: RCC + 0x90, reset: 0, page: 273 },
    { name: "CSR", at: RCC + 0x94, reset: 0x0c000600, page: 275 },
  ],
  GPIO: [
    { name: "GPIOA_MODER", at: GPIO, reset: 0xabffffff, keeps: ALL, page: 306 },
    { name: "GPIOB_MODER", at: GPIO + 0x400, reset: 0xfffffebf, keeps: ALL, page: 306 },
    { name: "GPIOC_MODER", at: GPIO + 0x800, reset: 0xffffffff, page: 306 },
    { name: "GPIOG_MODER", at: GPIO + 0x1800, reset: 0xffffffff, page: 306 },
    { name: "GPIOH_MODER", at: GPIO + 0x1c00, reset: 0x0000000f, page: 306 },
    { name: "GPIOA_OTYPER", at: GPIO + 0x04, reset: 0, keeps: 0xffff, page: 306 },
    { name: "GPIOA_OSPEEDR", at: GPIO + 0x08, reset: 0x0c000000, keeps: ALL, page: 307 },
    { name: "GPIOB_OSPEEDR", at: GPIO + 0x408, reset: 0, keeps: ALL, page: 307 },
    { name: "GPIOA_PUPDR", at: GPIO + 0x0c, reset: 0x64000000, page: 307 },
    { name: "GPIOB_PUPDR", at: GPIO + 0x40c, reset: 0x00000100, page: 307 },
    { name: "GPIOC_PUPDR", at: GPIO + 0x80c, reset: 0, page: 307 },
    { name: "GPIOA_ODR", at: GPIO + 0x14, reset: 0, keeps: 0xffff, page: 308 },
    { name: "GPIOA_ASCR", at: GPIO + 0x2c, reset: 0, keeps: 0xffff, page: 313 },
  ],
  SYSCFG: [
    { name: "MEMRMP", at: SYSCFG, reset: 0, page: 316 },
    { name: "CFGR1", at: SYSCFG + 0x04, reset: 0x7c000001, keeps: 0xfc7f0101, page: 317 },
    { name: "EXTICR1", at: SYSCFG + 0x08, reset: 0, keeps: 0x7777, page: 319 },
    { name: "EXTICR2", at: SYSCFG + 0x0c, reset: 0, keeps: 0x7777, page: 320 },
    { name: "EXTICR3", at: SYSCFG + 0x10, reset: 0, keeps: 0x7777, page: 321 },
    { name: "EXTICR4", at: SYSCFG + 0x14, reset: 0, keeps: 0x7777, page: 323 },
    { name: "SCSR", at: SYSCFG + 0x18, reset: 0, keeps: 0, page: 324 },
    { name: "CFGR2", at: SYSCFG + 0x1c, reset: 0, keeps: 0xf, page: 324 },
    { name: "SWPR", at: SYSCFG + 0x20, reset: 0, keeps: ALL, page: 325 },
    { name: "SKR", at: SYSCFG + 0x24, reset: 0, keeps: 0, page: 326 },
  ],
  EXTI: [
    { name: "IMR1", at: EXTI, reset: 0xff820000, keeps: ALL, page: 404 },
    { name: "EMR1", at: EXTI + 0x04, reset: 0, keeps: ALL, page: 404 },
    { name: "RTSR1", at: EXTI + 0x08, reset: 0, keeps: 0x007dffff, page: 404 },
    { name: "FTSR1", at: EXTI + 0x0c, reset: 0, keeps: 0x007dffff, page: 405 },
    { name: "SWIER1", at: EXTI + 0x10, reset: 0, keeps: 0x007dffff, page: 406 },
    { name: "PR1", at: EXTI + 0x14, reset: 0, page: 407 },
    { name: "IMR2", at: EXTI + 0x20, reset: 0x00000087, keeps: 0xff, page: 407 },
    { name: "EMR2", at: EXTI + 0x24, reset: 0, keeps: 0xff, page: 408 },
    { name: "RTSR2", at: EXTI + 0x28, reset: 0, keeps: 0x78, page: 408 },
    { name: "FTSR2", at: EXTI + 0x2c, reset: 0, keeps: 0x78, page: 409 },
    { name: "SWIER2", at: EXTI + 0x30, reset: 0, keeps: 0x78, page: 409 },
    { name: "PR2", at: EXTI + 0x34, reset: 0, page: 410 },
  ],
  DMA: [
    { name: "ISR", at: DMA1, reset: 0, keeps: 0, page: 351 },
    { name: "IFCR", at: DMA1 + 0x04, reset: 0, keeps: 0, page: 353 },
    { name: "CNDTR1", at: DMA1 + 0x0c, reset: 0, keeps: 0xffff, page: 357 },
    { name: "CPAR1", at: DMA1 + 0x10, reset: 0, keeps: ALL, page: 358 },
    { name: "CMAR1", at: DMA1 + 0x14, reset: 0, keeps: ALL, page: 359 },
    { name: "CSELR", at: DMA1 + 0xa8, reset: 0, keeps: 0x0fffffff, page: 359 },
    { name: "CCR7", at: DMA1 + 0x80, reset: 0, keeps: 0x7fff, page: 355 },
  ],
  ADC: [
    { name: "ISR", at: ADC1, reset: 0, keeps: 0, page: 582 },
    { name: "IER", at: ADC1 + 0x04, reset: 0, keeps: 0x7ff, page: 584 },
    { name: "CR", at: ADC1 + 0x08, reset: 0x20000000, page: 586 },
    { name: "CFGR", at: ADC1 + 0x0c, reset: 0x80000000, keeps: 0xffff7ffb, page: 589 },
    { name: "CFGR2", at: ADC1 + 0x10, reset: 0, keeps: 0x7ff, page: 593 },
    { name: "SMPR1", at: ADC1 + 0x14, reset: 0, keeps: 0x3fffffff, page: 595 },
    { name: "SMPR2", at: ADC1 + 0x18, reset: 0, keeps: 0x07ffffff, page: 596 },
    { name: "TR1", at: ADC1 + 0x20, reset: 0x0fff0000, keeps: 0x0fff0fff, page: 597 },
    { name: "TR2", at: ADC1 + 0x24, reset: 0x00ff0000, keeps: 0x00ff00ff, page: 598 },
    { name: "TR3", at: ADC1 + 0x28, reset: 0x00ff0000, keeps: 0x00ff00ff, page: 598 },
    { name: "SQR1", at: ADC1 + 0x30, reset: 0, keeps: 0x1f7df7cf, page: 599 },
    { name: "SQR2", at: ADC1 + 0x34, reset: 0, keeps: 0x1f7df7df, page: 600 },
    { name: "SQR3", at: ADC1 + 0x38, reset: 0, keeps: 0x1f7df7df, page: 601 },
    { name: "SQR4", at: ADC1 + 0x3c, reset: 0, keeps: 0x7df, page: 602 },
    { name: "DR", at: ADC1 + 0x40, reset: 0, keeps: 0, page: 603 },
    { name: "JSQR", at: ADC1 + 0x4c, reset: 0, keeps: 0x7df7dfff, page: 603 },
    { name: "OFR1", at: ADC1 + 0x60, reset: 0, keeps: 0xfc000fff, page: 605 },
    { name: "AWD2CR", at: ADC1 + 0xa0, reset: 0, keeps: 0x7ffff, page: 606 },
    { name: "AWD3CR", at: ADC1 + 0xa4, reset: 0, keeps: 0x7ffff, page: 607 },
    { name: "DIFSEL", at: ADC1 + 0xb0, reset: 0, page: 607 },
    { name: "CALFACT", at: ADC1 + 0xb4, reset: 0, page: 608 },
    { name: "CCR", at: ADC_COMMON + 0x08, reset: 0, keeps: 0x01ffef1f, page: 610 },
  ],
  USART2: [
    { name: "CR2", at: USART2 + 0x04, reset: 0, page: 1370 },
    { name: "CR3", at: USART2 + 0x08, reset: 0, page: 1374 },
    { name: "BRR", at: USART2 + 0x0c, reset: 0, keeps: 0xffff, page: 1378 },
    { name: "GTPR", at: USART2 + 0x10, reset: 0, keeps: 0xffff, page: 1378 },
    { name: "RTOR", at: USART2 + 0x14, reset: 0, keeps: ALL, page: 1380 },
    { name: "ISR", at: USART2 + 0x1c, reset: 0xc0, keeps: 0xc0, page: 1382 },
    { name: "CR1", at: USART2, reset: 0, keeps: 0x1fffffff, page: 1367 },
  ],
  TIM: [
    { name: "TIM2_CR1", at: TIM2, reset: 0, page: 1049 },
    { name: "TIM2_CR2", at: TIM2 + 0x04, reset: 0, page: 1050 },
    { name: "TIM2_SMCR", at: TIM2 + 0x08, reset: 0, page: 1052 },
    { name: "TIM2_DIER", at: TIM2 + 0x0c, reset: 0, page: 1055 },
    { name: "TIM2_SR", at: TIM2 + 0x10, reset: 0, keeps: 0, page: 1056 },
    { name: "TIM2_CCMR1", at: TIM2 + 0x18, reset: 0, page: 1058 },
    { name: "TIM2_CCER", at: TIM2 + 0x20, reset: 0, page: 1064 },
    { name: "TIM2_PSC", at: TIM2 + 0x28, reset: 0, keeps: 0xffff, page: 1066 },
    { name: "TIM2_ARR", at: TIM2 + 0x2c, reset: ALL, keeps: ALL, page: 1067 },
    { name: "TIM3_ARR", at: TIM3 + 0x2c, reset: 0xffff, keeps: 0xffff, page: 1067 },
    { name: "TIM2_CCR1", at: TIM2 + 0x34, reset: 0, keeps: ALL, page: 1067 },
    { name: "TIM3_CCR1", at: TIM3 + 0x34, reset: 0, keeps: 0xffff, page: 1067 },
  ],
  I2C1: [
    { name: "OAR1", at: I2C1 + 0x08, reset: 0, keeps: 0x87ff, page: 1312 },
    { name: "OAR2", at: I2C1 + 0x0c, reset: 0, keeps: 0x87fe, page: 1313 },
    { name: "TIMINGR", at: I2C1 + 0x10, reset: 0, keeps: 0xf0ffffff, page: 1314 },
    { name: "TIMEOUTR", at: I2C1 + 0x14, reset: 0, keeps: 0x8fff9fff, page: 1315 },
    { name: "ISR", at: I2C1 + 0x18, reset: 1, page: 1316 },
    { name: "CR1", at: I2C1, reset: 0, page: 1308 },
    { name: "CR2", at: I2C1 + 0x04, reset: 0, page: 1310 },
  ],
  SPI1: [
    { name: "CR2", at: SPI1 + 0x04, reset: 0x700, keeps: 0x7fff, page: 1461 },
    { name: "SR", at: SPI1 + 0x08, reset: 2, page: 1463 },
    { name: "CRCPR", at: SPI1 + 0x10, reset: 7, keeps: 0xffff, page: 1465 },
    { name: "CR1", at: SPI1, reset: 0, page: 1459 },
  ],
}

function clocked() {
  const chip = l476()
  chip.write(AHB1ENR, 0x00011103)
  chip.write(AHB2ENR, 0x000430ff)
  chip.write(APB1ENR1, 0xf2fec23f)
  chip.write(APB1ENR2, 0x25)
  chip.write(APB2ENR, 0x01677c01)
  return chip
}

describe("STM32L476RG registers, RM0351 Rev 11", () => {
  for (const [block, registers] of Object.entries(REGISTERS)) {
    const pages = registers.map((r) => r.page)
    it(`${block}: reset values and implemented bits, pp. ${Math.min(...pages)}-${Math.max(...pages)}`, () => {
      const after = clocked()
      const written = clocked()
      for (const { name, at, reset, page } of registers) expect.soft(hex(after.read(at)), `${block} ${name} after reset, p. ${page}`).toBe(hex(reset))
      const masked = registers.flatMap((r) => (r.keeps === undefined ? [] : [{ ...r, keeps: r.keeps }]))
      expect(masked, "registers whose implemented bits the manual gives").not.toHaveLength(0)
      for (const { name, at, keeps, page } of masked) {
        written.write(at, ALL)
        expect.soft(hex(written.read(at)), `${block} ${name} after writing all ones, p. ${page}`).toBe(hex(keeps))
      }
    })
  }

  it("RCC bus resets and enables: reset values and implemented bits, pp. 242-260", () => {
    const BUSES: Register[] = [
      { name: "AHB1RSTR", at: RCC + 0x28, reset: 0, keeps: 0x00011103, page: 242 },
      { name: "AHB2RSTR", at: RCC + 0x2c, reset: 0, keeps: 0x000430ff, page: 243 },
      { name: "AHB3RSTR", at: RCC + 0x30, reset: 0, keeps: 0x00000101, page: 245 },
      { name: "APB1RSTR1", at: RCC + 0x38, reset: 0, keeps: 0xf2fec23f, page: 246 },
      { name: "APB1RSTR2", at: RCC + 0x3c, reset: 0, keeps: 0x00000025, page: 248 },
      { name: "APB2RSTR", at: RCC + 0x40, reset: 0, keeps: 0x01677c01, page: 249 },
      { name: "AHB1ENR", at: RCC + 0x48, reset: 0x100, keeps: 0x00011103, page: 250 },
      { name: "AHB2ENR", at: RCC + 0x4c, reset: 0, keeps: 0x000430ff, page: 252 },
      { name: "AHB3ENR", at: RCC + 0x50, reset: 0, keeps: 0x00000101, page: 253 },
      { name: "APB1ENR1", at: RCC + 0x58, reset: 0, keeps: 0xf2feca3f, page: 254 },
      { name: "APB1ENR2", at: RCC + 0x5c, reset: 0, keeps: 0x00000025, page: 257 },
      { name: "APB2ENR", at: RCC + 0x60, reset: 0, keeps: 0x01677c81, page: 259 },
    ]
    const chip = l476()
    for (const { name, at, reset, keeps, page } of BUSES) {
      expect.soft(hex(chip.read(at)), `${name} after reset, p. ${page}`).toBe(hex(reset))
      chip.write(at, ALL)
      expect.soft(hex(chip.read(at)), `${name} after writing all ones, p. ${page}`).toBe(hex(keeps!))
      chip.write(at, 0)
    }
  })
})

describe("STM32L476RG EXTI, RM0351 Rev 11 section 14", () => {
  const LINE_TO_IRQ: [line: number, irq: number, source: string][] = [
    [0, 6, "GPIO"], [1, 7, "GPIO"], [2, 8, "GPIO"], [3, 9, "GPIO"], [4, 10, "GPIO"],
    [5, 23, "GPIO"], [9, 23, "GPIO"], [10, 40, "GPIO"], [15, 40, "GPIO"],
    [16, 1, "PVD"], [18, 41, "RTC alarms"], [19, 2, "RTC tamper, timestamp, CSS_LSE"], [20, 3, "RTC wake-up timer"],
    [21, 64, "COMP1"], [22, 64, "COMP2"], [35, 1, "PVM1"], [36, 1, "PVM2"], [37, 1, "PVM3"], [38, 1, "PVM4"],
  ]
  const bank = (line: number) => (line < 32 ? 0 : 0x20)

  it("sends each configurable line to the interrupt of Tables 61 and 62 (pp. 395-398, 402-403)", () => {
    for (const [line, irq, source] of LINE_TO_IRQ) {
      const chip = clocked()
      const at = EXTI + bank(line)
      const bit = (1 << (line & 31)) >>> 0
      chip.write(at + 0x10, bit)
      expect.soft(chip.read(at + 0x14), `line ${line} masked: no pending flag`).toBe(0)
      chip.write(at + 0x10, 0)
      chip.set(at, bit)
      chip.write(at + 0x10, bit)
      expect.soft(chip.read(at + 0x14), `line ${line} (${source}): pending flag`).toBe(bit)
      expect.soft(chip.pending(irq), `line ${line} (${source}): IRQ ${irq}`).toBe(true)
      chip.write(at + 0x14, bit)
      expect.soft(chip.read(at + 0x14), `line ${line}: flag cleared by writing 1`).toBe(0)
      expect.soft(chip.read(at + 0x10), `line ${line}: SWIER bit cleared with it`).toBe(0)
    }
  })

  it("lets only an input, output or alternate-function pin reach EXTI, not an analog one (p. 302)", () => {
    const chip = clocked()
    const edge = () => {
      chip.pad("PC13", false)
      chip.pad("PC13", true)
      chip.pad("PC13", false)
      const seen = chip.read(EXTI + 0x14)
      chip.write(EXTI + 0x14, ALL)
      return seen
    }
    chip.write(SYSCFG + 0x14, 2 << 4)
    chip.set(EXTI, 1 << 13)
    chip.write(EXTI + 0x0c, 1 << 13)
    expect.soft(edge(), "PC13 in its analog reset state").toBe(0)
    chip.clear(GPIO + 0x800, 3 << 26)
    expect.soft(edge(), "PC13 as an input").toBe(1 << 13)
  })
})

describe("STM32L476RG SYSCFG, RM0351 Rev 11 section 9", () => {
  it("keeps CFGR2, SWPR and the cleared firewall bit until a reset (pp. 318, 324-325)", () => {
    const chip = clocked()
    chip.write(SYSCFG + 0x1c, 0x4)
    chip.write(SYSCFG + 0x1c, 0)
    expect.soft(chip.read(SYSCFG + 0x1c), "PVDL").toBe(0x4)
    chip.write(SYSCFG + 0x20, 0x10)
    chip.write(SYSCFG + 0x20, 0)
    expect.soft(chip.read(SYSCFG + 0x20), "P4WP").toBe(0x10)
    chip.clear(SYSCFG + 0x04, 1)
    chip.set(SYSCFG + 0x04, 1)
    expect.soft(chip.read(SYSCFG + 0x04) & 1, "FWDIS").toBe(0)
    chip.reset("system")
    chip.write(APB2ENR, 1)
    expect.soft(chip.read(SYSCFG + 0x1c), "CFGR2 after a system reset").toBe(0)
    expect.soft(chip.read(SYSCFG + 0x20), "SWPR after a system reset").toBe(0)
    expect.soft(chip.read(SYSCFG + 0x04), "CFGR1 after a system reset").toBe(0x7c000001)
  })

  it("erases SRAM2 on SRAM2ER only after the 0xCA, 0x53 key (pp. 324, 326)", () => {
    const SRAM2 = 0x10000000
    const chip = clocked()
    chip.write(SRAM2 + 0x7ffc, 0x12345678)
    chip.write(SYSCFG + 0x18, 1)
    expect.soft(chip.read(SRAM2 + 0x7ffc), "without the key").toBe(0x12345678)
    chip.write(SYSCFG + 0x24, 0xca)
    chip.write(SYSCFG + 0x24, 0x54)
    chip.write(SYSCFG + 0x18, 1)
    expect.soft(chip.read(SRAM2 + 0x7ffc), "with a wrong second key").toBe(0x12345678)
    chip.write(SYSCFG + 0x24, 0xca)
    chip.write(SYSCFG + 0x24, 0x53)
    chip.write(SYSCFG + 0x18, 1)
    chip.run(1e-3)
    expect.soft(chip.read(SRAM2 + 0x7ffc), "with the key").toBe(0)
    expect.soft(chip.read(SYSCFG + 0x18), "SRAM2ER and SRAM2BSY after the erase").toBe(0)
  })

  it("maps flash, system memory or SRAM1 at address 0 by MEM_MODE (p. 317)", () => {
    const chip = clocked()
    chip.write(0x20000000, 0xcafef00d)
    chip.write(SYSCFG, 3)
    expect.soft(chip.read(0), "SRAM1 at 0").toBe(0xcafef00d)
    chip.write(SYSCFG, 0)
    expect.soft(chip.read(0), "flash at 0").toBe(chip.read(0x08000000))
    chip.write(SYSCFG, 1)
    expect.soft(chip.read(0), "system memory at 0").toBe(chip.read(0x1fff0000))
  })

  it("names what the SYSCFG bits switch on that the emulator lacks", () => {
    const cases: [offset: number, bits: number, expected: string][] = [
      [0x00, 0x100, "SYSCFG MEMRMP FB_MODE: flash banks swapped"],
      [0x00, 0x002, "SYSCFG remap of the FMC at address 0"],
      [0x00, 0x006, "SYSCFG remap of the QUADSPI at address 0"],
      [0x1c, 0x001, "SYSCFG CFGR2 CLL: core lockup to the timer break inputs"],
      [0x1c, 0x002, "SYSCFG CFGR2 SPL: SRAM2 parity error to the timer break inputs"],
      [0x1c, 0x008, "SYSCFG CFGR2 ECCL: flash ECC error to the timer break inputs"],
      [0x20, 0x001, "SYSCFG SWPR: SRAM2 write protection"],
    ]
    for (const [offset, bits, expected] of cases) {
      const chip = clocked()
      chip.set(SYSCFG + offset, bits)
      expect.soft(chip.reported(), expected).toContain(expected)
    }
    const firewalled = clocked()
    firewalled.clear(SYSCFG + 0x04, 1)
    expect.soft(firewalled.reported()).toContain("SYSCFG CFGR1 FWDIS: firewall")
    expect.soft(clocked().reported(), "nothing reported at reset").toEqual([])
  })
})
