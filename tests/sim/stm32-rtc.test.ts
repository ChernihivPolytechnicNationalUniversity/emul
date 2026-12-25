import { describe, expect, it } from "vitest"
import { STM32F429ZI, STM32F746IG, STM32L476RG } from "@/mcu/chip"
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

const CHIPS = [
  {
    chip: STM32L476RG,
    manual: "RM0351 Rev 11",
    pwrClock: 0x40021058,
    bdcr: 0x40021090,
    exti: { imr: 0x40010400, rtsr: 0x40010408, pr: 0x40010414, alarm: 18, wakeup: 20 },
    masks: { ...COMMON_MASKS, CR: [0x08, 0x01fcff7f], CALIBR: [0x18, 0], TAMPCR: [0x40, 0x01ffffff], OR: [0x4c, 0x3], BKP31R: [0xcc, 0xffffffff] },
    internalTimestamp: 1 << 24,
  },
  {
    chip: STM32F429ZI,
    manual: "RM0090 Rev 22",
    pwrClock: 0x40023840,
    bdcr: 0x40023870,
    exti: { imr: 0x40013c00, rtsr: 0x40013c08, pr: 0x40013c14, alarm: 17, wakeup: 22 },
    masks: { ...COMMON_MASKS, CR: [0x08, 0x00fcffff], CALIBR: [0x18, 0x9f], TAFCR: [0x40, 0x0007ff9f], OR: [0x4c, 0], BKP19R: [0x9c, 0xffffffff], BKP20R: [0xa0, 0] },
    internalTimestamp: 0,
  },
  {
    chip: STM32F746IG,
    manual: "RM0385 Rev 9",
    pwrClock: 0x40023840,
    bdcr: 0x40023870,
    exti: { imr: 0x40013c00, rtsr: 0x40013c08, pr: 0x40013c14, alarm: 17, wakeup: 22 },
    masks: { ...COMMON_MASKS, CR: [0x08, 0x01fcff7f], CALIBR: [0x18, 0], TAMPCR: [0x40, 0x01ffffff], OR: [0x4c, 0xe], BKP31R: [0xcc, 0xffffffff] },
    internalTimestamp: 1 << 24,
  },
] satisfies { masks: Record<string, number[]>; [key: string]: unknown }[]

