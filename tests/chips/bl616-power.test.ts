import { describe, expect, it } from "vitest"
import { BL616C50 } from "@/mcu/bl616/chip"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { Bl616Core } from "@/sim/bl616-core"
import { asks, consoleOf, dockProgram, drivePin, idleChip, levelOf, put, run, word } from "../lib/bl616"

const PDS = 0x2000e000
const HBN = 0x2000f000
const PDS_CTL = PDS, PDS_TIME = PDS + 0x04, PDS_INT = PDS + 0x0c, PDS_CTL4 = PDS + 0x18, PDS_KEEP = PDS + 0x24, PAD_SET = PDS + 0x30, PAD_MASK = PDS + 0x34, PAD_INT = PDS + 0x40, RAM_KEPT = PDS + 0x48
const RTC_LOW = HBN + 0x04, RTC_LATCH = HBN + 0x10, HBN_MODE = HBN + 0x14, HBN_STATUS = HBN + 0x18, HBN_CLEAR = HBN + 0x1c, BROWN_OUT = HBN + 0x2c, HBN_GLB = HBN + 0x30, PAD_CONTROL = HBN + 0x38, KEPT_WORD = HBN + 0x108, COMPARATOR = HBN + 0x900, COMPARED = HBN + 0x908
const HBN_RAM = 0x20010000
const OCRAM = 0x20fd0000
const PIN = 0x200008c4
const POWER_OFF = 1 << 13
const PADS_BY_PDS = 1 << 6
const TIMER = 1 << 10
const GLB_PINS = 1 << 12
const PDS_PINS = 1 << 13
const RTC_ON = 1
const RTC_COMPARES = 2
const PROMPT = 1 << 4
const HIBERNATE = 1 << 7
const DEEPER = [0, 1 << 9, (1 << 9) | (1 << 11)]
const SLOW = 32768
const WARM_UP = 38
const IRQ = { PDS: 66, ALWAYS_ON: 67, ANALOG: 68 }
/** The domains without power in PDS_CTL4 for each level (reference manual 0.98, table 24.1). */
const DOMAINS: Record<number, number> = { 1: 1 << 12, 2: 1, 3: (1 << 12) | 1, 7: (1 << 20) | (1 << 12) | 1, 15: (1 << 24) | (1 << 20) | (1 << 12) | 1 }

function idleCore() {
  const core = new Bl616Core(BL616C50)
  idleChip(core.mcu)
  return core
}
function sleep(m: Bl616, level: number, sources: number, counts = 0) {
  put(m, PDS_TIME, counts)
  put(m, PDS_INT, sources)
  put(m, PDS_CTL4, DOMAINS[level])
  put(m, PDS_CTL, POWER_OFF | PADS_BY_PDS | 1)
}
const alarmIn = (m: Bl616, counts: number) => {
  put(m, HBN, RTC_ON | RTC_COMPARES | PROMPT)
  put(m, RTC_LATCH, 1 << 31)
  put(m, RTC_LATCH, 0)
  put(m, RTC_LOW, word(m, HBN + 0x0c) + counts)
}
const hibernate = (m: Bl616, level: number) => put(m, HBN, word(m, HBN) | DEEPER[level] | HIBERNATE)

