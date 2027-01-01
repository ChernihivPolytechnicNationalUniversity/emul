import { describe, expect, it } from "vitest"
import type { ClockSource } from "@/mcu/periph/rcc"
import { l476, type L476 } from "../lib/l476"

const RCC = 0x40021000
const CR = RCC
const CFGR = RCC + 0x08
const PLLCFGR = RCC + 0x0c
const PLLSAI1CFGR = RCC + 0x10
const PLLSAI2CFGR = RCC + 0x14
const CIER = RCC + 0x18
const CIFR = RCC + 0x1c
const CICR = RCC + 0x20
const APB1RSTR1 = RCC + 0x38
const APB1ENR1 = RCC + 0x58
const APB2ENR = RCC + 0x60
const BDCR = RCC + 0x90
const CSR = RCC + 0x94
const PWR_CR1 = 0x40007000
const IWDG_KR = 0x40003000
const RCC_IRQ = 5

const MSION = 1 << 0
const MSIRDY = 1 << 1
const MSIPLLEN = 1 << 2
const MSIRGSEL = 1 << 3
const MSIRANGE = 0xf << 4
const HSION = 1 << 8
const HSIRDY = 1 << 10
const HSIASFS = 1 << 11
const HSEON = 1 << 16
const HSERDY = 1 << 17
const HSEBYP = 1 << 18
const CSSON = 1 << 19
const PLLON = 1 << 24
const PLLRDY = 1 << 25
const PLLSAI1ON = 1 << 26
const PLLSAI1RDY = 1 << 27
const PLLSAI2ON = 1 << 28
const PLLSAI2RDY = 1 << 29
const LSEON = 1 << 0
const LSERDY = 1 << 1
const LSECSSON = 1 << 5
const RTCEN = 1 << 15
const BDRST = 1 << 16
const LSCOEN = 1 << 24
const LSCOSEL = 1 << 25
const LSION = 1 << 0
const LSIRDY = 1 << 1
const RMVF = 1 << 23
const MSI = 0
const HSI = 1
const HSE = 2
const PLL = 3

const hex = (v: number) => `0x${(v >>> 0).toString(16).padStart(8, "0")}`
const crystal = (hz: number, startup: number): ClockSource => ({ hz, kind: "crystal", startup })

const sysclk = (chip: L476) => chip.mcu.clockStatus().sysclk
const systemClock = (chip: L476) => (chip.read(CFGR) >>> 2) & 3
const select = (chip: L476, source: number) => chip.write(CFGR, (chip.read(CFGR) & ~3) | source)
const field = (chip: L476, at: number, mask: number) => (chip.read(at) & mask) >>> 0

function openBackupDomain(chip: L476) {
  chip.set(APB1ENR1, 1 << 28)
  chip.set(PWR_CR1, 1 << 8)
}

function setMsiRange(chip: L476, range: number) {
  chip.write(CR, (chip.read(CR) & ~MSIRANGE) | (range << 4) | MSIRGSEL)
}

type PllSetup = { source: 1 | 2 | 3; m: number; n: number; r: 2 | 4 | 6 | 8 }
const pllConfig = ({ source, m, n, r }: PllSetup) => source | ((m - 1) << 4) | (n << 8) | (1 << 24) | ((r / 2 - 1) << 25)

function runFromPll(chip: L476, setup: PllSetup) {
  chip.write(PLLCFGR, pllConfig(setup))
  chip.set(CR, PLLON)
  select(chip, PLL)
}

