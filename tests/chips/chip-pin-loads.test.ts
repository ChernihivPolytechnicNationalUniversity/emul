import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import { boardBench } from "../lib/board-bench"
import { avrScript, registerScript } from "../lib/register-script"

const through = (b: ReturnType<typeof boardBench>, volts: string, ohms: string, pin: string) => {
  const source = b.place("supply", -30, 0, { value: "SRC", voltage: volts })
  const r = b.place("resistor", -20, 0, { value: ohms })
  b.wire(source, "V", r, "1")
  b.wire(r, "2", b.board, pin)
}
const ground = (b: ReturnType<typeof boardBench>, pin: string) => b.wire(b.board, pin, b.place("ground", -20, 20), "GND")
const powered = (b: ReturnType<typeof boardBench>, volts: string, pins: string[]) => {
  const rail = b.place("supply", -30, -10, { value: "VDD", voltage: volts })
  for (const pin of pins) b.wire(rail, "V", b.board, pin)
}
const ran = (b: ReturnType<typeof boardBench>, seconds = 0.03) => {
  b.start()
  b.run(seconds)
  return b
}

const RESET_BACKUP = [
  ["stm32f401cc", 0.1, "DS9716 Table 31"],
  ["stm32f401ce", 0.1, "DS10086 Table 31"],
  ["stm32f411ce", 0.1, "DS10314 Table 31"],
  ["stm32f429zi", 0.1, "DS9405 Table 29"],
  ["stm32f405rg", 0.1, "DS8626 Table 25"],
  ["stm32f746ig", 0.04, "DS10916 Table 34"],
  ["stm32l476rg", 0.008, "DS10198 Table 50, between 3.0 and 3.6 V"],
] as const

