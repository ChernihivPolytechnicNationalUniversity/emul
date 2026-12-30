/**
 * The Nucleo-144 board model against the "Nucleo blink" example without firmware: supplies,
 * ground, a header pin driven high and low by a logic-state instrument into an LED, the on-board
 * LEDs and the USER button.
 */
import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { nucleoF429zi } from "@/schematic/components/nucleo-f429zi"
import { builder, connect, disconnect } from "@/schematic/builder"
import { nucleoBlink } from "@/schematic/examples"
import { partKey, pinKey, type PlacedObject } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { atRest } from "../lib/dc-run"
import { ticking } from "../lib/run-bench"
import { EYE_SETTLED } from "../lib/eye"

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
const load = (snap: Readings, id: string) => reading(snap, u, nucleoF429zi.model!.findIndex((el) => (el.kind === "D" || el.kind === "SW") && el.part === id))
const lit = (snap: Snapshot, o: PlacedObject, id: string) => !!snap.parts[partKey(o.id, id)]?.on

// A logic-state instrument on the D13 net stands in for the firmware: 1 drives it high, 0 low.
const { place, wire } = builder(GRID)
const ls = place("logic-state", 32, 12)
doc.objects.push(ls)
connect(doc, wire(ls, "OUT", u, "CN7-10"))
const setLevel = (obj: PlacedObject, on: boolean) => (doc.parts[partKey(obj.id, "S")] = { on })

describe("nucleo-f429zi without firmware", () => {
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

  it("buffers D33 through U7 while SB2 supplies LD1 (MB1137 pp. 1, 6)", () => {
    const ls2 = place("logic-state", 32, 30)
    doc.objects.push(ls2)
    const w = wire(ls2, "OUT", u, "CN10-31")
    connect(doc, w)
    setLevel(ls2, true)
    const snap = settle()
    const d33 = pinV(snap, u, "CN10-31")
    const ld1 = load(snap, "LD1")
    expect.soft(lit(snap, u, "LD1"), "LD1 lit").toBe(true)
    expect.soft(snap.pinCurrent[pinKey(u.id, "CN10-31")], "D33 supplies only R34 and R33").toBeNearRel(d33 / (10e3 + 200e3), 0.01)
    expect.soft(ld1.voltage + ld1.current * 510, "U7 follows the divider into R32").toBeNear(d33 * 200 / 210, 0.01)
    loop.setParts({ ...doc.parts, [partKey(u.id, "SB2")]: { on: false } })
    expect.soft(lit(run(EYE_SETTLED), u, "LD1"), "SB2 open with D33 still high").toBe(false)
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

  // Unplug USB → rails collapse; a 9 V alkaline on VIN brings them back through the regulators;
  // a short on +5V folds the USB port back to 500 mA instead of burning.
  it("follows its power tree", () => {
    setLevel(ls, false)
    doc.parts[partKey(u.id, "USB")] = { on: false }
    let snap = settle()
    expect.soft(pinV(snap, u, "CN8-7"), "+3V3 with USB unplugged").toBeNear(0, 1e-3)
    expect.soft(pinV(snap, u, "CN8-9"), "+5V with USB unplugged").toBeNear(0, 1e-3)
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
    const load = place("resistor", 40, 60, { value: "33 Ω", power: "1" })
    doc.objects.push(load)
    const w3 = wire(load, "1", u, "CN8-7")
    const w4 = wire(load, "2", u, "CN8-13")
    connect(doc, w3, w4)
    snap = settle()
    expect.soft(pinV(snap, u, "CN8-7"), "+3V3 under 100 mA load").toBeNearRel(3.3, 0.01)
    // The load plus the idle MCU (~12 mA at 16 MHz HSI without firmware).
    expect.soft(Math.abs(reading(snap, bat).current), "battery current ≈ load + MCU idle").toBeNearRel(0.112, 0.05)
    // Short +5V to ground with USB plugged back in: the port limits at 500 mA, nothing burns.
    doc.objects.splice(doc.objects.indexOf(bat), 1)
    doc.objects.splice(doc.objects.indexOf(load), 1)
    disconnect(doc, ...[w1, w2, w3, w4])
    doc.parts[partKey(u.id, "USB")] = { on: true }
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

  it("reads B1 and charges C53 on RESET release (MB1137 p. 2, DS9405 Rev 14 p. 141)", () => {
    const pc13 = (snap: Snapshot) => gpio(snap, "$PC13").voltage
    expect.soft(pc13(settle()), "PC13 released").toBeNear(0, 1e-6)
    doc.parts[partKey(u.id, "B1")] = { pressed: true }
    expect.soft(pc13(settle()), "PC13 pressed").toBeNearRel(3.3, 0.01)
    doc.parts[partKey(u.id, "B1")] = { pressed: false }
    doc.parts[partKey(u.id, "RESET")] = { pressed: true }
    // A few µV across the closed switch.
    expect.soft(pinV(settle(), u, "CN8-5"), "NRST while RESET held").toBeNear(0, 1e-3)
    doc.parts[partKey(u.id, "RESET")] = { pressed: false }
    loop.setParts(doc.parts)
    const tau = 40e3 * 100e-9
    expect.soft(pinV(run(tau), u, "CN8-5"), "NRST after one time constant").toBeNear(3.3 * (1 - Math.exp(-1)), 0.02)
  })
})