describe("STM32L476RG oscillators and system clock, RM0351 Rev 11 section 6", () => {
  it("starts from every reset on the 4 MHz MSI (pp. 206, 214, 224)", () => {
    const chip = l476()
    for (const after of ["power-on", "system reset"]) {
      expect.soft(hex(chip.read(CR)), `CR after ${after}`).toBe("0x00000063")
      expect.soft(systemClock(chip), `SWS after ${after}`).toBe(MSI)
      expect.soft(sysclk(chip), `SYSCLK after ${after}`).toBe(4e6)
      runFromPll(chip, { source: 1, m: 1, n: 40, r: 2 })
      chip.reset("system")
    }
  })

  it("runs the MSI on each of its twelve ranges, free or locked to the LSE (DS10198 Rev 11 Table 60)", () => {
    const TABLE_60: [free: number, lockedToLse: number, lastDigit: number][] = [
      [100e3, 98.304e3, 1], [200e3, 196.608e3, 1], [400e3, 393.216e3, 1], [800e3, 786.432e3, 1],
      [1e6, 1.016e6, 1e3], [2e6, 1.999e6, 1e3], [4e6, 3.998e6, 1e3], [8e6, 7.995e6, 1e3],
      [16e6, 15.991e6, 1e3], [24e6, 23.986e6, 1e3], [32e6, 32.014e6, 1e3], [48e6, 48.005e6, 1e3],
    ]
    const chip = l476()
    openBackupDomain(chip)
    chip.set(BDCR, LSEON)
    for (const [range, [free, locked, lastDigit]] of TABLE_60.entries()) {
      chip.clear(CR, MSIPLLEN)
      setMsiRange(chip, range)
      expect.soft(sysclk(chip), `range ${range}`).toBe(free)
      chip.set(CR, MSIPLLEN)
      expect.soft(sysclk(chip), `range ${range} in PLL mode`).toBeNear(locked, lastDigit / 2)
    }
    setMsiRange(chip, 6)
    setMsiRange(chip, 12)
    expect.soft(field(chip, CR, MSIRANGE) >>> 4, "range 12: not allowed, write-protected").toBe(6)
  })

  it("guards MSIRGSEL, CSSON, HSEBYP and MSIPLLEN as RCC_CR says (pp. 225-226)", () => {
    const chip = l476()
    chip.set(CR, MSIRGSEL | CSSON)
    chip.clear(CR, MSIRGSEL | CSSON)
    expect.soft(field(chip, CR, MSIRGSEL | CSSON), "MSIRGSEL and CSSON after writing 0").toBe(MSIRGSEL | CSSON)

    chip.set(CR, HSEON)
    chip.set(CR, HSEBYP)
    expect.soft(field(chip, CR, HSEBYP), "HSEBYP written while the HSE is on").toBe(0)
    chip.clear(CR, HSEON)
    chip.set(CR, HSEBYP)
    chip.set(CR, HSEON)
    chip.clear(CR, HSEBYP)
    expect.soft(field(chip, CR, HSEBYP), "HSEBYP cleared while the HSE is on").toBe(HSEBYP)

    openBackupDomain(chip)
    chip.set(CR, MSIPLLEN)
    expect.soft(field(chip, CR, MSIPLLEN), "MSIPLLEN without the LSE").toBe(0)
    chip.set(BDCR, LSEON)
    chip.set(CR, MSIPLLEN)
    expect.soft(field(chip, CR, MSIPLLEN), "MSIPLLEN with a ready LSE").toBe(MSIPLLEN)
    chip.clear(BDCR, LSEON)
    expect.soft(field(chip, CR, MSIPLLEN), "MSIPLLEN after the LSE is switched off").toBe(0)
  })

  it("cannot stop a clock that drives SYSCLK, directly or through the PLL (pp. 217, 224-227)", () => {
    const chip = l476()
    chip.clear(CR, MSION)
    expect.soft(field(chip, CR, MSION | MSIRDY), "MSI as SYSCLK").toBe(MSION | MSIRDY)
    chip.set(CR, HSION)
    select(chip, HSI)
    chip.clear(CR, MSION | HSION)
    expect.soft(field(chip, CR, MSION | MSIRDY | HSION | HSIRDY), "HSI16 as SYSCLK, MSI free to stop").toBe(HSION | HSIRDY)

    const throughPll = l476()
    throughPll.set(CR, HSION)
    runFromPll(throughPll, { source: 2, m: 2, n: 20, r: 2 })
    throughPll.clear(CR, MSION | HSION | PLLON)
    expect.soft(field(throughPll, CR, MSION | HSION | PLLON | PLLRDY), "PLL on HSI16 as SYSCLK").toBe(HSION | PLLON | PLLRDY)
    throughPll.clear(PLLCFGR, 1 << 24)
    expect.soft(field(throughPll, PLLCFGR, 1 << 24), "PLLREN while PLLCLK is SYSCLK, p. 216").toBe(1 << 24)
    expect.soft(sysclk(throughPll), "16 MHz / 2 x 20 / 2").toBe(80e6)
  })

  it("switches SYSCLK when the chosen source becomes ready, without another write (p. 217)", () => {
    const START_UP = 2e-3
    const chip = l476()
    chip.mcu.setClockSources(crystal(8e6, START_UP), null)
    chip.set(CR, HSEON)
    select(chip, HSE)
    chip.run(START_UP * 0.9)
    expect.soft(field(chip, CR, HSERDY), "HSERDY before the start-up time").toBe(0)
    expect.soft(systemClock(chip), "SWS before the start-up time").toBe(MSI)
    chip.run(START_UP * 0.2)
    expect.soft(sysclk(chip), "SYSCLK after the start-up time, no register touched").toBe(8e6)
    expect.soft(systemClock(chip), "SWS after the start-up time").toBe(HSE)

    const stopped = l476()
    select(stopped, HSI)
    expect.soft(systemClock(stopped), "SW = HSI16 while HSION = 0").toBe(MSI)
    stopped.set(CR, HSION)
    expect.soft(systemClock(stopped), "SWS once HSION is set").toBe(HSI)
  })

  it("never reports the HSE ready on a board without a crystal, and names the reason", () => {
    const chip = l476()
    chip.mcu.setClockSources(null, crystal(32768, 2))
    chip.set(CR, HSEON)
    chip.run(0.1)
    expect.soft(field(chip, CR, HSERDY)).toBe(0)
    expect.soft(chip.mcu.clockStatus().problems).toEqual(["HSE on: no crystal on OSC_IN/OSC_OUT"])
    chip.clear(CR, HSEON)
    expect.soft(chip.mcu.clockStatus().problems, "after HSEON is cleared").toEqual([])
    chip.mcu.setClockSources({ hz: 8e6, kind: "clock", startup: 0 }, null)
    chip.set(CR, HSEON)
    chip.run(0.01)
    select(chip, HSE)
    expect.soft(sysclk(chip), "an external clock without HSEBYP").toBe(8e6)
    expect.soft(chip.mcu.clockStatus().problems.join(), "and a warning").toContain("HSEBYP is not set")
  })
})