describe("bl616 power", () => {
  it("draws what each sleep draws and leaves it by its timer (BL616 RM 0.98, tables 24.1, 24.2)", () => {
    for (const [level, microamps] of [[1, 930], [2, 1400], [3, 550], [7, 540], [15, 70]] as const) {
      const core = idleCore()
      const m = core.mcu
      const from = m.time
      sleep(m, level, TIMER, 3276)
      expect(core.status().power.current * 1e6, `PDS${level}`).toBeCloseTo(microamps, 6)
      run(m, 3276 / SLOW + (WARM_UP - 1) / SLOW)
      expect(m.powerMode, `PDS${level} at ${m.time - from} s`).toBe(`pds${level}`)
      run(m, 2 / SLOW)
      expect(m.powerMode, `PDS${level} is over`).not.toBe(`pds${level}`)
      expect(word(m, PDS_INT) & ((1 << 21) | 1), `PDS${level} says why`).toBe((1 << 21) | 1)
      expect(asks(m, IRQ.PDS), `PDS${level} asks`).toBe(true)
      expect(core.status().labels?.reset, `PDS${level}`).toBe(level === 1 ? "power-on" : "wake from power-down sleep")
    }
  })

  it("wakes from PDS15 by a pin that holds its level for 100 µs (BL616 RM 0.98 §24.3.4, §24.3.7)", () => {
    const FALLING = 0, HIGH = 3
    for (const [pin, group, bit, mode, active] of [[3, 0, 3, FALLING, false], [13, 1, 13, HIGH, true], [22, 2, 18, FALLING, false], [30, 3, 26, HIGH, true]] as const) {
      const m = idleChip()
      drivePin(m, pin, !active)
      put(m, PAD_SET, 3)
      put(m, PAD_MASK, ~(1 << bit))
      put(m, PAD_INT, mode << (8 * group + 4))
      sleep(m, 15, PDS_PINS)
      run(m, 1e-3)
      drivePin(m, pin, active)
      run(m, 60e-6)
      drivePin(m, pin, !active)
      run(m, 5e-3)
      expect(m.powerMode, `60 µs on GPIO${pin}`).toBe("pds15")
      drivePin(m, pin, active)
      run(m, 110e-6 + WARM_UP / SLOW)
      expect(m.powerMode, `110 µs on GPIO${pin}`).not.toBe("pds15")
      expect(word(m, PDS_INT) >>> 21, `the event of GPIO${pin}`).toBe(PDS_PINS >> 10)
    }
  })

  it("wakes from PDS7 by the interrupt of any GPIO and keeps the pins driven (BL616 RM 0.98 §24.3.4)", () => {
    const m = idleChip()
    put(m, PIN + 4 * 27, (11 << 8) | (1 << 6) | (1 << 24))
    put(m, PIN + 4 * 14, (11 << 8) | 1 | (9 << 16))
    sleep(m, 7, GLB_PINS)
    run(m, 1e-3)
    expect([m.powerMode, levelOf(m, 27)]).toEqual(["pds7", "high"])
    drivePin(m, 14, true)
    run(m, 2e-3)
    expect([m.powerMode, levelOf(m, 27)]).toEqual(["run", "high"])
  })

  it("loses the RAM and the pins in PDS15 unless they are told to keep (BL616 RM 0.98 §24.3.3; SDK bl616_pm.c)", () => {
    for (const keeps of [true, false]) {
      const m = idleChip()
      put(m, OCRAM, 0x12345678)
      put(m, PIN + 4 * 27, (11 << 8) | (1 << 6) | (1 << 24))
      put(m, RAM_KEPT, keeps ? 0xfffff : 0)
      put(m, PDS_KEEP, keeps ? 7 << 16 : 0)
      put(m, PDS_INT, TIMER)
      put(m, PDS_CTL4, DOMAINS[15])
      put(m, PDS_TIME, 100)
      put(m, PDS_CTL, POWER_OFF | 1 | (keeps ? 1 << 31 : 0))
      expect(levelOf(m, 27), `keeps ${keeps}`).toBe(keeps ? "high" : null)
      run(m, 0.02)
      expect(word(m, OCRAM), `keeps ${keeps}`).toBe(keeps ? 0x12345678 : 0)
    }
  })

  it("hibernates down to its three currents and wakes as from a reset (BL616 RM 0.98, tables 24.1 to 24.3)", () => {
    for (const [level, microamps, ramKept, rtcWakes] of [[0, 3.1, true, true], [1, 2.7, false, true], [2, 2.1, false, false]] as const) {
      const core = idleCore()
      const m = core.mcu
      put(m, HBN_RAM + 64, 0xcafe)
      put(m, KEPT_WORD, 0xbeef)
      put(m, HBN_GLB, word(m, HBN_GLB) | (1 << 13))
      put(m, PAD_CONTROL, (1 << 20) | 1)
      drivePin(m, 16, false)
      put(m, HBN_MODE, 1 | (0xe << 4))
      alarmIn(m, 3277)
      hibernate(m, level)
      run(m, 0.05)
      expect(core.status().power.current * 1e6, `HBN${level}`).toBeCloseTo(microamps, 6)
      run(m, 0.07)
      expect(m.powerMode === "run" || m.powerMode === "wait", `HBN${level} after the alarm`).toBe(rtcWakes)
      drivePin(m, 16, true)
      run(m, 0.02)
      expect(core.status().lastReset, `HBN${level}`).toBe("wake from hibernation")
      expect([word(m, HBN_RAM + 64), word(m, KEPT_WORD), word(m, HBN_STATUS)], `HBN${level}`).toEqual([ramKept ? 0xcafe : 0, 0xbeef, rtcWakes ? (1 << 16) | 1 : 1])
    }
  })

  it("tells a program why it started and when to give way to a low supply (BL616 RM 0.98 §24.4.2; SDK bl616_hbn.c)", () => {
    const core = idleCore()
    const m = core.mcu
    const events = () => (word(m, HBN_GLB) >> 7) & 31
    expect(events(), "power on").toBe(1 << 1)
    put(m, HBN_GLB, word(m, HBN_GLB) | (1 << 13))
    put(m, BROWN_OUT, (1 << 4) | (7 << 1))
    put(m, HBN_MODE, (1 << 18) | 0xf0)
    core.setSupply(2.41)
    expect([word(m, BROWN_OUT) & 32, asks(m, IRQ.ANALOG)], "above 2.40 V").toEqual([0, false])
    core.setSupply(2.39)
    expect([word(m, BROWN_OUT) & 32, asks(m, IRQ.ANALOG)], "below 2.40 V").toEqual([32, true])
    core.setSupply(2.44)
    expect(word(m, BROWN_OUT) & 32, "within the 50 mV of hysteresis").toBe(32)
    core.setSupply(2.46)
    expect(word(m, BROWN_OUT) & 32, "above 2.45 V").toBe(0)
    put(m, OCRAM, 0x55aa)
    put(m, BROWN_OUT, (1 << 4) | (7 << 1) | 1)
    core.setSupply(2.3)
    run(m, 0.01)
    expect([core.status().lastReset, events(), word(m, BROWN_OUT), word(m, OCRAM)]).toEqual(["brown-out", 1 << 4, 0x0a, 0x55aa])
    core.reset({ supplyKept: true })
    core.runUntil(0.01)
    expect([core.status().lastReset, events()]).toEqual(["CHIP_EN pin", 1 << 3])
  })

  it("compares a pin with a share of the supply, asleep too (BL616 RM 0.98 §24.3.5; SDK bflb_acomp.h)", () => {
    const core = idleCore()
    const m = core.mcu
    const GPIO3 = 3, SUPPLY = 11, HALF = 1 << 4
    core.setAnalog({ port: 0, pin: 3 }, 1.6)
    put(m, COMPARATOR, 1 | (HALF << 12) | (SUPPLY << 18) | (GPIO3 << 22))
    put(m, HBN_MODE, (1 << 20) | 0xf0)
    run(m, 1e-3)
    expect(word(m, COMPARED) & (1 << 19)).toBe(0)
    hibernate(m, 0)
    run(m, 1e-3)
    expect(core.status().power.current * 1e6, "3.1 µA and 7 µA for the comparator").toBeCloseTo(10.1, 6)
    core.setAnalog({ port: 0, pin: 3 }, 1.7)
    run(m, 0.02)
    expect([core.status().lastReset, word(m, HBN_STATUS), word(m, COMPARED) & (1 << 19)]).toEqual(["wake from hibernation", 1 << 20, 1 << 19])
    put(m, HBN_CLEAR, -1)
    expect(word(m, HBN_STATUS)).toBe(0)
  })

  it("runs a program that sleeps in PDS15 until the RTC and in HBN0 until GPIO16 (firmware/m0s/power)", () => {
    const m = dockProgram("m0s_power")
    const printed = consoleOf(m)
    drivePin(m, 16, false)
    run(m, 0.1)
    expect(m.powerMode).toBe("pds15")
    run(m, 0.3)
    expect(m.powerMode).toBe("hbn0")
    drivePin(m, 16, true)
    run(m, 0.1)
    const lines = printed().split("\r\n").filter((l) => /^(stage|OCRAM|HBN RAM)/.test(l))
    expect(lines).toEqual(["stage 0 irq 00000000", "stage 1 irq 00010000", "OCRAM 600dcafe", "stage 2 irq 00000001", "HBN RAM 00005afe"])
  })
})
