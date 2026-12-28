import { describe, expect, it } from "vitest"
import { STM32F405RG, STM32F429ZI, STM32F746IG, STM32L476RG } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"
import { exampleOnChip } from "../lib/example-on-chip"

// BDRST: RM0351 Rev 11 pp. 206, 273-274, RM0090 Rev 22 pp. 152, 200-201, RM0385 Rev 9 pp. 134, 185-186.
const CHIPS = [
  { chip: STM32L476RG, bdcr: 0x40021090, csr: 0x40021094, pwrClock: 0x40021058, backupRegulator: 0, registers: 32 },
  { chip: STM32F429ZI, bdcr: 0x40023870, csr: 0x40023874, pwrClock: 0x40023840, backupRegulator: 1 << 9, registers: 20 },
  { chip: STM32F746IG, bdcr: 0x40023870, csr: 0x40023874, pwrClock: 0x40023840, backupRegulator: 1 << 9, registers: 32 },
]
const PWREN = 1 << 28
const PWR_CR = 0x40007000
const PWR_CSR = 0x40007004
const DBP = 1 << 8
const BDRST = 1 << 16
const LSION = 1 << 0
const RTC_ON_LSI = (1 << 15) | (2 << 8)
const RTC_ON_LSE = (1 << 15) | (1 << 8)
const RTC_ISR = 0x4000280c
const RTC_PRER = 0x40002810
const RTC_WPR = 0x40002824
const RTC_BKP0R = 0x40002850
const PRER_RESET = 0x007f00ff
const PRER_FOR_1_KHZ = 0x001f03e7
/** What firmware/examples open746-backup.elf writes into BKPnR. */
const pattern = (index: number) => (0xa5c30000 | (index << 8) | (31 - index)) >>> 0

describe("STM32 backup domain", () => {
  it("loses the RTC, its backup registers and BDCR to BDRST once DBP is set", () => {
    for (const { chip, bdcr, csr, pwrClock, backupRegulator } of CHIPS) {
      const { read, write, set, run } = bareStm32(chip)
      write(pwrClock, PWREN)
      write(PWR_CR, DBP)
      set(PWR_CSR, backupRegulator)
      set(csr, LSION)
      write(bdcr, RTC_ON_LSI)
      run(1e-3)
      write(RTC_BKP0R, 0x12345678)
      write(RTC_WPR, 0xca)
      write(RTC_WPR, 0x53)
      write(RTC_ISR, 1 << 7)
      run(1e-3)
      write(RTC_PRER, PRER_FOR_1_KHZ)
      write(RTC_ISR, 0)
      expect.soft(read(RTC_PRER), `${chip.name}, guard: PRER written`).toBe(PRER_FOR_1_KHZ)
      expect.soft(read(PWR_CSR) & backupRegulator, `${chip.name}, guard: BRE set`).toBe(backupRegulator)

      write(PWR_CR, 0)
      write(bdcr, RTC_ON_LSI | BDRST)
      expect.soft(read(RTC_BKP0R), `${chip.name}: BDRST with DBP = 0 does nothing`).toBe(0x12345678)

      write(PWR_CR, DBP)
      write(bdcr, RTC_ON_LSI | BDRST)
      write(bdcr, 0)
      expect.soft([read(RTC_BKP0R), read(RTC_PRER), read(bdcr)], `${chip.name}: BKP0R, PRER, BDCR`).toEqual([0, PRER_RESET, 0])
      expect.soft(read(PWR_CSR) & backupRegulator, `${chip.name}: PWR_CSR.BRE`).toBe(0)
    }
  })

  it("takes no BDCR write while DBP = 0, and RTCSEL only once until a backup domain reset", () => {
    for (const { chip, bdcr, pwrClock } of CHIPS) {
      const { read, write } = bareStm32(chip)
      write(pwrClock, PWREN)
      write(bdcr, RTC_ON_LSI)
      expect.soft(read(bdcr), `${chip.name}: DBP = 0`).toBe(0)
      write(PWR_CR, DBP)
      write(bdcr, RTC_ON_LSI)
      write(bdcr, RTC_ON_LSE)
      expect.soft(read(bdcr), `${chip.name}: a second selection`).toBe(RTC_ON_LSI)
      write(bdcr, BDRST)
      write(bdcr, RTC_ON_LSE)
      expect.soft(read(bdcr), `${chip.name}: after a backup domain reset`).toBe(RTC_ON_LSE)
    }
  })

  it("keeps the backup registers through a system reset and a power cut on VBAT, and no longer", () => {
    for (const { chip, pwrClock, registers } of CHIPS) {
      const { mcu, read, write } = bareStm32(chip)
      const bank = Array.from({ length: registers }, (_, i) => i)
      const kept = () => bank.map((i) => read(RTC_BKP0R + 4 * i))
      write(pwrClock, PWREN)
      write(PWR_CR, DBP)
      for (let i = 0; i < 34; i++) write(RTC_BKP0R + 4 * i, pattern(i))
      expect.soft([registers, registers + 1].map((i) => read(RTC_BKP0R + 4 * i)), `${chip.name}: nothing past BKP${registers - 1}R`).toEqual([0, 0])
      mcu.reset("system")
      expect.soft(kept(), `${chip.name}: system reset`).toEqual(bank.map(pattern))
      mcu.reset("por", { backup: true })
      expect.soft(kept(), `${chip.name}: a power cut with VBAT kept`).toEqual(bank.map(pattern))
      mcu.reset("por")
      expect.soft(kept(), `${chip.name}: a power cut without VBAT`).toEqual(bank.map(() => 0))
    }
  })

  it("lets firmware fill and read back 20 backup registers on the F429 and 32 on the F746", () => {
    for (const [chip, idcode, registers] of [[STM32F429ZI, 0x20016419, 20], [STM32F746IG, 0x10016449, 32]] as const) {
      const { mcu, word } = exampleOnChip(chip, "open746-backup.elf", { seconds: 0.002 })
      const [done, id, ...bank] = Array.from({ length: 34 }, (_, i) => word("bench", i))
      expect.soft([done, id], `${chip.name}: finished, DBGMCU_IDCODE`).toEqual([1, idcode])
      expect.soft(bank, chip.name).toEqual(bank.map((_, i) => (i < registers ? pattern(i) : 0)))
      expect.soft(mcu.rtc.registerList().filter((d) => d.name.startsWith("BKP")), chip.name).toHaveLength(registers)
    }
  })

  it("keeps the F405's 4 KB backup SRAM behind BKPSRAMEN and DBP (RM0090 §5.1.2)", () => {
    const BKPSRAM = 0x40024000
    const WORD = 0x5a17c0de
    const { read, write } = bareStm32(STM32F405RG)
    expect.soft(read(BKPSRAM), "interface clock off").toBe(0)
    write(0x40023830, 1 << 18)
    write(BKPSRAM, WORD)
    expect.soft(read(BKPSRAM), "written before DBP").toBe(0)
    write(0x40023840, PWREN)
    write(PWR_CR, DBP)
    write(BKPSRAM, WORD)
    write(BKPSRAM + 0xffc, ~WORD)
    expect.soft([read(BKPSRAM), read(BKPSRAM + 0xffc)], "the first word and the last, 4 KB up").toEqual([WORD, ~WORD >>> 0])
  })
})