describe("STM32L476RG PLLs, RM0351 Rev 11 pp. 215-216, 230-237", () => {
  it("makes PLLCLK = input / M x N / R from each source (pp. 230-233)", () => {
    const CASES: [setup: PllSetup, hz: number][] = [
      [{ source: 1, m: 1, n: 40, r: 2 }, 80e6],
      [{ source: 1, m: 1, n: 16, r: 8 }, 8e6],
      [{ source: 2, m: 2, n: 10, r: 2 }, 40e6],
      [{ source: 2, m: 4, n: 86, r: 6 }, (16e6 / 4) * 86 / 6],
      [{ source: 3, m: 2, n: 20, r: 4 }, 20e6],
    ]
    for (const [setup, hz] of CASES) {
      const chip = l476()
      chip.set(CR, HSION | HSEON)
      runFromPll(chip, setup)
      expect.soft(systemClock(chip), JSON.stringify(setup)).toBe(PLL)
      expect.soft(sysclk(chip), JSON.stringify(setup)).toBeNearRel(hz, 1e-9)
    }
  })

  it("locks only with a ready source and PLLN from 8 to 86 (pp. 232-233, 235, 237)", () => {
    const CASES: [n: number, source: number, locks: boolean][] = [
      [7, 1, false], [8, 1, true], [86, 1, true], [87, 1, false], [40, 0, false], [40, 2, false],
    ]
    for (const [n, source, locks] of CASES) {
      const chip = l476()
      chip.write(PLLCFGR, source | (n << 8) | (1 << 24))
      chip.write(PLLSAI1CFGR, n << 8)
      chip.write(PLLSAI2CFGR, n << 8)
      chip.set(CR, PLLON | PLLSAI1ON | PLLSAI2ON)
      const what = `N = ${n}, PLLSRC = ${source}`
      expect.soft(field(chip, CR, PLLRDY | PLLSAI1RDY | PLLSAI2RDY), what).toBe(locks ? PLLRDY | PLLSAI1RDY | PLLSAI2RDY : 0)
      expect.soft(chip.mcu.clockStatus().problems.length, `${what}: the inspector says why`).toBe(locks ? 0 : 3)
      expect.soft(chip.mcu.clockStatus().waiting, `${what}: waits for a PLL`).toBe(!locks)
    }
    const late = l476()
    late.write(PLLCFGR, 2 | (10 << 8))
    late.set(CR, PLLON)
    expect.soft(field(late, CR, PLLRDY), "HSI16 not running yet").toBe(0)
    late.set(CR, HSION)
    expect.soft(field(late, CR, PLLRDY), "HSI16 started after the PLL").toBe(PLLRDY)
  })

  it("write-protects the dividers of a running PLL but not its output enables (pp. 215-216, 231-237)", () => {
    const MAIN_ENABLES = 0x01110000
    const configs: [name: string, at: number, on: number, config: number, enables: number][] = [
      ["PLL", PLLCFGR, PLLON, 0x00000a01, MAIN_ENABLES],
      ["PLLSAI1", PLLSAI1CFGR, PLLSAI1ON, 0x00000a00, MAIN_ENABLES],
      ["PLLSAI2", PLLSAI2CFGR, PLLSAI2ON, 0x00000a00, 0x01010000],
    ]
    for (const [name, at, on, config, enables] of configs) {
      const chip = l476()
      chip.write(PLLCFGR, 0x00000a01)
      chip.write(at, config)
      chip.set(CR, on)
      chip.write(at, 0xffffffff)
      expect.soft(hex(chip.read(at)), `${name} on: only the enables change`).toBe(hex(config | enables))
      chip.clear(CR, on)
      chip.write(at, 0xffffffff)
      expect.soft(hex(chip.read(at)), `${name} off: every implemented bit`).toBe(hex({ [PLLCFGR]: 0x07737f73, [PLLSAI1CFGR]: 0x07737f00, [PLLSAI2CFGR]: 0x07037f00 }[at]!))
    }
    const shared = l476()
    shared.write(PLLCFGR, 0x00000a01)
    shared.set(CR, PLLSAI1ON)
    shared.write(PLLCFGR, 0x00000b12)
    expect.soft(hex(shared.read(PLLCFGR)), "PLLM and PLLSRC wait for all three PLLs to be off, PLLN only for its own").toBe("0x00000b01")
  })
})