for (const [column, target] of CHIPS.entries()) {
  const pages = (...perManual: string[]) => `pp. ${perManual[column]}`

  const withLse = () => {
    const core = bareStm32(target.chip)
    const { read, write, set, run } = core
    core.mcu.setClockSources(null, { hz: LSE_HZ, kind: "crystal", startup: 0 })
    set(target.pwrClock, 1 << 28)
    set(PWR_CR, DBP)
    set(target.bdcr, LSEON)
    run(1e-3)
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

  const readyClock = (time = 0x123400, date = FRIDAY_25_DECEMBER_2026) => {
    const rtc = withLse()
    rtc.initMode(() => {
      rtc.write(TR, time)
      rtc.write(DR, date)
    })
    rtc.rtcClocks(4)
    return rtc
  }

  describe(`${target.chip.name} RTC (${target.manual})`, () => {
    it(`implements each register's bits and nothing between them (${pages("1234–1257", "814–833", "923–946")}, CMSIS _Msk)`, () => {
      const rtc = withLse()
      for (const [name, [offset, mask]] of Object.entries(target.masks)) {
        const at = TR + offset
        rtc.initMode(() => {
          rtc.write(at, 0xffffffff)
          expect.soft(rtc.read(at), `${name} after writing ones`).toBe(mask >>> 0)
          rtc.write(at, 0)
          rtc.rtcClocks(3)
          rtc.write(at, 0)
          expect.soft(rtc.read(at), `${name} after writing zeros`).toBe(0)
        })
      }
    })

    it(`counts on through a system reset and through a loss of VDD with VBAT kept (${pages("1213, 1223", "802", "912")})`, () => {
      const rtc = readyClock()
      rtc.run(1.5)
      expect.soft(rtc.read(TR), "guard: 1.5 s after the start").toBe(0x123401)
      rtc.read(DR)
      rtc.reset("system")
      rtc.run(3)
      expect.soft(rtc.read(TR), "4.5 s after the start, 3 s of them after a system reset").toBe(0x123404)
      rtc.read(DR)
      rtc.mcu.reset("por", { backup: true })
      rtc.run(3)
      expect.soft(rtc.read(TR), "7.5 s after the start").toBe(0x123407)
    })

    it(`a system reset clears INIT, INITF, RSF and the shadow registers and nothing else (${pages("1222–1223, 1237", "802, 816", "912, 926")})`, () => {
      const rtc = readyClock()
      rtc.write(ALRMAR, 0x12345678)
      rtc.write(CR, BYPSHAD | FMT | CK_SPRE)
      rtc.write(CR, CK_SPRE)
      rtc.initMode(() => rtc.write(PRER, 0x007f00fe))
      rtc.write(ISR, KEEP_FLAGS | INIT)
      rtc.rtcClocks(4)
      expect.soft(rtc.read(ISR) & (INIT | INITF), "guard: in initialization mode").toBe(INIT | INITF)
      rtc.reset("system")
      expect.soft(rtc.read(ISR) & (INIT | INITF | RSF), "INIT, INITF and RSF").toBe(0)
      expect.soft([rtc.read(SSR), rtc.read(TR), rtc.read(DR)], "RTC_SSR, RTC_TR, RTC_DR before the first copy").toEqual([0, 0, 0x2101])
      expect.soft([rtc.read(CR), rtc.read(PRER), rtc.read(ALRMAR)], "RTC_CR, RTC_PRER, RTC_ALRMAR").toEqual([CK_SPRE, 0x007f00fe, 0x12345678])
      rtc.rtcClocks(4)
      expect.soft(rtc.flag(RSF), "RSF after the next copy").toBe(true)
      expect.soft(rtc.read(DR), "RTC_DR after the next copy").toBe(FRIDAY_25_DECEMBER_2026)
    })

    it(`the write key outlives a system reset, a wrong key locks (${pages("1220", "799", "910")})`, () => {
      const rtc = withLse()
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

    it(`takes no write while PWR's DBP is 0, backup registers included (${pages("186, 1220", "141, 799", "125, 910")})`, () => {
      const rtc = withLse()
      rtc.write(BKP0R, 0x11111111)
      rtc.clear(PWR_CR, DBP)
      rtc.write(BKP0R, 0x22222222)
      rtc.write(WUTR, 0x1234)
      rtc.write(WPR, 0)
      expect.soft([rtc.read(BKP0R), rtc.read(WUTR)], "RTC_BKP0R, RTC_WUTR with DBP = 0").toEqual([0x11111111, 0xffff])
      rtc.set(PWR_CR, DBP)
      rtc.write(BKP0R, 0x22222222)
      rtc.write(WUTR, 0x1234)
      expect.soft([rtc.read(BKP0R), rtc.read(WUTR)], "with DBP = 1, still unlocked: the key write was ignored too").toEqual([0x22222222, 0x1234])
    })

    it(`INITF follows INIT by about 2 RTC clocks, and without an RTC clock never; only then TR, DR and PRER take a value (${pages("1221, 1238", "800, 817", "910, 927")})`, () => {
      const rtc = withLse()
      rtc.write(ISR, KEEP_FLAGS | INIT)
      rtc.write(PRER, 0x007f0001)
      expect.soft(rtc.flag(INITF), "INITF at once").toBe(false)
      expect.soft(rtc.read(PRER), "RTC_PRER written before INITF").toBe(0x007f00ff)
      rtc.rtcClocks(3)
      expect.soft(rtc.flag(INITF), "INITF 3 clocks later").toBe(true)
      rtc.write(ISR, KEEP_FLAGS)
      rtc.clear(target.bdcr, RTCEN)
      rtc.run(1e-3)
      rtc.write(ISR, KEEP_FLAGS | INIT)
      rtc.run(0.01)
      expect.soft(rtc.flag(INITF), "INITF with RTCEN = 0").toBe(false)
    })

    it(`INITS shows a year other than 0, whatever the month and the day (${pages("1238", "818", "927")})`, () => {
      const rtc = readyClock(0x120000, 0x002517)
      expect.soft(rtc.flag(INITS), "17 May of year 0").toBe(false)
      rtc.initMode(() => rtc.write(DR, 0x012101))
      expect.soft(rtc.flag(INITS), "1 January of year 1").toBe(true)
    })

    it(`RSF: cleared by software, in initialization mode and by BYPSHAD, set again by the next copy (${pages("1238", "818", "927")})`, () => {
      const rtc = readyClock()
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

    it(`reading RTC_SSR or RTC_TR holds the higher calendar registers until RTC_DR is read; BYPSHAD reads the counters (${pages("1222", "801", "911")})`, () => {
      const rtc = readyClock(0x235958)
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

    it(`in Stop the calendar counts and the shadow registers keep the entry time until an RTC clock after the exit (${pages("1219, 1222", "798, 801", "908, 912")})`, () => {
      const rtc = readyClock()
      rtc.listenTo(target.exti.wakeup)
      rtc.enableIrq(3)
      rtc.wakeUpEvery(3 * 2048 - 1, 0, WUTIE)
      rtc.set(SCR, SLEEPDEEP)
      rtc.enableIrq(WWDG_IRQ)
      rtc.pend(WWDG_IRQ)
      rtc.run(1e-3)
      expect.soft(rtc.mcu.powerStatus().mode, "guard").toBe("stop")
      rtc.clear(SCR, SLEEPDEEP)
      rtc.run(2.5)
      expect.soft(rtc.read(TR), "RTC_TR 2.5 s into Stop").toBe(0x123400)
      rtc.read(DR)
      rtc.run(0.6)
      expect.soft(rtc.mcu.powerStatus().mode, "guard: woken by the wake-up timer").not.toBe("stop")
      expect.soft(rtc.read(TR), "RTC_TR after the exit").toBe(0x123403)
    })

    it(`RTC_CR's hour format and reference clock wait for initialization mode, WUCKSEL for WUTE = 0 (${pages("1236", "816", "925")})`, () => {
      const rtc = readyClock()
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

    it(`ADD1H and SUB1H act with the next second, SUB1H not at midnight (${pages("1235–1236", "814–816", "924–925")})`, () => {
      const rtc = readyClock(0x000000)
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

    it(`sets WUTF every WUT + 1 clocks of RTCCLK/16, and WUTR only while WUTWF = 1 (${pages("1239, 1241", "818, 820", "928, 930")})`, () => {
      const rtc = readyClock()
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

    it(`WUCKSEL = 11x adds 2^16 to the wake-up reload (${pages("1220, 1236, 1241", "799, 816, 820", "909, 925, 930")})`, () => {
      const rtc = withLse()
      rtc.initMode(() => rtc.write(PRER, 0))
      rtc.rtcClocks(8)
      rtc.wakeUpEvery(0, CK_SPRE_PLUS_2_16)
      rtc.run(1.99)
      expect.soft(rtc.flag(WUTF), "1.99 s, (0 + 65536 + 1) / 32768 Hz = 2.00003 s").toBe(false)
      rtc.run(0.02)
      expect.soft(rtc.flag(WUTF), "2.01 s").toBe(true)
    })

    it(`the wake-up timer on ck_spre counts the calendar's own seconds (${pages("1219", "797", "908")})`, () => {
      const rtc = readyClock()
      rtc.run(0.6)
      rtc.wakeUpEvery(1, CK_SPRE)
      rtc.run(1.3)
      expect.soft(rtc.flag(WUTF), "1.9 s after the start of the calendar").toBe(false)
      rtc.run(0.2)
      expect.soft(rtc.flag(WUTF), "2.1 s: the second ck_spre edge since WUTE").toBe(true)
    })

    it(`the alarm registers take a value with ALRAE = 0 or in initialization mode (${pages("1242, 1253", "822, 831", "931, 942")})`, () => {
      const rtc = readyClock()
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

    it(`alarm A compares the low MASKSS bits of RTC_SSR; MASKSS = 0 waits for the next second (${pages("1253", "830", "942")})`, () => {
      const PREDIV_S = 255
      for (const { maskss, ss, seconds } of [
        { maskss: 15, ss: 127, seconds: (PREDIV_S - 127) / (PREDIV_S + 1) },
        { maskss: 6, ss: 47, seconds: (PREDIV_S - (128 + 64 + 47)) / (PREDIV_S + 1) },
        { maskss: 0, ss: 127, seconds: 1 },
      ]) {
        const rtc = readyClock()
        rtc.write(ALRMASSR, (maskss << 24) | ss)
        rtc.alarmEverySecond()
        rtc.run(seconds - 0.002)
        expect.soft(rtc.flag(ALRAF), `MASKSS = ${maskss}, SS = ${ss}: 2 ms before ${seconds} s`).toBe(false)
        rtc.run(0.006)
        expect.soft(rtc.flag(ALRAF), `MASKSS = ${maskss}, SS = ${ss}: 4 ms after ${seconds} s`).toBe(true)
      }
    })

    it(`the EXTI line of an alarm rises once and not again until ALRAF is cleared (${pages("1230–1231", "810", "920")})`, () => {
      const rtc = readyClock()
      const { alarm } = target.exti
      rtc.listenTo(alarm)
      rtc.alarmEverySecond(ALRAIE)
      rtc.run(1.1)
      expect.soft(rtc.linePending(alarm), "first alarm").toBe(true)
      rtc.write(target.exti.pr, 1 << alarm)
      rtc.run(1)
      expect.soft(rtc.linePending(alarm), "second alarm with ALRAF still set").toBe(false)
      rtc.clearFlag(ALRAF)
      rtc.run(1)
      expect.soft(rtc.linePending(alarm), "third alarm, ALRAF cleared before it").toBe(true)
    })

    it("names in the inspector what firmware switches on and the model leaves out", () => {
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
        const rtc = withLse()
        expect.soft(rtc.reported().join(), `${what}: guard`).not.toContain(name)
        use(rtc)
        expect.soft(rtc.reported().join(), what).toContain(name)
      }
    })
  })
}
