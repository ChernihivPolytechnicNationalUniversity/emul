import { describe, expect, it } from "vitest"
import { STM32F405RG, STM32F429ZI } from "@/mcu/chip"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { getDef } from "@/schematic/registry"
import { buildNetlist } from "@/sim/netlist"
import { SimLoop } from "@/sim/loop"
import { EYE_SETTLED } from "../lib/eye"

const pads = STM32F405RG.electrical.pads!
const FT_PB6 = "EXT1-13"
const TTA_PA4 = "EXT2-11"

const BOARD_UP_MS = 20

function bench(volts: number, pin: string, ohms = 0, { usb = true, fromStart = false, vdd, chip = "stm32f767zi" }: { usb?: boolean; fromStart?: boolean; vdd?: number; chip?: string } = {}) {
  const { place, wire, doc } = builder(GRID)
  const u = place(vdd === undefined ? "olimex-stm32-h405" : chip, 0, 0)
  const supply = place("dc-source", 40, 30, { value: `${volts} V` })
  const sw = place("switch", 37, 30)
  const gnd = place("ground", 40, 40)
  wire(supply, "-", gnd, "GND")
  if (vdd === undefined) {
    wire(gnd, "GND", u, "EXT1-6")
    doc.parts[partKey(u.id, "USB")] = { on: usb }
  } else {
    const rail = place("supply", -10, 0, { voltage: `${vdd} V` })
    wire(rail, "V", u, "VDD")
    wire(rail, "V", u, "VDDA")
    wire(gnd, "GND", u, "VSS")
  }
  wire(supply, "+", sw, "1")
  if (ohms > 0) {
    const r = place("resistor", 34, 30, { value: `${ohms} Ω`, power: "1" })
    wire(sw, "2", r, "1")
    wire(r, "2", u, pin)
  } else wire(sw, "2", u, pin)
  doc.parts[partKey(sw.id, "SW")] = { on: fromStart }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  while (clock < BOARD_UP_MS) loop.advance((clock += 5))
  doc.parts[partKey(sw.id, "SW")] = { on: true }
  loop.setParts(doc.parts)
  while (clock < EYE_SETTLED * 1000) loop.advance((clock += 20))
  const snap = loop.snapshot()!
  return { damage: snap.damage[u.id]?.reason, volts: snap.pinVoltage[pinKey(u.id, pin)]! }
}

describe("STM32F405 pad ratings (DS8626 Rev 12)", () => {
  it("are the datasheet's by pad class (Tables 7, 11 and 12)", () => {
    expect.soft(pads.ft.aboveVdd).toBe(4.0)
    expect.soft(pads.tta).toEqual({ pads: ["PA4", "PA5"], voltageMax: 4.0 })
    expect.soft(pads.injectedCurrentMax).toBe(5e-3)
    expect.soft(pads.backupDomain.pads).toEqual(expect.arrayContaining(["PC13", "PC14", "PC15"]))
    expect.soft(pads.backupDomain.currentMax).toBe(3e-3)
  })

  it("are the F429's too (DS9405 Rev 14 Tables 14 and 15)", () => {
    expect(STM32F429ZI.electrical.pads).toEqual(pads)
  })
})

