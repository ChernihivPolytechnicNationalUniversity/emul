/**
 * The Netduino Plus 2 (Rev A) board model against the CW0034 schematic (docs/netduino-plus-2/
 * board-checklist.md). Without firmware: the Uno-style headers, the power tree, the three power
 * switches off at reset, the LEDs as their transistors leave them, BTN on BOOT0/PB11/PC14, the
 * one-way /RESET buffer. With the starting project (firmware/netduino) at 168 MHz from the 25 MHz
 * crystal: the header rails switched on by PB2, the LED, BTN and the ENC28J60.
 */
import { describe, expect, it } from "vitest"
import { netduinoPlus2 } from "@/schematic/components/netduino-plus-2"
import { builder, disconnect } from "@/schematic/builder"
import { netduinoBlink } from "@/schematic/examples/discovery"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { settling } from "../lib/run-bench"
import { periods, startingProject } from "../lib/starting-project"
import { grounded } from "../lib/supply-bench"

const pin = (id: string) => netduinoPlus2.pins.find((p) => p.id === id)!

describe("netduino pins (CW0034 §Arduino headers)", () => {
  it("maps D0–D13, SDA/SCL and A0–A5 to the schematic's MCU pins", () => {
    const want = { D0: "PC7", D1: "PC6", D2: "PA3", D3: "PA2", D4: "PB12", D5: "PB8", D6: "PB9", D7: "PA1", D8: "PA0", D9: "PA6", D10: "PB10", D11: "PB15", D12: "PB14", D13: "PB13", SDA: "PB7", SCL: "PB6", A0: "PC0", A1: "PC1", A2: "PC2", A3: "PC3", A4: "PC4", A5: "PC5" }
    for (const [id, mcu] of Object.entries(want)) expect(pin(id).mcu, id).toBe(mcu)
    expect(pin("AREF").kind).toBe("nc")
  })

  it("puts D0–SCL on one edge, 0.1\" apart, power and analog on the other, 4 cells over the real 19 away", () => {
    expect(pin("D0").x - pin("D7").x).toBe(7)
    expect(pin("D8").x).toBeLessThan(pin("D7").x)
    expect(pin("SCL").x - pin("D8").x).toBe(-9)
    expect(pin("A5").x - pin("A0").x).toBe(5)
    expect(pin("D0").y).toBe(pin("SCL").y)
    expect(pin("VIN").y - pin("D0").y).toBe(19 + 4)
  })

  it("carries the F405RG with a 25 MHz crystal and no LSE", () => {
    expect(netduinoPlus2.chip).toBe("stm32f405rg") // STM32F405RG (CW0034)
    expect(netduinoPlus2.mcuClocks).toMatchObject({ hse: { hz: 25e6, kind: "crystal" }, lse: null })
    expect(netduinoPlus2.mcuBoot0).toBe("$SWITCH1")
  })
})

const { place, wire, doc } = builder(GRID)
const u = place("netduino-plus-2", 0, 0)
grounded({ place, wire }, u)
const loop = new SimLoop()
const failures: string[] = []
loop.onFailure = (f) => failures.push(`${f.ref}: ${f.damage.reason}`)
const settle = settling(loop, doc)
const v = (snap: Snapshot, id: string) => snap.pinVoltage[pinKey(u.id, id)]!
const lit = (snap: Snapshot, id: string) => !!snap.parts[partKey(u.id, id)]?.on

describe("netduino without firmware", () => {
  it("keeps the header 3V3/5V off while PB2 floats; PWR and the blue LED lit (pulled up)", () => {
    const snap = settle()
    expect.soft(v(snap, "3V3"), "header 3V3 off").toBeLessThan(0.3)
    expect.soft(v(snap, "5V"), "header 5V off").toBeLessThan(0.3)
    expect.soft(lit(snap, "PWR"), "PWR: PC13 floats, Q1 off").toBe(true)
    expect.soft(lit(snap, "LED"), "LED: PA10's 10 kΩ pull-up turns Q3A on").toBe(true)
    expect.soft(failures).toEqual([])
  })

  it("resets the MCU when /RESET is pulled low, through the buffer", () => {
    const ls = place("logic-state", 14, 26)
    const w = wire(ls, "OUT", u, "RESET")
    doc.parts[partKey(ls.id, "S")] = { on: false }
    let snap = settle()
    const nrst = netduinoPlus2.model!.findIndex((e) => e.kind === "C" && e.a === "$NRST")
    const reading = (s: Snapshot) => Math.abs(s.readings.find((r) => r.object === u.id && r.element === nrst)?.voltage ?? NaN)
    expect.soft(reading(snap), "NRST low while /RESET is held").toBeLessThan(0.4)
    doc.parts[partKey(ls.id, "S")] = { on: true }
    snap = settle()
    expect.soft(reading(snap), "NRST back up").toBeGreaterThan(3)
    doc.objects.splice(doc.objects.indexOf(ls), 1)
    disconnect(doc, w)
  })

  it("holds BOOT0 low through 10 kΩ, high while BTN is pressed", () => {
    const r = netduinoPlus2.model!.findIndex((e) => e.kind === "R" && e.a === "$SWITCH1")
    const sw = (s: Snapshot) => Math.abs(s.readings.find((x) => x.object === u.id && x.element === r)?.voltage ?? NaN)
    expect.soft(sw(settle()), "released").toBeLessThan(0.05)
    doc.parts[partKey(u.id, "BTN")] = { pressed: true }
    expect.soft(sw(settle()), "pressed").toBeGreaterThan(3.2)
    doc.parts[partKey(u.id, "BTN")] = { pressed: false }
  })
})

describe("netduino running its starting project", () => {
  it("runs at 168 MHz, switches the header rails on and blinks the blue LED every second", () => {
    const b = startingProject(netduinoBlink, "netduino-plus-2")
    const on = b.onsets("LED", 3.2)
    expect(on.length).toBeGreaterThanOrEqual(3)
    expect(b.status()).toMatchObject({ halted: null, sysclk: 168e6 })
    expect(b.volts("3V3")).toBeGreaterThan(3.2)
    expect(b.volts("5V")).toBeGreaterThan(4.8)
    for (const p of periods(on.slice(1))) expect(p, `${p}`).toBeCloseTo(1, 1)
  })

  it("powers the ENC28J60 and reads its EREVID as 06h, silicon B7 (DS80349C Table 1)", () => {
    const b = startingProject(netduinoBlink, "netduino-plus-2")
    b.onsets("LED", 0.5)
    expect(b.byte("enc_estat") & 1).toBe(1)
    expect(b.byte("enc_revid")).toBe(0x06)
  })

  it("blinks every 200 ms while BTN is held", () => {
    const b = startingProject(netduinoBlink, "netduino-plus-2")
    b.onsets("LED", 0.1)
    b.press("BTN", true)
    const on = b.onsets("LED", 1.3)
    expect(on.length).toBeGreaterThanOrEqual(5)
    b.press("BTN", false)
    for (const p of periods(on.slice(1))) expect(p, `${p}`).toBeCloseTo(0.2, 1)
  })
})
