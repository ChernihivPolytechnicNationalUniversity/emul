import { beforeAll, describe, expect, it } from "vitest"
import { STM32F446RE, STM32F746IG, STM32F767ZI } from "@/mcu/chip"
import { heldVolts, rainMaxOhms } from "@/mcu/periph/adc"
import { pinKey } from "@/schematic/types"
import type { Snapshot } from "@/sim/loop"
import { open746 } from "../lib/open746"

const HOLD = STM32F746IG.adc.sampleHold!
const PIN_FARADS = STM32F746IG.electrical.pinCapacitance
const ADC_HZ = 27e6
const SAMPLE_CYCLES = [3, 15, 28, 56, 84, 112, 144, 480]
const FULL = 4095
const QUARTER_LSB = 0.25
const POT_OHMS = 10e3
const SERIES_OHMS = 2e3
const WIPER = 0.5
const SOURCE_OHMS = POT_OHMS * WIPER * (1 - WIPER) + SERIES_OHMS
const SCANS = 256
const ODE_STEPS = 200000
const SETTLE_SCANS = 8
const NOISE_SD_LSB = Math.sqrt(0.7727 * 1.331 ** 2 + 0.2273 * 3.859 ** 2)
const MEAN_TOLERANCE_LSB = 3 * (NOISE_SD_LSB / Math.sqrt(SCANS - SETTLE_SCANS)) + 0.5
const window = (k: number) => (k - 0.5) / ADC_HZ

function integrate(previous: number, source: { volts: number; ohms: number; farads: number }, seconds: number) {
  let pad = source.volts
  let cap = previous
  const dt = seconds / ODE_STEPS
  for (let i = 0; i < ODE_STEPS; i++) {
    const fromSource = (source.volts - pad) / source.ohms
    const intoCap = (pad - cap) / HOLD.switchOhms
    pad += ((fromSource - intoCap) / source.farads) * dt
    cap += (intoCap / HOLD.farads) * dt
  }
  return cap
}

describe("STM32 ADC source impedance", () => {
  it.each([
    { chip: STM32F446RE, source: "DS10693 pp. 140–141", long: 50000 },
    { chip: STM32F746IG, source: "DS10916 Table 63", long: 451521 },
    { chip: STM32F446RE, source: "DS10693 pp. 140–144", long: 50000 },
    { chip: STM32F767ZI, source: "DS11532 pp. 164–165", long: 50000 },
  ])("limits $chip.name source resistance for 1/4 LSB at 27 MHz ($source)", ({ chip, long }) => {
    const hold = chip.adc.sampleHold!
    expect.soft(rainMaxOhms(3, 27e6, 12, hold), "three cycles cannot settle").toBeLessThan(0)
    expect.soft(rainMaxOhms(15, 27e6, 12, hold), "15 cycles").toBeNear(7835, 1)
    expect.soft(rainMaxOhms(480, 27e6, 12, hold), "480 cycles").toBeNear(long, 1)
  })
})

describe("STM32F746 sample-and-hold (DS10916 Table 63, Equation 1)", () => {
  it("settles a full-scale step to exactly 1/4 LSB at Equation 1's largest source", () => {
    const settling = SAMPLE_CYCLES.filter((k) => rainMaxOhms(k, ADC_HZ, 12, HOLD) > 0)
    expect(settling).toEqual([15, 28, 56, 84, 112, 144, 480])
    for (const k of settling) {
      const held = heldVolts(3.3, { volts: 0, ohms: rainMaxOhms(k, ADC_HZ, 12, HOLD), farads: 0 }, HOLD, window(k))
      expect.soft((held / 3.3) * (FULL + 1), `error in LSB, ${k} cycles`).toBeNear(QUARTER_LSB, 1e-9)
    }
  })

  it("charges as a numerical integration does, with the pad's own capacitance", () => {
    for (const [what, ohms, farads] of [
      ["the lab's pot and series resistor on a 5 pF pad", SOURCE_OHMS, PIN_FARADS],
      ["a 100 kΩ source on a 5 pF pad", 100e3, PIN_FARADS],
      ["a stiff source on a 100 pF pad", 10, 100e-12],
    ] as const) {
      const source = { volts: 1.2, ohms, farads }
      for (const k of [3, 15]) expect.soft(heldVolts(3.3, source, HOLD, window(k)), `${what}, ${k} cycles`).toBeNear(integrate(3.3, source, window(k)), 1e-5)
    }
  })

  it("shares charge with an open pad: both meet at their charge-weighted mean", () => {
    const held = heldVolts(3.3, { volts: 0, ohms: Infinity, farads: PIN_FARADS }, HOLD, window(480))
    expect(held).toBeNear((3.3 * HOLD.farads) / (HOLD.farads + PIN_FARADS), 1e-9)
  })
})

