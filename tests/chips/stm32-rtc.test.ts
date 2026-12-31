import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F446RE, STM32F746IG, STM32L476RG } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"

const PWR_CR = 0x40007000
const DBP = 1 << 8
const LSEON = 1 << 0
const RTCSEL_LSE = 1 << 8
const RTCEN = 1 << 15
const LSE_HZ = 32768
const SCR = 0xe000ed10
const SLEEPDEEP = 1 << 2
const WWDG_IRQ = 0

const TR = 0x40002800
const DR = 0x40002804
const CR = 0x40002808
const ISR = 0x4000280c
const PRER = 0x40002810
const WUTR = 0x40002814
const ALRMAR = 0x4000281c
const WPR = 0x40002824
const SSR = 0x40002828
const TAMPER = 0x40002840
const ALRMASSR = 0x40002844
const BKP0R = 0x40002850

const INITS = 1 << 4
const RSF = 1 << 5
const INITF = 1 << 6
const INIT = 1 << 7
const ALRAF = 1 << 8
const WUTF = 1 << 10
const KEEP_FLAGS = 0xffffff7f

const REFCKON = 1 << 4
const BYPSHAD = 1 << 5
const FMT = 1 << 6
const ALRAE = 1 << 8
const WUTE = 1 << 10
const TSE = 1 << 11
const ALRAIE = 1 << 12
const WUTIE = 1 << 14
const ADD1H = 1 << 16
const SUB1H = 1 << 17
const OSEL_ALARM_A = 1 << 21
const COE = 1 << 23

const FRIDAY_25_DECEMBER_2026 = 0x26b225
const SATURDAY_26_DECEMBER_2026 = 0x26d226
const EVERY_FIELD_MASKED = 0x80808080
const CK_SPRE = 4
const CK_SPRE_PLUS_2_16 = 6

const COMMON_MASKS = { PRER: [0x10, 0x007f7fff], WUTR: [0x14, 0xffff], ALRMAR: [0x1c, 0xffffffff], ALRMBR: [0x20, 0xffffffff], ALRMASSR: [0x44, 0x0f007fff], ALRMBSSR: [0x48, 0x0f007fff], CALR: [0x3c, 0xe1ff] }

const F446 = {
  chip: STM32F446RE,
  pwrClock: 0x40023840,
  bdcr: 0x40023870,
  exti: { imr: 0x40013c00, rtsr: 0x40013c08, pr: 0x40013c14, alarm: 17, wakeup: 22 },
  masks: { ...COMMON_MASKS, CR: [0x08, 0x00fcffff], CALIBR: [0x18, 0x9f], TAFCR: [0x40, 0x0007ff9f], OR: [0x4c, 0], BKP19R: [0x9c, 0xffffffff], BKP20R: [0xa0, 0] },
  internalTimestamp: 0,
}

const CHIPS = [
  {
    chip: STM32L476RG,
    pwrClock: 0x40021058,
    bdcr: 0x40021090,
    exti: { imr: 0x40010400, rtsr: 0x40010408, pr: 0x40010414, alarm: 18, wakeup: 20 },
    masks: { ...COMMON_MASKS, CR: [0x08, 0x01fcff7f], CALIBR: [0x18, 0], TAMPCR: [0x40, 0x01ffffff], OR: [0x4c, 0x3], BKP31R: [0xcc, 0xffffffff] },
    internalTimestamp: 1 << 24,
  },
  {
    chip: STM32F429ZI,
    pwrClock: 0x40023840,
    bdcr: 0x40023870,
    exti: { imr: 0x40013c00, rtsr: 0x40013c08, pr: 0x40013c14, alarm: 17, wakeup: 22 },
    masks: { ...COMMON_MASKS, CR: [0x08, 0x00fcffff], CALIBR: [0x18, 0x9f], TAFCR: [0x40, 0x0007ff9f], OR: [0x4c, 0], BKP19R: [0x9c, 0xffffffff], BKP20R: [0xa0, 0] },
    internalTimestamp: 0,
  },
  {
    chip: STM32F746IG,
    pwrClock: 0x40023840,
    bdcr: 0x40023870,
    exti: { imr: 0x40013c00, rtsr: 0x40013c08, pr: 0x40013c14, alarm: 17, wakeup: 22 },
    masks: { ...COMMON_MASKS, CR: [0x08, 0x01fcff7f], CALIBR: [0x18, 0], TAMPCR: [0x40, 0x01ffffff], OR: [0x4c, 0xe], BKP31R: [0xcc, 0xffffffff] },
    internalTimestamp: 1 << 24,
  },
  F446,
] satisfies { masks: Record<string, number[]>; [key: string]: unknown }[]