describe("STM32L476RG ready interrupts, RM0351 Rev 11 pp. 237-242", () => {
  it("flags each clock as it becomes ready, raises IRQ 5 and clears through CICR", () => {
    const SOURCES: [name: string, bit: number, start: (chip: L476) => void][] = [
      ["LSI", 0, (c) => c.set(CSR, LSION)],
      ["LSE", 1, (c) => c.set(BDCR, LSEON)],
      ["HSI16", 3, (c) => c.set(CR, HSION)],
      ["HSE", 4, (c) => c.set(CR, HSEON)],
      ["PLL", 5, (c) => c.set(CR, PLLON)],
      ["PLLSAI1", 6, (c) => c.set(CR, PLLSAI1ON)],
      ["PLLSAI2", 7, (c) => c.set(CR, PLLSAI2ON)],
    ]
    for (const [name, bit, start] of SOURCES) {
      const silent = l476()
      openBackupDomain(silent)
      silent.write(PLLCFGR, 0x00002801)
      start(silent)
      expect.soft(silent.read(CIFR), `${name} with the interrupt off`).toBe(0)
      const chip = l476()
      openBackupDomain(chip)
      chip.write(PLLCFGR, 0x00002801)
      chip.write(CIER, 1 << bit)
      start(chip)
      expect.soft(chip.read(CIFR), `${name}: flag`).toBe(1 << bit)
      expect.soft(chip.pending(RCC_IRQ), `${name}: IRQ 5`).toBe(true)
      chip.write(CICR, 1 << bit)
      expect.soft(chip.read(CIFR), `${name}: cleared by CICR`).toBe(0)
    }
    const msi = l476()
    msi.set(CR, HSION)
    select(msi, HSI)
    msi.clear(CR, MSION)
    msi.write(CIER, 1 << 2)
    msi.set(CR, MSION)
    expect.soft(msi.read(CIFR), "MSI restarted").toBe(1 << 2)
  })

  it("raises the LSE interrupt at the end of the crystal's start-up, with nobody polling", () => {
    const chip = l476()
    chip.mcu.setClockSources(null, crystal(32768, 0.01))
    openBackupDomain(chip)
    chip.write(CIER, 1 << 1)
    chip.set(BDCR, LSEON)
    chip.run(9e-3)
    expect.soft(chip.pending(RCC_IRQ), "before the start-up time").toBe(false)
    chip.run(2e-3)
    expect.soft(chip.pending(RCC_IRQ), "after the start-up time").toBe(true)
  })
})

