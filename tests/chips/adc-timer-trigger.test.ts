import { beforeAll, describe, expect, it } from "vitest"
import { pinKey } from "@/schematic/types"
import type { Snapshot } from "@/sim/loop"
import { BENCH_SINGLE_READING_SPREAD_LSB } from "../lib/adc-bench"
import { open746 } from "../lib/open746"

const ELF = "adc-f767-exemplar.elf"
const TRIGGER_HZ = 96e6 / (95 + 1) / (499 + 1)
const RUN_SECONDS = 0.1
const SETTLED_MS = 20
const SAMPLES = 32
const NINE_BITS = 8
const TRUNCATIONS = 2
const NOISE_OF_A_MEAN = 0.5
const FULL = 4095
const PA3 = "P19-3"
const PA4 = "P19-4"
const RAIL = "CN2-4"
const GROUND = "CN2-6"

describe("ADC1 on TIM5 TRGO at 2 kHz, Open746I-C", () => {
  let snap: Snapshot
  let boardId = ""
  let words: number[] = []
  let halfway: number[] = []

  beforeAll(async () => {
    const board = open746(ELF, (u, b) => {
      const divider = (pad: string, top: string, bottom: string, y: number) => {
        const upper = b.place("resistor", 90, y, { value: top })
        const lower = b.place("resistor", 90, y + 4, { value: bottom })
        b.wire(u, RAIL, upper, "1")
        b.wire(upper, "2", u, pad)
        b.wire(u, pad, lower, "1")
        b.wire(lower, "2", u, GROUND)
      }
      divider(PA3, "10 kΩ", "10 kΩ", 4)
      divider(PA4, "10 kΩ", "20 kΩ", 12)
    })
    boardId = board.u.id
    await board.started()
    const read = () => board.words(board.address("exemplar"), 7)
    board.run(SETTLED_MS, 5)
    halfway = await read()
    snap = board.run(RUN_SECONDS * 1000, 5)
    words = await read()
  })

  type Field = "flag" | "conversions" | "timerEvents" | "vrefint" | "averages" | "meanIn3" | "meanIn4"
  const FIELDS: Field[] = ["flag", "conversions", "timerEvents", "vrefint", "averages", "meanIn3", "meanIn4"]
  const field = (name: Field) => words[FIELDS.indexOf(name)]
  const gained = (name: Field) => field(name) - halfway[FIELDS.indexOf(name)]

  it("runs at 96 MHz with nothing unmodelled", () => {
    const mcu = snap.mcus[boardId]
    expect(mcu?.running).toBe(true)
    expect(mcu?.sysclk).toBe(96e6)
    expect(mcu?.unmodelled).toEqual([])
  })

  it("converts the regular group once on every TRGO (EXTSEL 0100 = TIM5_TRGO on the F7)", () => {
    expect(gained("timerEvents"), "TIM5 CC1 events in 0.1 s").toBeNear(TRIGGER_HZ * RUN_SECONDS, 1)
    expect(gained("conversions"), "regular conversions in the same 0.1 s").toBeNear(gained("timerEvents"), 1)
  })

  it("converts the injected pair on the same TRGO (JEXTSEL 1100): IN3 and IN4 read their dividers", () => {
    const rail = snap.pinVoltage[pinKey(boardId, RAIL)]
    const nine = (pad: string) => ((snap.pinVoltage[pinKey(boardId, pad)] / rail) * FULL) / NINE_BITS
    expect(gained("averages"), "32-pair rounds averaged in 0.1 s").toBeGreaterThanOrEqual(Math.floor((TRIGGER_HZ * RUN_SECONDS) / (2 * SAMPLES)) - 1)
    for (const [name, pad] of [
      ["meanIn3", PA3],
      ["meanIn4", PA4],
    ] as const) {
      expect(field(name), `${pad}: at most the >> 3 and the / 32 truncations below the divider's 9-bit code`).toBeGreaterThan(nine(pad) - TRUNCATIONS)
      expect(field(name), `${pad}: and not above it`).toBeLessThanOrEqual(nine(pad) + NOISE_OF_A_MEAN)
    }
  })

  it("reads VREFINT at the factory calibration within one reading's noise", () => {
    expect(field("vrefint")).toBeNear(1499, BENCH_SINGLE_READING_SPREAD_LSB)
  })
})