type Target = (typeof CHIPS)[number]

function withLse(target: Target) {
  const core = bareStm32(target.chip)
  const { read, write, set, run } = core
  if (target === F446) run(2e-3)
  core.mcu.setClockSources(null, { hz: LSE_HZ, kind: "crystal", startup: 0 })
  set(target.pwrClock, 1 << 28)
  set(PWR_CR, DBP)
  set(target.bdcr, LSEON)
  run(target === F446 ? 2.001 : 1e-3)
  set(target.bdcr, RTCSEL_LSE | RTCEN)
  run(1e-3)
  const rtcClocks = (n: number) => run(n / LSE_HZ)
  const unlock = () => [0xca, 0x53].forEach((key) => write(WPR, key))
  const openBackupDomain = () => {
    set(target.pwrClock, 1 << 28)
    set(PWR_CR, DBP)
  }
  const flag = (bit: number) => (read(ISR) & bit) !== 0
  const clearFlag = (bit: number) => write(ISR, KEEP_FLAGS & ~bit)
  const initMode = (configure: () => void) => {
    write(ISR, KEEP_FLAGS | INIT)
    rtcClocks(4)
    configure()
    write(ISR, KEEP_FLAGS)
  }
  const wakeUpEvery = (reload: number, clock: number, more = 0) => {
    write(CR, clock | more)
    write(WUTR, reload)
    write(CR, clock | more | WUTE)
  }
  const alarmEverySecond = (more = 0) => {
    write(ALRMAR, EVERY_FIELD_MASKED)
    write(CR, ALRAE | more)
  }
  const listenTo = (line: number) => {
    set(target.exti.rtsr, 1 << line)
    set(target.exti.imr, 1 << line)
  }
  const linePending = (line: number) => ((read(target.exti.pr) >>> line) & 1) === 1
  unlock()
  return { ...core, rtcClocks, unlock, openBackupDomain, flag, clearFlag, initMode, wakeUpEvery, alarmEverySecond, listenTo, linePending }
}

function readyClock(target: Target, time = 0x123400, date = FRIDAY_25_DECEMBER_2026) {
  const rtc = withLse(target)
  rtc.initMode(() => {
    rtc.write(TR, time)
    rtc.write(DR, date)
  })
  rtc.rtcClocks(4)
  return rtc
}

/** One RTC block: what does not depend on a line's clock tree, wake-up lines or register list is checked on the F746 alone. */
const F746 = CHIPS[2]

