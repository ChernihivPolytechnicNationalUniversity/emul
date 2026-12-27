/** @module-tag needs-stm32 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import type { PlacedObject } from "@/schematic/types"
import type { EepromSnapshot } from "@/sim/digital"
import { FIRMWARE } from "../lib/firmware"
import { nucleoL476 } from "../lib/nucleo-l476rg"

type Circuit = ReturnType<typeof builder>

const VDDA = 3.3
const FULL_SCALE = 4095
const WIPER = 0.3

function bench(program: string, probes: Record<string, string> = {}, around: (circuit: Circuit, board: PlacedObject) => void = () => {}) {
  const elf = join(FIRMWARE, "stm32", "build", `l476-${program}.elf`)
  if (!existsSync(elf)) throw new Error(`${elf} is missing — build it with \`pnpm firmware-stm32\``)
  const circuit = builder(GRID)
  const board = circuit.place("nucleo-l476rg", 0, 0)
  around(circuit, board)
  return nucleoL476(circuit.doc, board, readFileSync(elf), probes)
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!

describe("HAL programs on the Nucleo-L476RG, built by the build service's own code, read on the ST-LINK's COM port", () => {
  it("finds no HSE (UM1724 Rev 17 7.9.1), starts X2 in 2 s (DS10198 Rev 11 Table 58) and runs 80 MHz off HSI16 (RM0351 Rev 11 6.4.4)", () => {
    const b = bench("clocks", { TX: "VCP-TX" })
    b.run(2.3)
    expect(b.lines().slice(0, 4)).toEqual([
      "HSE status 3 after 101 ms",
      "LSE status 0 after 2000 ms",
      "SYSCLK 80000000 HCLK 80000000 PCLK1 80000000 PCLK2 80000000",
      "USART2 BRR 694",
    ])
    expect.soft(b.mcu()).toMatchObject({ sysclk: 16e6 * 10 / 2, clock: { source: "PLL", pllSource: "HSI", hse: null }, unmodelled: [] })

    const { times, count } = b.edges("TX")
    const bit = 694 / 80e6
    const inFrame = Array.from({ length: count - 1 }, (_, i) => times[i + 1]! - times[i]!).filter((gap) => gap < 9.5 * bit)
    const bits = inFrame.reduce((sum, gap) => sum + Math.round(gap / bit), 0)
    const seconds = inFrame.reduce((sum, gap) => sum + gap, 0)
    expect.soft(bits, "bits on the line").toBeGreaterThan(500)
    expect.soft(bits / seconds, "baud on the line: fCK / BRR, RM0351 40.5.4").toBeNearRel(80e6 / 694, 5e-4)
  })

  it("counts B1's falling edge on PC13 in EXTI15_10 from Sleep and toggles LD2 on PA5 (UM1724 Rev 17 7.6, 7.7)", () => {
    const b = bench("button", { PC13: "CN7-23" })
    b.run(0.2)
    expect.soft(b.lit("LD2"), "before the first press").toBe(false)
    for (const lit of [true, false, true]) {
      b.press()
      expect.soft(b.lit("LD2"), "after a press").toBe(lit)
    }
    expect.soft(b.lines()).toEqual(["press 1", "press 2", "press 3", ""])
    expect.soft(b.mcu().unmodelled).toEqual([])
  })

  it("converts A0 and VREFINT 100 times a second on TIM6's trigger into DMA1 channel 1 and sets D6's PWM by it", () => {
    const b = bench("analog", { D6: "CN9-7" }, ({ place, wire }, board) => {
      const pot = place("potentiometer", -14, 27, { value: "10 kΩ", pos: String(WIPER), power: "0.25" })
      wire(pot, "1", board, "CN6-4")
      wire(pot, "W", board, "CN8-1")
      wire(pot, "2", board, "CN6-6")
    })
    b.run(1.1)
    const reports = b.lines().slice(0, 4).map((line) => /^(\d+) ms: (\d+) sequences, A0 (\d+), VREFINT (\d+), VDDA (\d+) mV$/.exec(line)!.slice(1).map(Number))
    const [ms, sequences, a0, vrefint, vdda] = reports.at(-1)!
    const volts = VDDA * (1 - WIPER)
    expect.soft(ms! - reports[0]![0]!, "ms between the first report and the last").toBe(750)
    expect.soft(sequences! - reports[0]![1]!, "sequences in 750 ms at 80 MHz / 8000 / 100").toBeNear(75, 1)
    expect.soft(a0, "A0, the wiper at 2.31 V of 3.3 V").toBeNear((volts / VDDA) * FULL_SCALE, 2)
    expect.soft((vrefint! / FULL_SCALE) * VDDA, "VREFINT, DS10198 Rev 11 Table 26: at least 1.182 V").toBeGreaterThanOrEqual(1.182)
    expect.soft((vrefint! / FULL_SCALE) * VDDA, "VREFINT, DS10198 Rev 11 Table 26: at most 1.232 V").toBeLessThanOrEqual(1.232)
    expect.soft(vdda, "VDDA from VREFINT_CAL, 3.0 V x CAL / VREFINT (RM0351 Rev 11 18.4.34)").toBeNear(VDDA * 1000, 5)

    const pwm = b.pulses("D6").slice(-200)
    expect.soft(median(pwm.map((p) => p.period)), "TIM2 period, 80 MHz / 80 / 1000").toBeNearRel(1e-3, 1e-5)
    expect.soft(median(pwm.map((p) => p.high)) / 1e-3, "duty, a step of 1/1000").toBeNear(volts / VDDA, 1.1e-3)
    expect.soft(b.mcu().unmodelled).toEqual([])
  })

  it("writes a 24C02 on I2C1, waits out its write cycle and reads it back over DMA2 channel 6, SCL as TIMINGR sets it (RM0351 Rev 11 39.4.9)", () => {
    let memory = ""
    const b = bench("eeprom", { SCL: "CN5-10" }, ({ place, wire }, board) => {
      const chip = place("eeprom-24c", 60, 17, { value: "24C02" })
      memory = chip.id
      for (const [line, pin, y] of [["SCL", "CN5-10", 12], ["SDA", "CN5-9", 14]] as const) {
        const pullUp = place("resistor", 50, y, { value: "4.7 kΩ", power: "0.25" })
        wire(pullUp, "1", board, "CN6-4")
        wire(pullUp, "2", chip, line)
        wire(board, pin, chip, line)
      }
      wire(chip, "VCC", board, "CN6-4")
      for (const pin of ["GND", "A0", "A1", "A2", "WP"]) wire(chip, pin, board, "CN6-6")
    })
    b.run(0.1)
    expect.soft(b.lines()[0], "HAL_OK twice, the second after the 5 ms write cycle").toMatch(/^write 0, ready 0 after [56] ms$/)
    expect.soft(b.lines()[1]).toBe('read "L476 HAL"')
    const { bytes } = b.snapshot().digital[memory] as EepromSnapshot
    expect.soft(String.fromCharCode(...bytes.slice(0x20, 0x28)), "the chip's own bytes at 0x20").toBe("L476 HAL")

    const kernel = 1 / 80e6
    const tick = 2 * kernel
    const low = (0xec + 1) * tick
    const high = (0x9c + 1) * tick
    const sync = (50e-9 + 260e-9) / 2 + 2.5 * kernel
    const clocks = b.pulses("SCL").filter((p) => p.period < 1.5 * (low + high))
    expect.soft(clocks.length, "clocks inside transfers").toBeGreaterThan(300)
    expect.soft(median(clocks.map((p) => p.high)), "SCL high").toBeNear(high + sync, 2 * kernel)
    expect.soft(median(clocks.map((p) => p.low)), "SCL low").toBeNear(low + sync, 2 * kernel)
  })
})
