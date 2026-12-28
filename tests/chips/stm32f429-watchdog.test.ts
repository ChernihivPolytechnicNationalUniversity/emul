/** @module-tag needs-hal */
/**
 * Watchdog and RTC: firmware/hal/Src/wdg.c on the F429 model through its three lives — an IWDG
 * timeout reset, a WWDG window-violation reset, then the RTC calendar, alarm and wake-up timer
 * under interrupt — with the backup registers carrying the story across the resets.
 */
import { describe, expect, it } from "vitest"
import { Stm32F429 } from "@/mcu/stm32f429"
import { buffer, hal } from "../lib/firmware"

describe("watchdogs and RTC on the F429", () => {
  const mcu = new Stm32F429()
  mcu.load(buffer(hal("wdg.elf")), "wdg.elf")
  const sym = (name: string) => mcu.firmware!.symbols.find((s) => s.name === name)!.value
  const word = (name: string) => mcu.bus.read32(sym(name))
  const bkp = (n: number) => mcu.rtc.get(`BKP${n}R`)

  const resets: { cause: string; at: number; refreshes: number; ewi: number }[] = []
  const origReset = mcu.reset.bind(mcu)
  mcu.reset = (cause = "por") => {
    resets.push({ cause, at: mcu.time, refreshes: word("refreshes"), ewi: word("ewi") })
    origReset(cause)
  }
  function run(seconds: number) {
    const end = mcu.time + seconds
    while (mcu.time < end && mcu.running) if (!mcu.run(1e-3)) break
  }

  it("goes through its lives: an IWDG timeout, a WWDG timeout, the RTC, a window violation", () => {
    // life 0: IWDG
    run(0.35)
    expect(mcu.cpu.halted?.message, "life 0: core running").toBeUndefined()
    expect(mcu.running, "life 0: refreshes 15 times without a reset").toBe(true)
    expect.soft((bkp(1) >>> 27) & 1, "life 0: life 0 saw a power-on reset (CSR POR flag)").toBe(1)
    expect.soft(word("refreshes"), "life 0: 15 refreshes done").toBe(15)
    expect.soft(resets.length, "life 0: no reset while refreshing").toBe(0)
    run(0.2)
    expect(resets[0]?.cause ?? "none", "life 0: resets ~100 ms after the last refresh").toBe("iwdg")
    // 15 × HAL_Delay(20) (21 ms each, HAL adds a tick) + 100 ms of timeout.
    expect(resets[0].at * 1e3, "life 0: resets ~100 ms after the last refresh").toBeNear(15 * 21 + 100, 6)

    // life 1: WWDG
    run(0.05)
    expect.soft(bkp(0), "life 1: life counter carried in BKP0R").toBe(2)
    expect.soft((bkp(2) >>> 29) & 1, "life 1: IWDGRSTF seen by life 1").toBe(1)
    expect.soft((bkp(2) >>> 27) & 1, "life 1: POR flag cleared by then").toBe(0)
    run(0.4)
    expect(resets[1]?.cause ?? "none", "life 1: WWDG timeout reset").toBe("wwdg")
    expect.soft(resets[1].refreshes, "life 1: ten in-window refreshes before it").toBe(10)
    expect.soft(resets[1].ewi, "life 1: early wake-up interrupt fired at 0x40").toBe(1)
    // 10 × 36 ms of refreshes, then 0x7F → 0x3F is 64 ticks of 0.728 ms.
    expect.soft((resets[1].at - resets[0].at) * 1e3, "life 1: WWDG reset time after life 1 began (ms)").toBeNear(10 * 36 + 64 * 0.728, 4)

    // life 2: RTC on LSE
    {
      run(0.1)
      const rtcAt = { sim: mcu.time, time: word("rtcTime"), sub: word("rtcSub") }
      expect.soft((bkp(3) >>> 30) & 1, "life 2: WWDGRSTF seen by life 2").toBe(1)
      expect.soft(word("errors"), "life 2: no HAL errors").toBe(0)
      expect.soft(word("rtcTime"), "life 2: time set").toBe(123456)
      expect.soft(word("rtcDate"), "life 2: date set (2026-09-16)").toBe(260916)
      {
        run(1.0)
        expect.soft(word("rtcTime") - rtcAt.time, "life 2: counts one RTC second per simulated second").toBe(1)
        // The firmware samples every 10 ms (2.5 ticks of 1/256 s), so compare modulo 256 with slack.
        const seen = (rtcAt.sub - word("rtcSub") + 256) % 256
        const want = Math.round(((mcu.time - rtcAt.sim) % 1) * 256) % 256
        const dist = Math.min((seen - want + 256) % 256, (want - seen + 256) % 256)
        expect.soft(dist, "life 2: subseconds count 256 per second (ticks off)").toBeNear(0, 3)
      }
      run(1.2)
      expect.soft(word("alarms"), "life 2: alarm A fired at 12:34:58").toBe(1)
      expect.soft(word("wakeups"), "life 2: wake-ups every 0.5 s").toBeNear(Math.floor((mcu.time - resets[1].at - 0.02) / 0.5), 1)
      expect.soft(bkp(0), "life 2: RTC registers survived the resets (BKP0R = 3)").toBe(3)
    }

    // life 2 ends with a window violation
    run(0.4)
    expect(resets[2]?.cause ?? "none", "life 2: resets on a refresh above the window").toBe("wwdg")
    expect(bkp(0), "life 2: life 3 started").toBe(4)
    expect.soft(word("rtcTime"), "life 2: clears the RAM copy but keeps the RTC counting in the backup domain").toBe(0)
    expect.soft(mcu.rtc.read(0, 4).toString(16), "life 2: TR").toBe("123458")
    expect(mcu.unmodelled.summary(), "life 2: touches nothing unmodelled").toEqual([])
  })
})