describe("STM32L476RG backup domain control, RM0351 Rev 11 pp. 205-206, 273-275", () => {
  it("ignores RCC_BDCR writes until DBP is set in PWR_CR1 (p. 273)", () => {
    const chip = l476()
    chip.set(APB1ENR1, 1 << 28)
    chip.write(BDCR, LSEON)
    expect.soft(chip.read(BDCR), "DBP = 0").toBe(0)
    chip.set(PWR_CR1, 1 << 8)
    chip.write(BDCR, LSEON)
    expect.soft(chip.read(BDCR), "DBP = 1").toBe(LSEON | LSERDY)
  })

  it("locks RTCSEL and LSECSSON until a backup domain reset, which spares the LSCO bits (pp. 273-274)", () => {
    const chip = l476()
    openBackupDomain(chip)
    chip.write(BDCR, LSCOSEL | LSCOEN | RTCEN | (1 << 8) | LSEON)
    chip.set(BDCR, LSECSSON)
    chip.write(BDCR, LSCOSEL | LSCOEN | RTCEN | (2 << 8) | LSEON)
    expect.soft(field(chip, BDCR, 3 << 8) >>> 8, "RTCSEL").toBe(1)
    expect.soft(field(chip, BDCR, LSECSSON), "LSECSSON").toBe(LSECSSON)
    chip.set(BDCR, BDRST)
    expect.soft(hex(chip.read(BDCR)), "in backup domain reset").toBe(hex(LSCOSEL | LSCOEN | BDRST))
    chip.clear(BDCR, BDRST)
    chip.write(BDCR, 2 << 8)
    expect.soft(field(chip, BDCR, 3 << 8) >>> 8, "RTCSEL after the reset").toBe(2)
  })

  it("raises the LSE drive only while the LSE is off (p. 216)", () => {
    const chip = l476()
    openBackupDomain(chip)
    chip.write(BDCR, LSEON | (1 << 3))
    chip.write(BDCR, LSEON | (3 << 3))
    expect.soft(field(chip, BDCR, 3 << 3) >>> 3, "increase while on").toBe(1)
    chip.write(BDCR, LSEON)
    expect.soft(field(chip, BDCR, 3 << 3) >>> 3, "decrease while on").toBe(0)
  })
})