describe("STM32 pads without firmware", () => {
  it.each([
    { pin: FT_PB6, vdd: undefined, input: 5, expected: { damage: undefined, volts: expect.closeTo(5, 1) }, source: "DS8626 Table 11" },
    { chip: "stm32f446re", pin: "PA9", vdd: 0, input: 5, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10693 pp. 53, 73" },
    { chip: "stm32f446re", pin: "PC6", vdd: 3.3, input: 5.6, expected: { damage: undefined, volts: expect.closeTo(5.6, 1) }, source: "DS10693 pp. 52, 73, 76" },
    { chip: "stm32f446re", pin: "PB6", vdd: 3.3, input: -0.4, expected: { damage: undefined }, source: "DS10693 pp. 73–74" },
    { chip: "stm32f446re", pin: "PB6", vdd: 3.3, input: -1.5, expected: { damage: expect.stringContaining("5.00 mA rating") }, source: "DS10693 p. 74" },
    { chip: "stm32f446re", pin: "NRST", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10693 pp. 47, 73" },
    { chip: "stm32f446re", pin: "BOOT0", vdd: 3.3, input: -1.5, expected: { damage: expect.stringContaining("5.00 mA rating") }, source: "DS10693 p. 74" },
    { chip: "stm32f446re", pin: "BOOT0", vdd: 3.3, input: 9.1, expected: { damage: expect.stringContaining("9.00 V rating") }, source: "DS10693 p. 73" },
    { pin: "PB6", vdd: 3.3, input: 5.4, expected: { damage: undefined, volts: expect.closeTo(5.4, 1) }, source: "DS11532 p. 107" },
    { pin: "PB6", vdd: 3.3, input: 5.6, expected: { damage: expect.stringContaining("5.50 V rating") }, source: "DS11532 p. 107" },
    { pin: "PB6", vdd: 0, input: 3.7, expected: { damage: expect.stringContaining("3.60 V rating") }, source: "DS11532 p. 107" },
    { pin: "PA4", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS11532 pp. 107–108" },
    { chip: "stm32l476rg", pin: "PA3", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10198 pp. 73, 111" },
    { chip: "stm32l476rg", pin: "PA4", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10198 pp. 74, 111" },
    { chip: "stm32l476rg", pin: "PA5", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10198 pp. 74, 111" },
    { chip: "stm32l476rg", pin: "PB0", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10198 pp. 75, 111" },
    { chip: "stm32l476rg", pin: "PA4", vdd: 3.3, input: 3.6, expected: { damage: undefined, volts: expect.closeTo(3.6, 1) }, source: "DS10198 pp. 74, 111" },
    { chip: "stm32l476rg", pin: "PB6", vdd: 3.3, input: 5, expected: { damage: undefined, volts: expect.closeTo(5, 1) }, source: "DS10198 p. 111" },
    { chip: "stm32l476rg", pin: "PB6", vdd: 0, input: 5, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10198 p. 111" },
    { chip: "stm32l476rg", pin: "NRST", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS10198 p. 111" },
    { chip: "stm32l476rg", pin: "BOOT0", vdd: 3.3, input: 5, expected: { damage: undefined }, source: "DS10198 p. 111" },
    { pin: "NRST", vdd: 3.3, input: 4.1, expected: { damage: expect.stringContaining("4.00 V rating") }, source: "DS11532 p. 107" },
    { pin: "BOOT0", vdd: 3.3, input: 9.1, expected: { damage: expect.stringContaining("9.00 V rating") }, source: "DS11532 p. 107" },
  ])("checks $pin at $input V against its stress limit ($source)", ({ pin, vdd, input, expected, chip }) => {
    const got = bench(input, pin, 0, { vdd, chip })
    expect.soft(got, pin).toMatchObject(expected)
  })

  it("burns L476 PA4 from 5 V through 10 kΩ as well: it takes no positive injection (DS10198 p. 111 Table 21)", () => {
    expect(bench(5, "PA4", 10e3, { vdd: 3.3, chip: "stm32l476rg" }).damage).toContain("4.00 V rating")
  })

  it("burns at 5 V on FT PB6 applied before the board's rail is up (DS8626 Table 11 note 2)", () => {
    expect(bench(5, FT_PB6, 0, { fromStart: true }).damage).toMatch(/^voltage 5(\.0+)? V exceeds the 4\.\d+ V rating$/)
  })

  it("burns at 7.5 V on FT PB6, past the regulator's 3.3 V + 4 V", () => {
    expect(bench(7.5, FT_PB6).damage).toMatch(/^voltage 7\.5\d* V exceeds the 7\.3\d* V rating$/)
  })

  it("burns at 5 V on FT PB6 with USB out: VDD + 4 V is 4 V on a dead supply", () => {
    expect(bench(5, FT_PB6, 0, { usb: false }).damage).toMatch(/^voltage 5(\.0+)? V exceeds the 4(\.0+)? V rating$/)
  })

  it.each([
    { pin: TTA_PA4, vdd: undefined, source: "DS8626 Tables 11–12" },
    { chip: "stm32f446re", pin: "PA5", vdd: 3.3, source: "DS10693 pp. 48, 73–74" },
    { pin: "PA5", vdd: 3.3, source: "DS11532 pp. 107–108" },
  ])("burns with 5 V on TTa $pin and clamps under 4 V through 10 kΩ ($source)", ({ pin, vdd, chip }) => {
    expect.soft(bench(5, pin, 0, { vdd, chip }).damage, "direct").toBeTruthy()
    const through = bench(5, pin, 10e3, { vdd, chip })
    expect.soft(through.damage, "through 10 kΩ").toBeUndefined()
    expect.soft(through.volts, "clamped").toBeLessThan(4)
  })
})

describe("STM32F405 with its supply failed", () => {
  it("keeps the clamps of FT PB6 and TTa PA4 and loses their drivers", () => {
    const { place, wire, doc } = builder(GRID)
    const u = place("olimex-stm32-h405", 0, 0)
    for (const [i, pin] of [FT_PB6, TTA_PA4].entries()) {
      const r = place("resistor", 40, i * 6, { value: "1 kΩ" })
      wire(r, "1", u, pin)
      wire(r, "2", u, "EXT1-6")
    }
    const model = getDef("olimex-stm32-h405")!.model!
    const supply = model.findIndex((el) => el.kind === "R" && el.supply)
    expect(supply, "the die's supply element").toBeGreaterThanOrEqual(0)
    const onPad = (net: ReturnType<typeof buildNetlist>, pin: string) => {
      const key = pinKey(u.id, pin)
      return net.elements.filter((e) => e.keys.includes(key))
    }
    const junctions = (net: ReturnType<typeof buildNetlist>, pin: string) =>
      onPad(net, pin)
        .filter((e) => e.kind === "D")
        .map((e) => ({ clamp: e.id.slice(e.id.lastIndexOf("$")), n: e.kind === "D" ? e.n : NaN }))
        .sort((a, b) => a.clamp.localeCompare(b.clamp))
    const healthy = buildNetlist(doc)
    const dead = buildNetlist(doc, { [u.id]: { reason: "the supply failed", fail: "short", element: supply, fatal: true } })
    for (const pin of [FT_PB6, TTA_PA4]) {
      expect.soft(junctions(dead, pin), `${pin}: the same junctions`).toEqual(junctions(healthy, pin))
      const drivers = (net: ReturnType<typeof buildNetlist>) => onPad(net, pin).filter((e) => e.kind === "GPIO").length
      expect.soft(drivers(healthy), `${pin}: driven while alive`).toBe(1)
      expect.soft(drivers(dead), `${pin}: no driver left on the dead die`).toBe(0)
    }
    expect.soft(junctions(healthy, FT_PB6).map((j) => j.clamp), "FT: a VSS clamp only").toEqual(["$clamp-vss"])
    expect.soft(junctions(healthy, TTA_PA4).map((j) => j.clamp), "TTa: VSS and VDD clamps").toEqual(["$clamp-vdd", "$clamp-vss"])
  })
})
