import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import { BL616_LAMP as LAMP, BL616_LAMP_WIRES as LAMP_WIRES, BL616_PARTS as PARTS, BL616_WIRES as WIRES, minimalCircuit } from "../lib/bare-chip"

/** BL616 datasheet 2.5, figure 3.1; pin 41 is the pad under the chip (M0S schematic 1.0). */
const QFN40: Record<string, number> = {
  ANT: 1, AVDD33_RF1: 2, AVDD33_RF2: 3, GPIO0: 4, GPIO1: 5, GPIO2: 6, GPIO3: 7, VDDIO1: 8, GPIO10: 9, GPIO11: 10, GPIO12: 11, GPIO13: 12, GPIO14: 13, GPIO15: 14, GPIO16: 15, GPIO17: 16, CHIP_EN: 17,
  AVDD33_AON: 18, VDD18_FLASH: 19, PVDD33_DCDC: 20, SW_DCDC: 21, DCDC_OUT: 22, DVDD11: 23, VDDIO_USB: 24, USB_DP: 25, USB_DM: 26, GPIO20: 27, GPIO21: 28, GPIO22: 29, VDDIO2: 30, GPIO27: 31, GPIO28: 32,
  GPIO29: 33, GPIO30: 34, XTAL_IN: 35, XTAL_OUT: 36, AVDD33_RF3: 37, AVDD18_RF: 38, AVDD15_RF2: 39, AVDD15_RF1: 40, GND: 41,
}
/** Sipeed M0S schematic 1.0: the numbers of its KiCad footprint. */
const M0S: Record<string, number> = {
  GND: 1, "3V3": 2, CHIP_EN: 3, GPIO10: 4, GPIO11: 5, GPIO12: 6, GPIO13: 7, GPIO14: 8, GPIO15: 9, GPIO16: 10, GPIO17: 11, USB_DP: 12, USB_DM: 13, GPIO20: 14, GPIO21: 15, GPIO22: 16,
  GPIO27: 17, GPIO28: 18, GPIO29: 19, GPIO30: 20, GPIO0: 21, GPIO1: 22, GPIO2: 23, GPIO3: 24, ANT: 26,
}

const chip = (image?: string) => minimalCircuit("bl616", "m0s", PARTS, WIRES, image)
const module = (image?: string) => minimalCircuit("m0s", "m0s", LAMP, [["U.3V3", "3V3"], ["U.GND", "GND"], ...LAMP_WIRES], image)

type Bench = ReturnType<ReturnType<typeof chip>>
/** Whether GPIO27 has changed within the time: Sipeed's blink turns it every 250 or 750 ms. */
function blinks(b: Bench, seconds: number) {
  let turns = 0
  let last: boolean | null = null
  b.start()
  b.run(0.1)
  for (const end = b.loop.snapshot()!.time + seconds; !turns && b.loop.snapshot()!.time < end; )
    b.run(0.02, () => {
      const low = b.volts("GPIO27") < 1
      if (last !== null && low !== last) turns++
      last = low
    })
  return turns
}

describe("bl616 and the m0s module, bare", () => {
  it("bring out every pad at its number, all but the module's second ground", () => {
    for (const [id, pads] of [["bl616", QFN40], ["m0s", M0S]] as const) expect.soft(Object.fromEntries(getDef(id)!.pins.map((p) => [p.id, p.connectorPin])), id).toEqual(pads)
  })

  it.each([["BL616", chip], ["M0S", module]] as const)("run an unmodified program in the maker's circuit: %s", (_, make) => {
    const b = make("m0s_blink.bin")()
    expect.soft(blinks(b, 0.8)).toBe(1)
    expect.soft(b.problems()).toEqual([])
    expect.soft(b.loop.snapshot()!.damage).toEqual({})
  })

  it("make 1.8 V behind the coil and 1.1 V for the core (BL616 datasheet, figure 3.3)", () => {
    const b = chip("m0s_blink.bin")()
    b.start()
    b.run(0.2)
    expect.soft(b.volts("DCDC_OUT")).toBeNear(1.8, 0.09)
    expect.soft(b.volts("DVDD11")).toBeNear(1.1, 0.055)
    expect.soft(b.volts("VDD18_FLASH")).toBeNear(1.8, 0.09)
    expect.soft(b.volts("AVDD15_RF1")).toBeNear(1.5, 0.075)
  })

  it("stand still without one of the parts, and say which", () => {
    const cases: [string, string[], RegExp][] = [
      ["no coil", ["L1.1"], /no coil between SW_DCDC and DCDC_OUT/],
      ["no crystal", ["Y1.1"], /there is no crystal/],
      ["no always-on supply", ["U.AVDD33_AON"], /AVDD33_AON has no supply/],
      ["no crystal supply", ["U.AVDD33_RF3"], /AVDD33_RF3 has no supply/],
      ["CHIP_EN open", ["R2.1"], /held in reset/],
    ]
    for (const [what, without, says] of cases) {
      const b = chip("m0s_blink.bin")(without)
      expect.soft(blinks(b, 0.3), what).toBe(0)
      expect.soft(b.mcu().instructions, what).toBe(0)
      expect.soft(b.problems().join("\n"), what).toMatch(says)
    }
  })

  it("name a supply that is missing though the core runs", () => {
    const b = chip("m0s_blink.bin")(["U.AVDD33_RF1"])
    b.start()
    b.run(0.2)
    expect.soft(b.mcu().instructions).toBeGreaterThan(0)
    expect.soft(b.problems().join()).toMatch(/AVDD33_RF1 has only 0\.00 V/)
  })

  it("wait for an upload with GPIO2 high at reset (BL616 datasheet, figure 7.1)", () => {
    const pulled = { R4: ["resistor", { value: "33 kΩ" }] } as const
    const b = minimalCircuit("bl616", "m0s", { ...PARTS, ...pulled }, WIRES, "m0s_blink.bin")(["R4.2"], [["R4.2", "3V3"]])
    const m = minimalCircuit("m0s", "m0s", { ...LAMP, R1: ["resistor", { value: "1 kΩ" }] }, [["U.3V3", "3V3"], ["U.GND", "GND"], ["R1.1", "U.GPIO2"], ["R1.2", "3V3"], ...LAMP_WIRES], "m0s_blink.bin")()
    for (const bench of [b, m]) {
      expect.soft(blinks(bench, 0.4)).toBe(0)
      expect.soft(bench.mcu().labels?.power).toMatch(/waiting for an upload/)
    }
  })

  it("burn past 3.63 V (BL616 datasheet, table 5.1)", () => {
    const b = minimalCircuit("m0s", "m0s", { ...LAMP, G2: ["dc-source", { value: "4 V" }] }, [["G2.+", "U.3V3"], ["G2.-", "GND"], ["U.GND", "GND"]], "m0s_blink.bin")()
    b.start()
    b.run(0.1)
    expect(b.loop.snapshot()!.damage[b.board.id]?.fatal).toBe(true)
  })
})
