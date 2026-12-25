import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F746IG, STM32L476RG } from "@/mcu/chip"
import { Stm32 } from "@/mcu/stm32f429"

const CHIPS = [
  { chip: STM32L476RG, bdcr: 0x40021090, pwrClock: { at: 0x40021058, bit: 1 << 28 }, backupRegulator: false, source: "RM0351 Rev 11 pp. 206, 274, 1220" },
  { chip: STM32F429ZI, bdcr: 0x40023870, pwrClock: { at: 0x40023840, bit: 1 << 28 }, backupRegulator: true, source: "RM0090 Rev 22 pp. 152, 200, 813, 819" },
  { chip: STM32F746IG, bdcr: 0x40023870, pwrClock: { at: 0x40023840, bit: 1 << 28 }, backupRegulator: true, source: "RM0385 Rev 9 pp. 134, 185, 922, 929" },
]
const PWR_CR = 0x40007000
const PWR_CSR = 0x40007004
const DBP = 1 << 8
const BRE = 1 << 9
const BDRST = 1 << 16
const RTC_ON_LSI = (1 << 15) | (2 << 8)
const RTC_PRER = 0x40002810
const RTC_WPR = 0x40002824
const RTC_BKP0R = 0x40002850
const PRER_RESET = 0x007f00ff
const PRER_FOR_1_KHZ = 0x001f03e7

describe("backup domain software reset", () => {
  for (const { chip, bdcr, pwrClock, backupRegulator, source } of CHIPS) {
    it(`${chip.name}: BDRST clears the RTC, its backup registers and BDCR once DBP is set (${source})`, () => {
      const { bus } = new Stm32(chip)
      const read = (addr: number) => bus.read(addr, 4) >>> 0
      const write = (addr: number, value: number) => bus.write(addr, value >>> 0, 4)
      const inInitMode = (configure: () => void) => {
        write(RTC_WPR, 0xca)
        write(RTC_WPR, 0x53)
        write(0x4000280c, 1 << 7)
        configure()
        write(0x4000280c, 0)
      }
      write(pwrClock.at, pwrClock.bit)
      write(PWR_CR, DBP)
      if (backupRegulator) write(PWR_CSR, BRE)
      write(bdcr, RTC_ON_LSI)
      write(RTC_BKP0R, 0x12345678)
      inInitMode(() => write(RTC_PRER, PRER_FOR_1_KHZ))
      expect.soft(read(RTC_PRER), "guard: PRER written").toBe(PRER_FOR_1_KHZ)

      write(PWR_CR, 0)
      write(bdcr, RTC_ON_LSI | BDRST)
      expect.soft(read(RTC_BKP0R), "BDRST with DBP = 0 does nothing").toBe(0x12345678)

      write(PWR_CR, DBP)
      write(bdcr, RTC_ON_LSI | BDRST)
      write(bdcr, 0)
      expect.soft(read(RTC_BKP0R), "backup register 0").toBe(0)
      expect.soft(read(RTC_PRER), "RTC_PRER").toBe(PRER_RESET)
      expect.soft(read(bdcr), "RCC_BDCR").toBe(0)
      if (backupRegulator) expect.soft(read(PWR_CSR) & BRE, "PWR_CSR.BRE").toBe(0)
    })
  }
})
