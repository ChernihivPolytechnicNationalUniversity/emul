import { describe, expect, it } from "vitest"
import { l476 } from "../lib/l476"

const RCC = 0x40021000
const GPIO = 0x48000000
const SYSCFG = 0x40010000
const EXTI = 0x40010400
const AHB1ENR = RCC + 0x48
const AHB2ENR = RCC + 0x4c
const APB1ENR1 = RCC + 0x58
const APB1ENR2 = RCC + 0x5c
const APB2ENR = RCC + 0x60

const ALL = 0xffffffff
const hex = (v: number) => `0x${(v >>> 0).toString(16).padStart(8, "0")}`

type Register = { name: string; at: number; reset: number; keeps?: number; page: number }

const REGISTERS: Record<string, Register[]> = {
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
    it(`${block}: reset values and implemented bits, pp. ${registers[0].page}-${registers.at(-1)!.page}`, () => {
      const after = clocked()
      const written = clocked()
      for (const { name, at, reset, keeps, page } of registers) {
        expect.soft(hex(after.read(at)), `${block} ${name} after reset, p. ${page}`).toBe(hex(reset))
        if (keeps === undefined) continue
        written.write(at, ALL)
        expect.soft(hex(written.read(at)), `${block} ${name} after writing all ones, p. ${page}`).toBe(hex(keeps))
      }
    })
  }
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
  it("keeps the set-only bits of CFGR2 and SWPR and the cleared firewall bit until a reset (pp. 318, 324-325)", () => {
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