describe("what a chip's pins draw", () => {
  it("VBAT takes the backup domain's current from a cell while VDD is off", () => {
    for (const [id, microamps, source] of RESET_BACKUP) {
      const b = boardBench(id, "", registerScript([]))
      through(b, "3.3 V", "1 MΩ", "VBAT")
      ground(b, "VSS")
      expect.soft(3.3 - ran(b).volts("VBAT"), `${id}, ${source}`).toBeNear(microamps, 0.1 * microamps)
    }
  })

  it("VREF+ takes 300 µA while the ADC converts and nothing while it rests (DS11532 Table 72)", () => {
    const [APB2ENR, CR2] = [0x40023844, 0x40012008]
    const at = (writes: [number, number][]) => {
      const b = boardBench("stm32f767zi", "", registerScript(writes))
      through(b, "3.3 V", "1 kΩ", "VREF+")
      powered(b, "3.3 V", ["VDD", "VDDA", "VBAT", "VDDUSB", "VDDSDMMC", "PDR_ON"])
      ground(b, "VSS")
      return ran(b).volts("VREF+")
    }
    expect.soft(at([]), "at rest").toBeNear(3.3, 1e-3)
    expect.soft(at([[APB2ENR, 1 << 8], [CR2, 1], [CR2, 3], [CR2, (1 << 30) | 3]]), "converting without a stop").toBeNear((3.3 * 11) / 12, 5e-3)
  })

  it("PDR_ON low leaves the reset to NRST: the F767 runs at 1.5 V, where its own reset holds it (DS11532 §3.18.2)", () => {
    const state = (pdrOn: "VDD" | "GND", nrst?: "GND") => {
      const b = boardBench("stm32f767zi", "", registerScript([]))
      powered(b, "1.5 V", ["VDD", "VDDA", "VBAT", "VDDUSB", "VDDSDMMC", "VREF+"])
      ground(b, "VSS")
      if (pdrOn === "VDD") b.wire(b.board, "VDD", b.board, "PDR_ON")
      else ground(b, "PDR_ON")
      if (nrst) ground(b, "NRST")
      ran(b)
      return b.mcu().powered
    }
    expect.soft(state("VDD"), "PDR_ON high").toBe(false)
    expect.soft(state("GND"), "PDR_ON low").toBe(true)
    expect.soft(state("GND", "GND"), "PDR_ON low, NRST held low").toBe(false)
  })

  it("a converting F446 draws its 300 µA once, VREF+ being bonded to VDDA (DS10693 Table 74)", () => {
    const [APB2ENR, CR2] = [0x40023844, 0x40012008]
    const drop = (writes: [number, number][]) => {
      const b = boardBench("stm32f446re", "", registerScript([[APB2ENR, 1 << 8], [CR2, 1], [CR2, 3], ...writes]))
      through(b, "3.3 V", "10 Ω", "VDD")
      b.wire(b.board, "VDD", b.board, "VDDA")
      ground(b, "VSS")
      return 3.3 - ran(b).volts("VDD")
    }
    expect((drop([[CR2, (1 << 30) | 3]]) - drop([])) / 10).toBeNear(300e-6, 30e-6)
  })

  it("AREF loads a reference behind 5 kΩ with its 32 kΩ (Atmel 7810D Table 28-8)", () => {
    for (const [id, aref] of [["atmega328p", "AREF"], ["atmega328p-au", "AREF"], ["arduino-uno", "IOH-8"], ["arduino-nano", "J2-13"]]) {
      const b = boardBench(id, "")
      through(b, "2.5 V", "5 kΩ", aref)
      ground(b, getDef(id)!.pins.find((p) => p.kind === "gnd")!.id)
      expect.soft(ran(b).volts(aref), id).toBeNear((2.5 * 32) / 37, 0.01)
    }
  })

  it("AREF brings out AVCC or the 1.1 V bandgap as REFS selects, over a capacitor and without a warning (DS40002061B §24.5.2)", () => {
    const measured = (admux: number) => {
      const b = boardBench("arduino-uno", "", avrScript([[0x7c, admux], [0x7a, 0x80]]), "aref.hex")
      const c = b.place("capacitor", 30, 0, { value: "100 nF" })
      b.wire(b.board, "IOH-8", c, "1")
      b.wire(c, "2", b.place("ground", 40, 20), "GND")
      ground(b, getDef("arduino-uno")!.pins.find((p) => p.kind === "gnd")!.id)
      ran(b, 0.2)
      return { volts: b.volts("IOH-8"), rail: b.volts("POWER-5"), warning: b.mcu().reference }
    }
    const [avcc, bandgap] = [measured(0x40), measured(0xc0)]
    expect.soft(avcc.volts, "REFS = 01").toBeNear(avcc.rail, 0.02)
    expect.soft(bandgap.volts, "REFS = 11").toBeNear(1.1, 0.01)
    expect.soft([avcc.warning, bandgap.warning]).toEqual([null, null])
  })

  it("BOOT0 stands 8.5 V and not 10 V (DS9716, DS10086 and DS10314 Table 11, DS9405 Table 14)", () => {
    const burnt = (id: string, volts: string) => {
      const b = boardBench(id, "", registerScript([]))
      through(b, volts, "100 Ω", "BOOT0")
      powered(b, "3.3 V", ["VDD", "VDDA"])
      ground(b, "VSS")
      ran(b)
      return !!b.loop.snapshot()!.damage[b.board.id]
    }
    for (const id of ["stm32f401cc", "stm32f401ce", "stm32f411ce", "stm32f429zi"]) expect.soft([burnt(id, "8.5 V"), burnt(id, "10 V")], id).toEqual([false, true])
  })

  it("a crystal charges as a capacitor of 7 pF, a watch crystal as one of 1.05 pF (Abracon ABLS and ABS07, p. 1)", () => {
    const charged = (part: string, pins: [string, string], value: string) => {
      const b = boardBench("resistor", "")
      const plates = b.place(part, 20, 0, { value })
      b.board.props = { ...b.board.props, value: "1 GΩ" }
      b.wire(b.place("supply", -30, 0, { value: "SRC", voltage: "1 V" }), "V", b.board, "1")
      b.wire(b.board, "2", plates, pins[0])
      b.wire(plates, pins[1], b.place("ground", 30, 20), "GND")
      return ran(b, 0.01).volts("2")
    }
    const like = (value: string) => charged("capacitor", ["1", "2"], value)
    expect(like("7 pF"), "10 ms tell 7 pF from nothing").toBeLessThan(0.8)
    expect.soft(charged("crystal", ["1", "2"], "8 MHz"), "8 MHz").toBeNear(like("7 pF"), 1e-3)
    expect.soft(charged("crystal", ["1", "2"], "32.768 kHz"), "32.768 kHz").toBeNear(like("1.05 pF"), 1e-3)
  })
})
