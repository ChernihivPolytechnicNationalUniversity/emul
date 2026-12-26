import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F746IG, STM32L476RG } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"

const CHIPS = [
  { chip: STM32L476RG, bdcr: 0x40021090, csr: 0x40021094, pwrClock: { at: 0x40021058, bit: 1 << 28 }, backupRegulator: false, source: "RM0351 Rev 11 pp. 206, 274, 1220", protection: "RM0351 Rev 11 pp. 273-274" },
  { chip: STM32F429ZI, bdcr: 0x40023870, csr: 0x40023874, pwrClock: { at: 0x40023840, bit: 1 << 28 }, backupRegulator: true, source: "RM0090 Rev 22 pp. 152, 200, 813, 819", protection: "RM0090 Rev 22 pp. 200-201" },
  { chip: STM32F746IG, bdcr: 0x40023870, csr: 0x40023874, pwrClock: { at: 0x40023840, bit: 1 << 28 }, backupRegulator: true, source: "RM0385 Rev 9 pp. 134, 185, 922, 929", protection: "RM0385 Rev 9 pp. 185-186" },
]
const PWR_CR = 0x40007000
const PWR_CSR = 0x40007004
const DBP = 1 << 8
const BRE = 1 << 9
const BDRST = 1 << 16
const LSION = 1 << 0
const RTC_ON_LSI = (1 << 15) | (2 << 8)
const RTC_ON_LSE = (1 << 15) | (1 << 8)
const RTC_PRER = 0x40002810
const RTC_WPR = 0x40002824
const RTC_BKP0R = 0x40002850
const PRER_RESET = 0x007f00ff
const PRER_FOR_1_KHZ = 0x001f03e7

describe("backup domain", () => {
  for (const { chip, bdcr, csr, pwrClock, backupRegulator, source, protection } of CHIPS) {
    it(`${chip.name}: BDRST clears the RTC, its backup registers and BDCR once DBP is set (${source})`, () => {
      const { read, write, set, run } = bareStm32(chip)
      const inInitMode = (configure: () => void) => {
        write(RTC_WPR, 0xca)
        write(RTC_WPR, 0x53)
        write(0x4000280c, 1 << 7)
        run(1e-3)
        configure()
        write(0x4000280c, 0)
      }
      write(pwrClock.at, pwrClock.bit)
      write(PWR_CR, DBP)
      if (backupRegulator) write(PWR_CSR, BRE)
      set(csr, LSION)
      write(bdcr, RTC_ON_LSI)
      run(1e-3)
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

    it(`${chip.name}: BDCR takes no write while DBP = 0, and RTCSEL only the first selection (${protection})`, () => {
      const { read, write } = bareStm32(chip)
      write(pwrClock.at, pwrClock.bit)
      write(bdcr, RTC_ON_LSI)
      expect.soft(read(bdcr), "DBP = 0").toBe(0)
      write(PWR_CR, DBP)
      write(bdcr, RTC_ON_LSI)
      write(bdcr, RTC_ON_LSE)
      expect.soft(read(bdcr), "a second selection").toBe(RTC_ON_LSI)
      write(bdcr, BDRST)
      write(bdcr, RTC_ON_LSE)
      expect.soft(read(bdcr), "after a backup domain reset").toBe(RTC_ON_LSE)
    })
  }
})
