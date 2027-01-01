/**
 * The Nucleo-144 board model against the "Nucleo blink" example without firmware: supplies,
 * ground, a header pin driven high and low by a logic-state instrument into an LED, the on-board
 * LEDs and the USER button.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { builder, connect, disconnect } from "@/schematic/builder"
import { nucleoBlink } from "@/schematic/examples"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { atRest } from "../lib/dc-run"
import { FIRMWARE } from "../lib/firmware"
import { started, ticking } from "../lib/run-bench"
import { EYE_SETTLED } from "../lib/eye"
import { grounded } from "../lib/supply-bench"

const doc = nucleoBlink.build(GRID)
const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
const led = doc.objects.find((o) => o.def === "led")!
const r = doc.objects.find((o) => o.def === "resistor")!

const loop = new SimLoop()
const failures: string[] = []
loop.onFailure = (f) => failures.push(`${f.ref}: ${f.damage.reason}`)

const run = ticking(loop)
function settle(): Snapshot {
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  run(EYE_SETTLED)
  const snap = loop.snapshot()
  if (!snap) throw new Error("no snapshot")
  return snap
}

const pinV = (snap: Snapshot, o: PlacedObject, pin: string) => snap.pinVoltage[pinKey(o.id, pin)]!
type Readings = Pick<Snapshot, "readings">
const reading = (snap: Readings, o: PlacedObject, element = 0) => {
  const x = snap.readings.find((x) => x.object === o.id && x.element === element)
  if (!x) throw new Error(`no reading for ${o.props?.ref ?? o.id}`)
  return x
}
const gpio = (snap: Readings, pin: string) => reading(snap, u, nucleoF429zi.model!.findIndex((el) => el.kind === "GPIO" && el.node === pin))
const load = (snap: Readings, id: string, board = u) => reading(snap, board, nucleoF429zi.model!.findIndex((el) => (el.kind === "D" || el.kind === "SW") && el.part === id))
const lit = (snap: Snapshot, o: PlacedObject, id: string) => !!snap.parts[partKey(o.id, id)]?.on

// A logic-state instrument on the D13 net stands in for the firmware: 1 drives it high, 0 low.
const { place, wire } = builder(GRID)
const ls = place("logic-state", 32, 12)
doc.objects.push(ls)
connect(doc, wire(ls, "OUT", u, "CN7-10"))
const setLevel = (obj: PlacedObject, on: boolean) => (doc.parts[partKey(obj.id, "S")] = { on })

describe("Nucleo-144 without firmware", () => {
  it("has its rails up with D13 driven high", () => {
    setLevel(ls, true)
    const snap = settle()
    expect.soft(pinV(snap, u, "CN8-7"), "+3V3 pin").toBeNearRel(3.3, 0.01)
    expect.soft(pinV(snap, u, "CN8-9"), "+5V pin").toBeNearRel(5, 0.01)
    expect.soft(pinV(snap, u, "CN8-3"), "IOREF follows +3V3").toBeNearRel(3.3, 0.01)
    expect.soft(pinV(snap, u, "CN10-1"), "AVDD follows +3V3").toBeNearRel(3.3, 0.01)
    expect.soft(pinV(snap, u, "CN7-8"), "GND pin").toBeNear(0, 1e-6)
    expect.soft(pinV(snap, u, "CN8-5"), "NRST idles high").toBeNearRel(3.3, 0.01)

    // Logic state (3.3 V through its 25 Ω driver) → 220 Ω → red LED → GND.
    const i = Math.abs(reading(snap, led).current)
    const vLed = reading(snap, led).voltage
    expect.soft(i, "LED current").toBeNearRel((3.3 - vLed) / (220 + 25), 0.02)
    expect.soft(vLed, "LED forward drop").toBeNearRel(1.85, 0.05)
    expect.soft(pinV(snap, u, "CN7-10"), "D13 pin voltage (3.3 V less the driver's drop)").toBeNearRel(3.3 - i * 25, 0.01)
    expect.soft(Math.abs(reading(snap, r).current), "resistor current").toBeNearRel(i, 0.01)
    expect.soft(lit(snap, led, "LED"), "LED lit").toBe(true)
    // Nothing drives the on-board LEDs without firmware.
    expect.soft(lit(snap, u, "LD1"), "LD1 (green, PB0) dark").toBe(false)
    expect.soft(lit(snap, u, "LD2"), "LD2 (blue, PB7) dark").toBe(false)
    expect.soft(lit(snap, u, "LD3"), "LD3 (red, PB14) dark").toBe(false)
  })

  it("sinks D13 low: nothing flows, the LED is dark", () => {
    setLevel(ls, false)
    const snap = settle()
    expect.soft(pinV(snap, u, "CN7-10"), "D13 pin voltage").toBeNear(0, 1e-3)
    expect.soft(Math.abs(reading(snap, led).current), "LED current").toBeNear(0, 1e-9)
    expect.soft(lit(snap, led, "LED"), "LED dark").toBe(false)
  })

  it("lights LD1 from D33", () => {
    const ls2 = place("logic-state", 32, 30)
    doc.objects.push(ls2)
    const w = wire(ls2, "OUT", u, "CN10-31")
    connect(doc, w)
    setLevel(ls2, true)
    const snap = settle()
    const ld1 = snap.parts[partKey(u.id, "LD1")]
    expect.soft(!!ld1?.on, "LD1 lit").toBe(true)
    // 3.3 V through 510 Ω into a ~2 V green LED.
    expect.soft(ld1?.level ?? 0, "LD1 brightness").toBeNearRel((3.3 - 2.0) / 510 / 8e-3, 0.15)
    doc.objects.splice(doc.objects.indexOf(ls2), 1)
    disconnect(doc, w)
  })

  it("limits current through LD2, LD3 and a pressed B1 with PC13 pulled down (MB1137 p. 2)", () => {
    const { reads, volts } = atRest(doc, {
      parts: { ...doc.parts, [partKey(u.id, "B1")]: { pressed: true } },
      held: { time: 0, pins: { [pinKey(u.id, "$PB7")]: "high", [pinKey(u.id, "$PB14")]: "high", [pinKey(u.id, "$PC13")]: "pulldown" } },
    })
    for (const [pin, led, ohms] of [["$PB7", "LD2", 680], ["$PB14", "LD3", 1000]] as const) {
      const pad = gpio(reads, pin)
      expect.soft(-pad.current, led).toBeNearRel((pad.voltage - load(reads, led).voltage) / ohms, 0.01)
    }
    const pc13 = gpio(reads, "$PC13")
    const vdd = volts(u, "CN8-7")
    expect.soft(pc13.current, "R59 in series with PC13").toBeNearRel((vdd - pc13.voltage) / 330, 0.01)
    expect.soft(Math.abs(load(reads, "B1").current) - pc13.current, "R58 on the switch side").toBeNearRel(vdd / 220e3, 0.01)
  })

  // D11 and D71 are one MCU pin (PA7): a level on one header shows on the other.
  it("shares PA7 between D11 and D71", () => {
    const ls3 = place("logic-state", 32, 34)
    doc.objects.push(ls3)
    const w = wire(ls3, "OUT", u, "CN7-14")
    connect(doc, w)
    setLevel(ls3, true)
    const snap = settle()
    expect.soft(pinV(snap, u, "CN7-14"), "D11 voltage").toBeNearRel(3.3, 0.01)
    expect.soft(pinV(snap, u, "CN9-15"), "D71 voltage").toBeNearRel(3.3, 0.01)
    doc.objects.splice(doc.objects.indexOf(ls3), 1)
    disconnect(doc, w)
  })

  it("follows each board's power tree (UM1974 pp. 23–24, MB1137 pp. 1, 3, 6)", () => {
    const b = builder(GRID)
    const f767 = b.place("nucleo-f767zi", 0, 0)
    b.wire(b.place("supply", -15, 5, { voltage: "10 V" }), "V", f767, "CN8-15")
    grounded(b, f767)
    b.doc.parts[partKey(f767.id, "USB")] = { on: false }
    const { volts } = atRest(b.doc)
    expect.soft(volts(f767, "CN8-9"), "JP3 on U5V isolates VIN from +5 V").toBeNear(0, 1e-3)
    expect.soft(volts(f767, "CN8-7"), "U6 has no input").toBeNear(0, 1e-3)
    expect.soft(volts(f767, "VCP-TX"), "D4 still powers the ST-LINK pull-up").toBeNear(3.3, 0.03)
    const jp3 = (on: string | null, usb: boolean) => {
      const set = Object.fromEntries(["E5V", "U5V", "VIN"].map((source) => [partKey(f767.id, `JP3-${source}`), { on: source === on }]))
      const { volts, reads } = atRest(b.doc, { parts: { ...b.doc.parts, ...set, [partKey(f767.id, "USB")]: { on: usb } } })
      return { v5: volts(f767, "CN8-9"), v33: volts(f767, "CN8-7"), ld6: load(reads, "LD6", f767).current }
    }
    const fromVin = jp3("VIN", false)
    expect.soft(fromVin.v5, "JP3 5–6: U5 feeds +5 V from VIN (Table 8)").toBeNear(5, 0.05)
    expect.soft(fromVin.v33, "JP3 5–6: U6 feeds +3.3 V").toBeNear(3.3, 0.03)
    expect.soft(fromVin.ld6, "LD6 through R29, 1 kΩ, on +5 V (sheet 1)").toBeNearRel((5 - 2) / 1e3, 0.1)
    for (const position of ["E5V", null]) {
      const dark = jp3(position, true)
      expect.soft(dark.v5, `JP3 on ${position}: neither USB nor VIN reaches +5 V`).toBeNear(0, 1e-3)
      expect.soft(dark.ld6, `JP3 on ${position}: LD6 dark`).toBeNear(0, 1e-5)
    }

    const lifted = builder(GRID)
    const cold = lifted.place("nucleo-f767zi", 0, 0, { firmware: "blink.elf", firmwareData: readFileSync(join(FIRMWARE, "prebuilt/nucleo-f767zi-blink.U1.elf")).toString("base64") })
    const lift = lifted.place("dc-source", -40, 0, { value: "12 V" })
    lifted.wire(lift, "+", cold, "CN8-11")
    lifted.wire(lift, "-", lifted.place("ground", -40, 20), "GND")
    lifted.doc.parts[partKey(cold.id, "USB")] = { on: false }
    expect.soft(started(lifted.doc).run(0.01).damage, "an unpowered board 12 V above ground is whole").toEqual({})

    setLevel(ls, false)
    doc.parts[partKey(u.id, "USB")] = { on: false }
    let snap = settle()
    expect.soft(pinV(snap, u, "CN8-7"), "+3V3 with USB unplugged").toBeNear(0, 1e-3)
    expect.soft(pinV(snap, u, "CN8-9"), "+5V with USB unplugged").toBeNear(0, 1e-3)
    const fromVin9 = builder(GRID)
    const f429 = fromVin9.place("nucleo-f429zi", 0, 0)
    fromVin9.wire(fromVin9.place("supply", -15, 5, { voltage: "9 V" }), "V", f429, "CN8-15")
    grounded(fromVin9, f429)
    fromVin9.doc.parts[partKey(f429.id, "USB")] = { on: false }
    expect.soft(atRest(fromVin9.doc).volts(f429, "CN8-9"), "the F429ZI's JP3 on U5V isolates VIN too").toBeNear(0, 1e-3)
    doc.parts[partKey(u.id, "JP3-U5V")] = { on: false }
    doc.parts[partKey(u.id, "JP3-VIN")] = { on: true }
    const bat = place("battery", 20, 60, { chem: "alkaline", cells: "6", capacity: "500 mAh", soc: "100" })
    doc.objects.push(bat)
    const w1 = wire(bat, "+", u, "CN8-15")
    const w2 = wire(bat, "-", u, "CN8-11")
    connect(doc, w1, w2)
    snap = settle()
    expect.soft(pinV(snap, u, "CN8-9"), "+5V from VIN regulator").toBeNearRel(5, 0.01)
    expect.soft(pinV(snap, u, "CN8-7"), "+3V3 from LDO").toBeNearRel(3.3, 0.01)
    const vinReg = nucleoF429zi.model!.findIndex((el) => el.kind === "REG" && el.in === "CN8-15")
    expect.soft(reading(snap, u, vinReg).extra?.mode, "VIN regulator mode").toBe("regulating")
    // Load the 3.3 V rail with 33 Ω (100 mA): the battery must deliver it through both regulators.
    const ballast = place("resistor", 40, 60, { value: "33 Ω", power: "1" })
    doc.objects.push(ballast)
    const w3 = wire(ballast, "1", u, "CN8-7")
    const w4 = wire(ballast, "2", u, "CN8-13")
    connect(doc, w3, w4)
    snap = settle()
    expect.soft(pinV(snap, u, "CN8-7"), "+3V3 under 100 mA load").toBeNearRel(3.3, 0.01)
    // The load plus the idle MCU (~12 mA at 16 MHz HSI without firmware).
    expect.soft(Math.abs(reading(snap, bat).current), "battery current ≈ load + MCU idle").toBeNearRel(0.112, 0.05)
    // Short +5V to ground with USB plugged back in: the port limits at 500 mA, nothing burns.
    doc.objects.splice(doc.objects.indexOf(bat), 1)
    doc.objects.splice(doc.objects.indexOf(ballast), 1)
    disconnect(doc, ...[w1, w2, w3, w4])
    doc.parts[partKey(u.id, "USB")] = { on: true }
    doc.parts[partKey(u.id, "JP3-U5V")] = { on: true }
    doc.parts[partKey(u.id, "JP3-VIN")] = { on: false }
    const shortR = place("resistor", 40, 64, { value: "1 Ω", power: "5" })
    doc.objects.push(shortR)
    const w5 = wire(shortR, "1", u, "CN8-9")
    const w6 = wire(shortR, "2", u, "CN8-13")
    connect(doc, w5, w6)
    snap = settle()
    const usbReg = nucleoF429zi.model!.findIndex((el) => el.kind === "REG" && el.in === "$usbsw")
    expect.soft(reading(snap, u, usbReg).current, "USB port current into 1 Ω short").toBeNearRel(0.5, 0.01)
    expect.soft(reading(snap, u, usbReg).extra?.mode, "USB port mode").toBe("current limit")
    expect.soft(failures, "nothing burnt").toEqual([])
    doc.objects.splice(doc.objects.indexOf(shortR), 1)
    disconnect(doc, ...[w5, w6])
    setLevel(ls, true)
  })

  it("reads B1 and RESET", () => {
    const pc13 = (snap: Snapshot) => gpio(snap, "$PC13").voltage
    expect.soft(pc13(settle()), "PC13 released").toBeNear(0, 1e-6)
    doc.parts[partKey(u.id, "B1")] = { pressed: true }
    expect.soft(pc13(settle()), "PC13 pressed").toBeNearRel(3.3, 0.01)
    doc.parts[partKey(u.id, "B1")] = { pressed: false }
    doc.parts[partKey(u.id, "RESET")] = { pressed: true }
    // A few µV across the closed switch.
    expect.soft(pinV(settle(), u, "CN8-5"), "NRST while RESET held").toBeNear(0, 1e-3)
    doc.parts[partKey(u.id, "RESET")] = { pressed: false }
  })
})
