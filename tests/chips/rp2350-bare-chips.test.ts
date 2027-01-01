import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import { partKey } from "@/schematic/types"
import { minimalCircuit, RP2350_FLASH as FLASH, RP2350_PARTS as PARTS, RP2350_WIRES as COMMON } from "../lib/bare-chip"

/** RP2350 datasheet, tables 1674 to 1679, the QFN-60 column. */
const QFN60: Record<string, number> = {
  GPIO0: 2, GPIO1: 3, GPIO2: 4, GPIO3: 5, GPIO4: 7, GPIO5: 8, GPIO6: 9, GPIO7: 10, GPIO8: 12, GPIO9: 13, GPIO10: 14, GPIO11: 15, GPIO12: 16, GPIO13: 17, GPIO14: 18,
  GPIO15: 19, GPIO16: 27, GPIO17: 28, GPIO18: 29, GPIO19: 31, GPIO20: 32, GPIO21: 33, GPIO22: 34, GPIO23: 35, GPIO24: 36, GPIO25: 37, GPIO26: 40, GPIO27: 41, GPIO28: 42, GPIO29: 43,
  QSPI_SD3: 55, QSPI_SCLK: 56, QSPI_SD0: 57, QSPI_SD2: 58, QSPI_SD1: 59, QSPI_SS: 60, XIN: 21, XOUT: 22, RUN: 26, SWCLK: 24, SWDIO: 25, USB_DP: 52, USB_DM: 51,
  DVDD: 6, IOVDD: 1, QSPI_IOVDD: 54, USB_OTP_VDD: 53, ADC_AVDD: 44, VREG_AVDD: 46, VREG_PGND: 47, VREG_LX: 48, VREG_VIN: 49, VREG_FB: 50, GND: 61,
}

const outside = (image?: string | Uint8Array, flash = "w25q128jv") => minimalCircuit("rp2350a", "pico2", { ...PARTS, U3: [flash] }, [...COMMON, ...FLASH], image)
const inside = (image?: string | Uint8Array) => minimalCircuit("rp2354a", "pico2", PARTS, COMMON, image)

type Bench = ReturnType<ReturnType<typeof outside>>
const RUN_SECONDS = 0.7
/** Runs it, and how many times GPIO25 changed: the SDK's blink turns it every 250 ms. */
function blinks(b: Bench, seconds = RUN_SECONDS) {
  let turns = 0
  let last = false
  b.start()
  b.run(seconds, () => {
    const high = b.volts("GPIO25") > 1.65
    if (high !== last) turns++
    last = high
  })
  return turns
}

describe("rp2350a and rp2354a, the bare chips", () => {
  it("bring out every pad of the QFN-60 package at its number (RP2350 datasheet, 14.8.2.2)", () => {
    for (const id of ["rp2350a", "rp2354a"]) expect.soft(Object.fromEntries(getDef(id)!.pins.map((p) => [p.id, p.connectorPin])), id).toEqual(QFN60)
  })

  it("run an unmodified SDK program in the maker's minimal circuit, their core at 1.1 V", () => {
    for (const [name, make] of [["RP2350A", outside("blink.bin")], ["RP2354A", inside("blink.bin")]] as const) {
      const b = make()
      expect.soft(blinks(b), name).toBeGreaterThanOrEqual(2)
      expect.soft(b.volts("DVDD"), name).toBeNear(1.1, 0.033)
      expect.soft(b.mcu().sysclk, name).toBe(150e6)
      expect.soft(b.problems(), name).toEqual([])
      expect.soft(b.loop.snapshot()!.damage, name).toEqual({})
    }
  })

  it("stand still without one of the parts, and say which", () => {
    const cases: [string, string[], RegExp][] = [
      ["no coil", ["L1.1"], /no coil between VREG_LX and DVDD/],
      ["no feedback", ["U.VREG_FB"], /VREG_FB is not on DVDD/],
      ["no analog supply", ["R3.1"], /VREG_AVDD has no supply/],
      ["no fuse supply", ["U.USB_OTP_VDD"], /USB_OTP_VDD has no supply/],
      ["no pin supply", ["U.IOVDD"], /IOVDD has no supply/],
      ["no flash", FLASH.map(([from]) => from), /no flash to run a program from/],
      ["no flash clock", ["U3.CLK"], /flash U1 does not answer/],
      ["no flash supply", ["U3.VCC"], /flash U1 has no supply/],
      ["no crystal", ["X1.1"], /there is no crystal/],
    ]
    for (const [what, without, says] of cases) {
      const b = outside("blink.bin")(without)
      expect.soft(blinks(b, 0.3), what).toBe(0)
      expect.soft(b.problems().join("\n"), what).toMatch(says)
    }
  })

  it("do not start with VREG_LX tied to DVDD, and burn with 3.3 V on DVDD (RP2350 datasheet, table 1680: 1.21 V)", () => {
    const tied = outside("blink.bin")(["L1.1", "L1.2"], [["U.VREG_LX", "U.DVDD"]])
    expect.soft(blinks(tied)).toBe(0)
    expect.soft(tied.problems().join()).toMatch(/VREG_LX is wired straight to DVDD/)
    const burnt = outside("blink.bin")([], [["U.DVDD", "3V3"]])
    expect.soft(blinks(burnt)).toBe(0)
    expect.soft(burnt.loop.snapshot()!.damage[burnt.board.id]?.fatal).toBe(true)
  })

  it("run on an outside 1.1 V with VREG_FB at ground and no coil (RP2350 datasheet, figure 24)", () => {
    const make = minimalCircuit("rp2350a", "pico2", { ...PARTS, G2: ["dc-source", { value: "1.1 V" }] }, [...COMMON, ...FLASH], "blink.bin")
    const b = make(["L1.1", "L1.2", "U.VREG_FB"], [["U.VREG_FB", "GND"], ["G2.+", "U.DVDD"], ["G2.-", "GND"]])
    expect(blinks(b)).toBeGreaterThanOrEqual(2)
  })

  it("wait for an upload while QSPI_SS is held low at power-up, as the BOOTSEL button does", () => {
    for (const make of [outside("blink.bin"), inside("blink.bin")]) {
      const b = make()
      b.doc.parts[partKey(b.part("SW1").id, "SW")] = { pressed: true }
      expect.soft(blinks(b)).toBe(0)
      expect.soft(b.mcu().waiting?.state).toBe("USB boot")
    }
  })

  it("lose their flash to 5 V on its supply (W25Q128JV datasheet, 9.1: 4.6 V)", () => {
    const b = minimalCircuit("rp2350a", "pico2", { ...PARTS, G2: ["dc-source", { value: "5 V" }] }, [...COMMON, ...FLASH], "blink.bin")(["U3.VCC"], [["U3.VCC", "G2.+"], ["G2.-", "GND"]])
    expect.soft(blinks(b, 0.3)).toBe(0)
    expect.soft(b.loop.snapshot()!.damage[b.part("U3").id]?.fatal).toBe(true)
  })

  it("refuse a program larger than the flash on the pins", () => {
    const image = new Uint8Array(0x200000 + 4096)
    const b = outside(image, "w25q16jv")()
    blinks(b, 0.1)
    expect.soft(b.mcu().faults.join()).toMatch(/2\.0 MB, and the flash on the QSPI pins has 2/)
  })
})