describe("STM32L476RG control and status register, RM0351 Rev 11 pp. 275-277", () => {
  const FLAGS = 0xff000000
  const BOR_AND_PIN = 0x0c000000
  const PINRSTF = 1 << 26
  const SFTRSTF = 1 << 28
  const IWDGRSTF = 1 << 29
  const WWDGRSTF = 1 << 30

  it("collects the reset flags until RMVF or a power reset (pp. 275-276)", () => {
    const chip = l476()
    expect.soft(hex(chip.read(CSR)), "power-on").toBe("0x0c000600")
    chip.set(CSR, RMVF)
    expect.soft(hex(field(chip, CSR, FLAGS)), "after RMVF").toBe(hex(0))
    chip.reset("system")
    expect.soft(hex(field(chip, CSR, FLAGS)), "software reset").toBe(hex(SFTRSTF | PINRSTF))
    chip.reset("iwdg")
    expect.soft(hex(field(chip, CSR, FLAGS)), "then an IWDG reset").toBe(hex(IWDGRSTF | SFTRSTF | PINRSTF))
    chip.reset("wwdg")
    expect.soft(hex(field(chip, CSR, FLAGS)), "then a WWDG reset").toBe(hex(WWDGRSTF | IWDGRSTF | SFTRSTF | PINRSTF))
    chip.reset("por")
    expect.soft(hex(field(chip, CSR, FLAGS)), "power reset").toBe(hex(BOR_AND_PIN))
    chip.set(CSR, RMVF)
    chip.mcu.reset("por", { supplyKept: true })
    expect.soft(hex(field(chip, CSR, FLAGS)), "NRST pin").toBe(hex(PINRSTF))
  })

  it("takes MSISRANGE 4 to 7 only while MSIRGSEL is set, and uses it after Standby alone (p. 277)", () => {
    const setStandbyRange = (chip: L476, range: number) => chip.write(CSR, (chip.read(CSR) & ~0xf00) | (range << 8))
    const chip = l476()
    setStandbyRange(chip, 7)
    expect.soft(field(chip, CSR, 0xf00) >>> 8, "MSIRGSEL = 0").toBe(6)
    setMsiRange(chip, 6)
    setStandbyRange(chip, 8)
    expect.soft(field(chip, CSR, 0xf00) >>> 8, "range 8 is reserved here").toBe(6)
    setStandbyRange(chip, 7)
    expect.soft(field(chip, CSR, 0xf00) >>> 8, "MSIRGSEL = 1").toBe(7)
    expect.soft(sysclk(chip), "the running MSI does not change").toBe(4e6)
    chip.reset("standby")
    expect.soft(sysclk(chip), "after Standby").toBe(8e6)
    chip.reset("system")
    expect.soft(sysclk(chip), "after a system reset").toBe(4e6)
  })

  it("shows LSIRDY when the IWDG or the RTC asks for the LSI, even with LSION = 0 (p. 277)", () => {
    const chip = l476()
    expect.soft(field(chip, CSR, LSIRDY), "nothing asks").toBe(0)
    chip.write(IWDG_KR, 0xcccc)
    expect.soft(field(chip, CSR, LSION | LSIRDY), "IWDG started").toBe(LSIRDY)
    const rtc = l476()
    openBackupDomain(rtc)
    rtc.write(BDCR, RTCEN | (2 << 8))
    expect.soft(field(rtc, CSR, LSION | LSIRDY), "RTC on the LSI").toBe(LSIRDY)
  })
})

describe("STM32L476RG bus clocks and resets, RM0351 Rev 11 pp. 222, 242-262", () => {
  it("keeps WWDGEN and FWEN set until a reset (pp. 256, 260)", () => {
    const chip = l476()
    chip.write(APB1ENR1, 1 << 11)
    chip.write(APB1ENR1, 0)
    expect.soft(chip.read(APB1ENR1), "WWDGEN").toBe(1 << 11)
    chip.write(APB2ENR, 1 << 7)
    chip.write(APB2ENR, 0)
    expect.soft(chip.read(APB2ENR), "FWEN").toBe(1 << 7)
    chip.reset("system")
    expect.soft(chip.read(APB1ENR1) | chip.read(APB2ENR), "after a system reset").toBe(0)
  })

  it("gives no access to PWR without PWREN and resets it with PWRRST (pp. 222, 246)", () => {
    const chip = l476()
    expect.soft(chip.read(PWR_CR1), "PWREN = 0").toBe(0)
    chip.set(APB1ENR1, 1 << 28)
    expect.soft(hex(chip.read(PWR_CR1)), "PWREN = 1").toBe("0x00000200")
    chip.set(PWR_CR1, 1 << 8)
    chip.set(APB1RSTR1, 1 << 28)
    chip.clear(APB1RSTR1, 1 << 28)
    expect.soft(hex(chip.read(PWR_CR1)), "after PWRRST").toBe("0x00000200")
  })
})