describe("STM32 RTC", () => {
  // RM0351 pp. 1234–1257; RM0090 pp. 814–833; RM0385 pp. 923–946.
  it("implements each register's bits and nothing between them, CMSIS _Msk (RM0390 pp. 660–680)", () => {
    for (const target of CHIPS) {
      const rtc = withLse(target)
      for (const [name, [offset, mask]] of Object.entries(target.masks)) {
        const at = TR + offset
        rtc.initMode(() => {
          rtc.write(at, 0xffffffff)
          expect.soft(rtc.read(at), `${target.chip.name}: ${name} after writing ones`).toBe(mask >>> 0)
          rtc.write(at, 0)
          rtc.rtcClocks(3)
          rtc.write(at, 0)
          expect.soft(rtc.read(at), `${target.chip.name}: ${name} after writing zeros`).toBe(0)
        })
      }
    }
  })

  // RM0351 pp. 1213, 1223; RM0090 pp. 802; RM0385 pp. 912.
  it("counts on through a system reset and through a loss of VDD with VBAT kept", () => {
    for (const target of CHIPS) {
      const rtc = readyClock(target)
      rtc.run(1.5)
      expect.soft(rtc.read(TR), `${target.chip.name}: guard: 1.5 s after the start`).toBe(0x123401)
      rtc.read(DR)
      rtc.reset("system")
      rtc.run(3)
      expect.soft(rtc.read(TR), `${target.chip.name}: 4.5 s after the start, 3 s of them after a system reset`).toBe(0x123404)
      rtc.read(DR)
      rtc.mcu.reset("por", { backup: true })
      rtc.run(3)
      expect.soft(rtc.read(TR), `${target.chip.name}: 7.5 s after the start`).toBe(0x123407)
    }
  })

  // RM0351 pp. 1222–1223, 1237; RM0090 pp. 802, 816; RM0385 pp. 912, 926.
  it("loses INIT, INITF, RSF and the shadow registers alone to a system reset", () => {
    for (const target of CHIPS) {
      const rtc = readyClock(target)
      rtc.write(ALRMAR, 0x12345678)
      rtc.write(CR, BYPSHAD | FMT | CK_SPRE)
      rtc.write(CR, CK_SPRE)
      rtc.initMode(() => rtc.write(PRER, 0x007f00fe))
      rtc.write(ISR, KEEP_FLAGS | INIT)
      rtc.rtcClocks(4)
      expect.soft(rtc.read(ISR) & (INIT | INITF), `${target.chip.name}: guard: in initialization mode`).toBe(INIT | INITF)
      rtc.reset("system")
      expect.soft(rtc.read(ISR) & (INIT | INITF | RSF), `${target.chip.name}: INIT, INITF and RSF`).toBe(0)
      expect.soft([rtc.read(SSR), rtc.read(TR), rtc.read(DR)], `${target.chip.name}: RTC_SSR, RTC_TR, RTC_DR before the first copy`).toEqual([0, 0, 0x2101])
      expect.soft([rtc.read(CR), rtc.read(PRER), rtc.read(ALRMAR)], `${target.chip.name}: RTC_CR, RTC_PRER, RTC_ALRMAR`).toEqual([CK_SPRE, 0x007f00fe, 0x12345678])
      rtc.rtcClocks(4)
      expect.soft(rtc.flag(RSF), `${target.chip.name}: RSF after the next copy`).toBe(true)
      expect.soft(rtc.read(DR), `${target.chip.name}: RTC_DR after the next copy`).toBe(FRIDAY_25_DECEMBER_2026)
    }
  })

  // RM0351 pp. 1220; RM0090 pp. 799; RM0385 pp. 910.
  it("keeps its write key through a system reset, and locks on a wrong key", () => {
    const rtc = withLse(F746)
    rtc.reset("system")
    rtc.openBackupDomain()
    rtc.write(WUTR, 0x1234)
    expect.soft(rtc.read(WUTR), "unlocked before the reset, unlocked after it").toBe(0x1234)
    rtc.write(WPR, 0xff)
    rtc.write(WUTR, 0x4321)
    expect.soft(rtc.read(WUTR), "a wrong key").toBe(0x1234)
    rtc.reset("system")
    rtc.openBackupDomain()
    rtc.write(WUTR, 0x4321)
    expect.soft(rtc.read(WUTR), "locked before the reset, locked after it").toBe(0x1234)
    rtc.unlock()
    rtc.write(WUTR, 0x4321)
    expect.soft(rtc.read(WUTR), "0xCA, 0x53").toBe(0x4321)
  })

  // RM0351 pp. 186, 1220; RM0090 pp. 141, 799; RM0385 pp. 125, 910.
  it("takes no write while PWR's DBP is 0, backup registers included", () => {
    for (const target of CHIPS) {
      const rtc = withLse(target)
      rtc.write(BKP0R, 0x11111111)
      rtc.clear(PWR_CR, DBP)
      rtc.write(BKP0R, 0x22222222)
      rtc.write(WUTR, 0x1234)
      rtc.write(WPR, 0)
      expect.soft([rtc.read(BKP0R), rtc.read(WUTR)], `${target.chip.name}: RTC_BKP0R, RTC_WUTR with DBP = 0`).toEqual([0x11111111, 0xffff])
      rtc.set(PWR_CR, DBP)
      rtc.write(BKP0R, 0x22222222)
      rtc.write(WUTR, 0x1234)
      expect.soft([rtc.read(BKP0R), rtc.read(WUTR)], `${target.chip.name}: with DBP = 1, still unlocked: the key write was ignored too`).toEqual([0x22222222, 0x1234])
    }
  })

  // RM0351 pp. 1221, 1238; RM0090 pp. 800, 817; RM0385 pp. 910, 927.
  it("raises INITF about 2 RTC clocks after INIT and takes the time only then", () => {
    for (const target of CHIPS) {
      const rtc = withLse(target)
      rtc.write(ISR, KEEP_FLAGS | INIT)
      rtc.write(PRER, 0x007f0001)
      expect.soft(rtc.flag(INITF), `${target.chip.name}: INITF at once`).toBe(false)
      expect.soft(rtc.read(PRER), `${target.chip.name}: RTC_PRER written before INITF`).toBe(0x007f00ff)
      rtc.rtcClocks(3)
      expect.soft(rtc.flag(INITF), `${target.chip.name}: INITF 3 clocks later`).toBe(true)
      rtc.write(ISR, KEEP_FLAGS)
      rtc.clear(target.bdcr, RTCEN)
      rtc.run(1e-3)
      rtc.write(ISR, KEEP_FLAGS | INIT)
      rtc.run(0.01)
      expect.soft(rtc.flag(INITF), `${target.chip.name}: INITF with RTCEN = 0`).toBe(false)
    }
  })

  // RM0351 pp. 1238; RM0090 pp. 818; RM0385 pp. 927.
  it("shows a year other than 0 in INITS, whatever the month and the day", () => {
    const rtc = readyClock(F746, 0x120000, 0x002517)
    expect.soft(rtc.flag(INITS), "17 May of year 0").toBe(false)
    rtc.initMode(() => rtc.write(DR, 0x012101))
    expect.soft(rtc.flag(INITS), "1 January of year 1").toBe(true)
  })

  // RM0351 pp. 1238; RM0090 pp. 818; RM0385 pp. 927.
  it("clears RSF by software, in initialization mode and by BYPSHAD, until the next copy", () => {
    const rtc = readyClock(F746)
    expect.soft(rtc.flag(RSF), "running").toBe(true)
    rtc.clearFlag(RSF)
    expect.soft(rtc.flag(RSF), "just cleared").toBe(false)
    expect.soft(rtc.flag(RSF), "read again within the same RTC clock").toBe(false)
    rtc.rtcClocks(3)
    expect.soft(rtc.flag(RSF), "3 RTC clocks later").toBe(true)
    rtc.initMode(() => expect.soft(rtc.flag(RSF), "in initialization mode").toBe(false))
    rtc.rtcClocks(4)
    expect.soft(rtc.flag(RSF), "running again").toBe(true)
    rtc.write(CR, BYPSHAD)
    rtc.rtcClocks(4)
    expect.soft(rtc.flag(RSF), "with BYPSHAD = 1").toBe(false)
  })

  // RM0351 pp. 1222; RM0090 pp. 801; RM0385 pp. 911.
  it("holds the higher calendar registers from a read of SSR or TR until DR is read", () => {
    const rtc = readyClock(F746, 0x235958)
    rtc.run(0.5)
    rtc.read(SSR)
    rtc.run(3)
    expect.soft(rtc.read(TR), "RTC_TR 3 s after RTC_SSR was read").toBe(0x235958)
    expect.soft(rtc.read(DR), "RTC_DR of the same moment").toBe(FRIDAY_25_DECEMBER_2026)
    rtc.rtcClocks(3)
    expect.soft(rtc.read(TR), "RTC_TR once RTC_DR was read").toBe(0x000001)
    expect.soft(rtc.read(DR), "RTC_DR once RTC_DR was read").toBe(SATURDAY_26_DECEMBER_2026)
    rtc.rtcClocks(3)
    rtc.read(SSR)
    rtc.write(CR, BYPSHAD)
    rtc.run(2)
    expect.soft(rtc.read(TR), "RTC_TR with BYPSHAD = 1").toBe(0x000003)
  })

  // RM0351 pp. 1219, 1222; RM0090 pp. 798, 801; RM0385 pp. 908, 912.
  it("counts in Stop and shows the entry time until an RTC clock after the exit", () => {
    for (const target of CHIPS) {
      const rtc = readyClock(target)
      rtc.listenTo(target.exti.wakeup)
      rtc.enableIrq(3)
      rtc.wakeUpEvery(3 * 2048 - 1, 0, WUTIE)
      rtc.set(SCR, SLEEPDEEP)
      rtc.enableIrq(WWDG_IRQ)
      rtc.pend(WWDG_IRQ)
      rtc.run(1e-3)
      expect.soft(rtc.mcu.powerStatus().mode, `${target.chip.name}: guard`).toBe("stop")
      rtc.clear(SCR, SLEEPDEEP)
      rtc.run(2.5)
      expect.soft(rtc.read(TR), `${target.chip.name}: RTC_TR 2.5 s into Stop`).toBe(0x123400)
      rtc.read(DR)
      rtc.run(0.6)
      expect.soft(rtc.mcu.powerStatus().mode, `${target.chip.name}: guard: woken by the wake-up timer`).not.toBe("stop")
      expect.soft(rtc.read(TR), `${target.chip.name}: RTC_TR after the exit`).toBe(0x123403)
    }
  })

  // RM0351 pp. 1236; RM0090 pp. 816; RM0385 pp. 925.
  it("changes FMT and REFCKON in initialization mode alone, WUCKSEL with WUTE = 0", () => {
    const rtc = readyClock(F746)
    rtc.write(CR, FMT | REFCKON | CK_SPRE)
    expect.soft(rtc.read(CR), "outside initialization mode").toBe(CK_SPRE)
    rtc.write(CR, CK_SPRE | WUTE)
    rtc.write(CR, 1 | WUTE)
    expect.soft(rtc.read(CR), "WUCKSEL while WUTE = 1").toBe(CK_SPRE | WUTE)
    rtc.write(CR, 0)
    expect.soft(rtc.read(CR), "WUCKSEL written together with WUTE = 0").toBe(CK_SPRE)
    rtc.rtcClocks(3)
    rtc.initMode(() => rtc.write(CR, FMT))
    expect.soft(rtc.read(CR), "in initialization mode").toBe(FMT)
  })

  // RM0351 pp. 1235–1236; RM0090 pp. 814–816; RM0385 pp. 924–925.
  it("applies ADD1H and SUB1H with the next second, SUB1H not at midnight", () => {
    const rtc = readyClock(F746, 0x000000)
    const hours = () => {
      const time = rtc.read(TR)
      rtc.read(DR)
      return time >>> 16
    }
    rtc.run(0.5)
    rtc.write(CR, SUB1H)
    rtc.run(1)
    expect.soft(hours(), "SUB1H at 00 h").toBe(0)
    rtc.write(CR, ADD1H)
    rtc.rtcClocks(4)
    expect.soft(hours(), "ADD1H before the next second").toBe(0)
    rtc.run(1)
    expect.soft(hours(), "ADD1H in the next second").toBe(1)
    rtc.write(CR, SUB1H)
    rtc.run(1)
    expect.soft(hours(), "SUB1H at 01 h").toBe(0)
  })

  // RM0351 pp. 1239, 1241; RM0090 pp. 818, 820; RM0385 pp. 928, 930.
  it("sets WUTF every WUT + 1 clocks of RTCCLK/16, and takes WUTR only while WUTWF = 1", () => {
    const rtc = readyClock(F746)
    rtc.wakeUpEvery(2047, 0)
    rtc.write(WUTR, 5)
    expect.soft(rtc.read(WUTR), "RTC_WUTR written with WUTE = 1").toBe(2047)
    rtc.run(0.99)
    expect.soft(rtc.flag(WUTF), "0.99 s, (2047 + 1) × 16 / 32768 Hz = 1 s").toBe(false)
    rtc.run(0.02)
    expect.soft(rtc.flag(WUTF), "1.01 s").toBe(true)
    rtc.clearFlag(WUTF)
    rtc.run(0.98)
    expect.soft(rtc.flag(WUTF), "1.99 s").toBe(false)
    rtc.run(0.02)
    expect.soft(rtc.flag(WUTF), "2.01 s").toBe(true)
  })

  // RM0351 pp. 1220, 1236, 1241; RM0090 pp. 799, 816, 820; RM0385 pp. 909, 925, 930.
  it("adds 2^16 to the wake-up reload with WUCKSEL = 11x", () => {
    const rtc = withLse(F746)
    rtc.initMode(() => rtc.write(PRER, 0))
    rtc.rtcClocks(8)
    rtc.wakeUpEvery(0, CK_SPRE_PLUS_2_16)
    rtc.run(1.99)
    expect.soft(rtc.flag(WUTF), "1.99 s, (0 + 65536 + 1) / 32768 Hz = 2.00003 s").toBe(false)
    rtc.run(0.02)
    expect.soft(rtc.flag(WUTF), "2.01 s").toBe(true)
  })

  // RM0351 pp. 1219; RM0090 pp. 797; RM0385 pp. 908.
  it("counts the calendar's own seconds in the wake-up timer on ck_spre", () => {
    const rtc = readyClock(F746)
    rtc.run(0.6)
    rtc.wakeUpEvery(1, CK_SPRE)
    rtc.run(1.3)
    expect.soft(rtc.flag(WUTF), "1.9 s after the start of the calendar").toBe(false)
    rtc.run(0.2)
    expect.soft(rtc.flag(WUTF), "2.1 s: the second ck_spre edge since WUTE").toBe(true)
  })

  // RM0351 pp. 1242, 1253; RM0090 pp. 822, 831; RM0385 pp. 931, 942.
  it("takes the alarm registers with ALRAE = 0 or in initialization mode (RM0390 pp. 646–649, 662–670, 677–678)", () => {
    const f = readyClock(F446)
    f.write(CR, ALRAE)
    f.write(CR, 0)
    f.write(ALRMAR, 0x12)
    f.write(ALRMASSR, 3)
    expect.soft([f.read(ISR) & 1, f.read(ALRMAR), f.read(ALRMASSR)], "ALRAE clears before ALRAWF").toEqual([0, 0, 3])
    f.rtcClocks(3)
    f.write(ALRMAR, 0x12)
    expect.soft(f.read(ALRMAR), "calendar write allowed after synchronization").toBe(0x12)
    f.initMode(() => {
      f.write(PRER, 255)
      f.write(PRER, 0x007f00ff)
      f.write(CR, ADD1H)
    })
    f.alarmEverySecond(ALRAIE)
    f.run(1.1)
    expect.soft(f.read(TR), "ADD1H ignored during INIT").toBe(0x123401)
    f.clearFlag(ALRAF)
    expect.soft(f.flag(ALRAF), "clear waits two APB clocks").toBe(true)
    f.mcu.rtc.tick(1)
    expect.soft(f.flag(ALRAF), "one APB clock is not enough").toBe(true)
    f.mcu.rtc.tick(1)
    expect.soft(f.flag(ALRAF), "ALRAF clear").toBe(false)
    f.clearFlag(RSF)
    f.mcu.rtc.tickSeconds(1 / 32768)
    expect.soft(f.flag(RSF), "first clock").toBe(false)
    f.mcu.rtc.tickSeconds(1 / 32768)
    expect.soft(f.flag(RSF), "second shadow clock").toBe(true)

    const rtc = readyClock(F746)
    rtc.write(CR, ALRAE)
    rtc.write(ALRMAR, 0x11111111)
    rtc.write(ALRMASSR, 0x0100_0001)
    expect.soft([rtc.read(ALRMAR), rtc.read(ALRMASSR)], "ALRAE = 1").toEqual([0, 0])
    rtc.initMode(() => {
      rtc.write(ALRMAR, 0x11111111)
      rtc.write(ALRMASSR, 0x0100_0001)
    })
    expect.soft([rtc.read(ALRMAR), rtc.read(ALRMASSR)], "ALRAE = 1 in initialization mode").toEqual([0x11111111, 0x01000001])
  })

  // RM0351 pp. 1253; RM0090 pp. 830; RM0385 pp. 942.
  it("compares the low MASKSS bits of SSR for alarm A, the next second with MASKSS = 0", () => {
    const PREDIV_S = 255
    for (const { maskss, ss, seconds } of [
      { maskss: 15, ss: 127, seconds: (PREDIV_S - 127) / (PREDIV_S + 1) },
      { maskss: 6, ss: 47, seconds: (PREDIV_S - (128 + 64 + 47)) / (PREDIV_S + 1) },
      { maskss: 0, ss: 127, seconds: 1 },
    ]) {
      const rtc = readyClock(F746)
      rtc.write(ALRMASSR, (maskss << 24) | ss)
      rtc.alarmEverySecond()
      rtc.run(seconds - 0.002)
      expect.soft(rtc.flag(ALRAF), `MASKSS = ${maskss}, SS = ${ss}: 2 ms before ${seconds} s`).toBe(false)
      rtc.run(0.006)
      expect.soft(rtc.flag(ALRAF), `MASKSS = ${maskss}, SS = ${ss}: 4 ms after ${seconds} s`).toBe(true)
    }
  })

  // RM0351 pp. 1230–1231; RM0090 pp. 810; RM0385 pp. 920.
  it("raises an alarm's EXTI line once until ALRAF is cleared", () => {
    for (const target of CHIPS) {
      const rtc = readyClock(target)
      const { alarm } = target.exti
      rtc.listenTo(alarm)
      rtc.alarmEverySecond(ALRAIE)
      rtc.run(1.1)
      expect.soft(rtc.linePending(alarm), `${target.chip.name}: first alarm`).toBe(true)
      rtc.write(target.exti.pr, 1 << alarm)
      rtc.run(1)
      expect.soft(rtc.linePending(alarm), `${target.chip.name}: second alarm with ALRAF still set`).toBe(false)
      rtc.clearFlag(ALRAF)
      rtc.run(1)
      expect.soft(rtc.linePending(alarm), `${target.chip.name}: third alarm, ALRAF cleared before it`).toBe(true)
    }
  })

  it("reports what firmware switches on and the model leaves out", () => {
    for (const target of CHIPS) {
      const REPORTED: [string, string, (rtc: ReturnType<typeof withLse>) => void][] = [
        ["timestamp", "RTC timestamp", (rtc) => rtc.write(CR, TSE)],
        ["calibration output", "RTC calibration output", (rtc) => rtc.write(CR, COE)],
        ["alarm output", "RTC alarm output", (rtc) => rtc.write(CR, OSEL_ALARM_A)],
        ["reference clock", "RTC reference clock", (rtc) => rtc.initMode(() => rtc.write(CR, REFCKON))],
        ["tamper detection", "RTC tamper", (rtc) => rtc.write(TAMPER, 1)],
        ["smooth calibration", "RTC calibration", (rtc) => rtc.write(TR + 0x3c, 0x100)],
        ["shift", "RTC shift", (rtc) => rtc.write(TR + 0x2c, 1)],
      ]
      if (target.internalTimestamp) REPORTED.push(["timestamp on internal events", "RTC timestamp", (rtc) => rtc.write(CR, target.internalTimestamp)])
      for (const [what, name, use] of REPORTED) {
        const rtc = withLse(target)
        expect.soft(rtc.reported().join(), `${target.chip.name}: ${what}: guard`).not.toContain(name)
        use(rtc)
        expect.soft(rtc.reported().join(), `${target.chip.name}: ${what}`).toContain(name)
      }
    }
    for (const [writes, reports] of [[1, 1], [2, 0]]) {
      const rtc = withLse(F446)
      rtc.initMode(() => {
        for (let i = 0; i < writes; i++) rtc.write(PRER, 0x007f00ff)
      })
      expect.soft(rtc.reported().filter((what) => what.includes("RTC_PRER")), `${writes} writes to RTC_PRER (RM0390 p. 666)`).toHaveLength(reports)
    }
    const clock = readyClock(F446)
    const seconds = () => {
      clock.clearFlag(RSF)
      clock.rtcClocks(3)
      const bcd = clock.read(TR) & 0x7f
      clock.read(DR)
      return 10 * (bcd >> 4) + (bcd & 0xf)
    }
    const from = seconds()
    for (let i = 0; i < 32768; i++) {
      clock.rtcClocks(3)
      clock.read(ISR)
    }
    expect.soft((seconds() - from + 60) % 60, "3 s while polling RTC_ISR every three LSE clocks").toBe(3)
    const stopping = withLse(F446)
    stopping.clear(F446.bdcr, LSEON)
    const ready = (clocks: number) => {
      stopping.rtcClocks(clocks)
      return stopping.read(F446.bdcr) & 2
    }
    expect.soft([ready(5), ready(2)], "LSERDY falls 6 LSE cycles after LSEON (RM0390 p. 159)").toEqual([2, 0])
    const again = withLse(F446)
    again.initMode(() => {})
    again.rtcClocks(4)
    again.initMode(() => {})
    expect.soft(again.reported().join(), "INIT set again after 4 RTCCLK").not.toContain("ES0298 2.10.4")
    again.rtcClocks(1.5)
    again.write(ISR, KEEP_FLAGS | INIT)
    expect.soft(again.reported().join(), "INIT set again after 1.5 RTCCLK").toContain("ES0298 2.10.4")
  })
})