describe("STM32F746 sampling a 10 kΩ pot behind 2 kΩ after a 3.3 V channel", () => {
  let board: ReturnType<typeof open746>
  let snap: Snapshot
  let requests = 0
  async function scan(code: number) {
    const at = board.address("sample_hold")
    await board.write([[at, code], [at + 4, ++requests]])
    for (let tries = 0; tries < 100; tries++) {
      snap = board.run(1)
      const [done, ...pairs] = await board.words(at + 8, 1 + SCANS)
      if (done !== requests) continue
      const settled = pairs.slice(SETTLE_SCANS)
      return { reference: settled.map((w) => w & 0xffff), source: settled.map((w) => w >>> 16) }
    }
    throw new Error("the scan never finished")
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

  beforeAll(async () => {
    board = open746("adc-sample-hold.elf", (u, b) => {
      const pot = b.place("potentiometer", 90, 4, { value: "10 kΩ", pos: String(WIPER) })
      const series = b.place("resistor", 90, 12, { value: "2 kΩ" })
      b.wire(u, "CN2-4", pot, "1")
      b.wire(pot, "2", u, "CN2-6")
      b.wire(pot, "W", series, "1")
      b.wire(series, "2", u, "CN3-3")
      b.wire(u, "CN3-4", u, "CN2-4")
    })
    await board.started()
    board.run(5)
  })

  const expected = (k: number) => {
    const rail = snap.pinVoltage[pinKey(board.u.id, "CN2-4")]
    const wiper = snap.pinVoltage[pinKey(board.u.id, "CN3-3")]
    let reference = 0
    let source = 0
    for (let i = 0; i < SETTLE_SCANS * 4; i++) {
      reference = heldVolts(source, { volts: rail, ohms: 0, farads: PIN_FARADS }, HOLD, window(k))
      source = heldVolts(reference, { volts: wiper, ohms: SOURCE_OHMS, farads: PIN_FARADS }, HOLD, window(k))
    }
    return { wiperCode: (wiper / rail) * FULL, sourceCode: (source / rail) * FULL, referenceCode: (reference / rail) * FULL, railCode: FULL }
  }

  it("reads the wiper within the noise at 480 cycles", async () => {
    const codes = await scan(7)
    const want = expected(480)
    expect(codes.source).toHaveLength(SCANS - SETTLE_SCANS)
    expect(mean(codes.source), "A2 mean code").toBeNear(want.wiperCode, MEAN_TOLERANCE_LSB)
    expect(mean(codes.reference), "A3 mean code, clipped at full scale").toBeNear(FULL, MEAN_TOLERANCE_LSB + 2)
  })

  it("carries the 3.3 V of A3 into A2 at 3 cycles", async () => {
    const codes = await scan(0)
    const want = expected(3)
    expect(want.sourceCode - want.wiperCode, "predicted error, LSB").toBeGreaterThan(200)
    expect(mean(codes.source), "A2 mean code: the two-pole charge from A3's held voltage").toBeNear(want.sourceCode, MEAN_TOLERANCE_LSB)
    expect(mean(codes.reference), "A3 mean code: charged through R_ADC alone from A2's").toBeNear(want.referenceCode, MEAN_TOLERANCE_LSB)
  })

  it("reads the wiper again at 15 cycles, whose 7.8 kΩ is above the 4.5 kΩ source", async () => {
    const codes = await scan(1)
    expect(mean(codes.source), "A2 mean code").toBeNear(expected(15).wiperCode, MEAN_TOLERANCE_LSB)
  })
})
