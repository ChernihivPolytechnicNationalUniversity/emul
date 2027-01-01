import { describe, expect, it } from "vitest"
import { STM32F746IG, STM32F767ZI, STM32L476RG, type ChipProfile } from "@/mcu/chip"
import { I2c, I2C_SPECS } from "@/mcu/periph/i2c"
import { i2cClock } from "../lib/i2c-block"

const R = { CR1: 0x00, CR2: 0x04, TIMINGR: 0x10 }
const PE = 1
const ANFOFF = 1 << 12
const digitalFilter = (periods: number) => periods << 8
const START_WITH_AUTOEND = (1 << 25) | (1 << 13)
const HALF_A_PERIOD = 0.5
const MIDDLE_OF_TWO_TO_THREE_PERIODS = 2.5

function sclPeriods(chip: ChipProfile, kernelHz: number, timingr: number, cr1 = 0) {
  const i2c = new I2c(I2C_SPECS[0], chip.i2c, true, chip.i2cAnalogFilterSeconds)
  i2c.setClock(kernelHz, kernelHz)
  const { now, run } = i2cClock(i2c, kernelHz, 1)
  const edges: { at: number; high: boolean }[] = []
  i2c.onOut = (line, high) => {
    if (line === "SCL" && edges.at(-1)?.high !== high) edges.push({ at: now(), high })
    i2c.pinEdge(line, high)
  }
  i2c.write(R.TIMINGR, timingr, 4)
  i2c.write(R.CR1, cr1 | PE, 4)
  i2c.write(R.CR2, (0x50 << 1) | START_WITH_AUTOEND, 4)
  run(200e-6)
  const falls = edges.filter((e) => !e.high).map((e) => e.at)
  const rises = edges.filter((e) => e.high).map((e) => e.at).filter((at) => at > falls[0]!)
  return { cr1: i2c.read(R.CR1, 4), low: rises[3]! - falls[3]!, high: falls[4]! - rises[3]!, period: rises[4]! - rises[3]! }
}

describe("I2C v2 SCL synchronisation, tSYNC1 and tSYNC2 (RM0351 Rev 11 p. 1278)", () => {
  const LAB = { kernelHz: 4e6, timingr: (11 << 8) | 23 }

  it("clocks the 24C02 lab, 9 µs by TIMINGR alone, between 91 and 99 kHz on the L476", () => {
    const { period } = sclPeriods(STM32L476RG, LAB.kernelHz, LAB.timingr)
    expect.soft(1 / period, "the filter at 50 to 260 ns (DS10198 Rev 11 Table 95) and two to three periods").toBeGreaterThan(1 / (9e-6 + 2 * (260e-9 + 3 / LAB.kernelHz)))
    expect.soft(1 / period).toBeLessThan(1 / (9e-6 + 2 * (50e-9 + 2 / LAB.kernelHz)))
    expect.soft(period, "whole I2CCLK periods: 24 + 12, and three to see each edge").toBeNear((24 + 12 + 2 * 3) / LAB.kernelHz, 1e-12)
  })

  it.each([
    ["L476", STM32L476RG, 80e6, (50e-9 + 260e-9) / 2],
    ["F746", STM32F746IG, 54e6, (50e-9 + 150e-9) / 2],
    ["F767 (DS11532 pp. 109, 174)", STM32F767ZI, 54e6, (50e-9 + 70e-9) / 2],
  ] as const)("adds analog and digital filters and synchronisation to both halves on %s", (_, chip, kernelHz, analog) => {
    const period = 1 / kernelHz
    const timingr = (1 << 28) | (99 << 8) | 149
    const low = 150 * 2 * period
    const high = 100 * 2 * period
    for (const [what, cr1, filter] of [
      ["as after a reset", 0, analog],
      ["ANFOFF", ANFOFF, 0],
      ["DNF = 15", digitalFilter(15), analog + 15 * period],
      ["ANFOFF, DNF = 4", ANFOFF | digitalFilter(4), 4 * period],
    ] as const) {
      const sync = filter + MIDDLE_OF_TWO_TO_THREE_PERIODS * period
      const got = sclPeriods(chip, kernelHz, timingr, cr1)
      expect.soft(got.cr1, `${what}: START and STOP leave DNF alone, RM0351 p. 1308`).toBe(cr1 | PE)
      expect.soft(got.low, `${what}: low`).toBeNear(low + sync, HALF_A_PERIOD * period + 1e-12)
      expect.soft(got.high, `${what}: high`).toBeNear(high + sync, HALF_A_PERIOD * period + 1e-12)
    }
  })
})