describe("STM32L476RG clocks around Stop, RM0351 Rev 11 pp. 223-230", () => {
  it("wakes on the MSI at its old range, or on HSI16 with STOPWUCK or beside it with HSIASFS", () => {
    const CASES: { name: string; stopwuck: boolean; hsiasfs: boolean; hz: number; on: number }[] = [
      { name: "STOPWUCK = 0", stopwuck: false, hsiasfs: false, hz: 24e6, on: MSION | MSIRDY },
      { name: "STOPWUCK = 0, HSIASFS = 1", stopwuck: false, hsiasfs: true, hz: 24e6, on: MSION | MSIRDY | HSION | HSIRDY },
      { name: "STOPWUCK = 1", stopwuck: true, hsiasfs: false, hz: 16e6, on: HSION | HSIRDY },
    ]
    for (const { name, stopwuck, hsiasfs, hz, on } of CASES) {
      const chip = l476()
      setMsiRange(chip, 9)
      chip.write(CFGR, stopwuck ? 1 << 15 : 0)
      if (hsiasfs) chip.set(CR, HSIASFS)
      chip.enterDeepSleep()
      expect.soft(chip.mcu.powerMode, `${name}: asleep`).toBe("stop")
      chip.wakeByButton()
      expect.soft(chip.mcu.powerMode, `${name}: awake`).toBe("sleep")
      expect.soft(sysclk(chip), `${name}: SYSCLK after the wake-up`).toBe(hz)
      expect.soft(field(chip, CR, MSION | MSIRDY | HSION | HSIRDY), `${name}: oscillators`).toBe(on)
    }
  })
})

describe("STM32L476RG clock features the emulator lacks", () => {
  it("names them when firmware turns them on", () => {
    const CASES: [what: string, turnOn: (chip: L476) => void][] = [
      ["MCO output (RCC_CFGR.MCOSEL)", (c) => c.set(CFGR, 1 << 24)],
      ["LSCO output (RCC_BDCR.LSCOEN)", (c) => c.set(BDCR, LSCOEN)],
      ["clock security system on the HSE (RCC_CR.CSSON)", (c) => c.set(CR, CSSON)],
      ["clock security system on the LSE (RCC_BDCR.LSECSSON)", (c) => { c.set(BDCR, LSEON); c.set(BDCR, LSECSSON) }],
      ["HSI16 kept on in Stop (RCC_CR.HSIKERON)", (c) => c.set(CR, 1 << 9)],
      ["HSI16 trimming (RCC_ICSCR.HSITRIM)", (c) => c.write(RCC + 0x04, 0x11000000)],
      ["MSI trimming (RCC_ICSCR.MSITRIM)", (c) => c.write(RCC + 0x04, 0x10000100)],
      ["peripheral clocks stopped in Sleep (RCC_APB1SMENR1)", (c) => c.clear(RCC + 0x78, 1)],
      ["firewall (RCC_APB2ENR.FWEN)", (c) => c.set(APB2ENR, 1 << 7)],
    ]
    for (const [what, turnOn] of CASES) {
      const chip = l476()
      openBackupDomain(chip)
      expect.soft(chip.reported(), `${what}: before`).toEqual([])
      turnOn(chip)
      expect.soft(chip.reported(), what).toEqual([what])
    }
  })
})
