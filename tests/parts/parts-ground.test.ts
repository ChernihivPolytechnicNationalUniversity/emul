import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { allDefs } from "@/schematic/registry"
import { partKey, pinKey, type ComponentDef } from "@/schematic/types"
import { FIRMWARE } from "../lib/firmware"
import { started } from "../lib/run-bench"
import { fed, FEEDS, type Feed } from "../lib/supply-bench"

const isCommonGround = (def: ComponentDef) => def.pins.length === 1

function leak(def: ComponentDef): number {
  const b = builder(GRID)
  const part = b.place(def.id, 0, 0)
  const lift = b.place("dc-source", -40, 0, { value: "10 V" })
  const sense = b.place("resistor", -40, -20, { value: "1k" })
  const ground = b.place("ground", -40, 20)
  b.wire(lift, "-", ground, "GND")
  b.wire(lift, "+", sense, "1")
  for (const pin of def.pins) b.wire(sense, "2", part, pin.id)
  for (const cable of def.parts.filter((p) => p.type === "usb")) b.doc.parts[partKey(part.id, cable.id)] = { on: false }
  const { pinVoltage } = started(b.doc).run(0.001)
  return pinVoltage[pinKey(sense.id, "1")] - pinVoltage[pinKey(sense.id, "2")]
}

function burntWithout(lead: "GND" | "VCC", def: ComponentDef): string[] {
  const { doc, place } = builder(GRID)
  const part = place(def.id, 0, 0)
  for (const cable of def.parts.filter((p) => p.type === "usb")) doc.parts[partKey(part.id, cable.id)] = { on: false }
  const source = place("dc-source", -60, 0, { value: "3.3 V" })
  const plus = [pinKey(source.id, "+")]
  const minus = [pinKey(source.id, "-"), pinKey(place("ground", -60, 30).id, "GND")]
  const nets = [plus, minus]
  const [wired, supply, bias] = lead === "GND" ? ["power", plus, minus] as const : ["gnd", minus, plus] as const
  const contacts = def.pins.filter((pin) => pin.kind === wired)
  for (const pin of def.category === "boards" ? contacts.slice(0, 1) : contacts) supply.push(pinKey(part.id, pin.id))
  for (const pin of def.pins) {
    if (pin.kind === "power" || pin.kind === "gnd") continue
    const resistor = place("resistor", 0, 60, { value: "10k" })
    bias.push(pinKey(resistor.id, "1"))
    nets.push([pinKey(resistor.id, "2"), pinKey(part.id, pin.id)])
  }
  const ready = { ...doc, nets, wired: nets.flat(), flow: { runs: [], pins: {} } }
  const { damage } = started(ready).run(0.001)
  return damage[part.id] ? [`${def.id} without ${lead}: ${damage[part.id].reason}`] : []
}

const PROGRAMS: [chip: string, image: string, volts: number][] = [
  ["atmega328p", "examples/avr-adc.elf", 5],
  ["esp-", "prebuilt/esp-relay.U1.elf", 3.3],
  ["pic16", "examples/pic-blink.hex", 5],
  ["stm32f401cc", "prebuilt/blackpill-f401cc-blink.U1.elf", 3.3],
  ["stm32f401ce", "prebuilt/blackpill-f401ce-blink.U1.elf", 3.3],
  ["stm32f405", "prebuilt/discovery-running-light.U1.elf", 3.3],
  ["stm32f407", "prebuilt/discovery-running-light.U1.elf", 3.3],
  ["stm32f411", "prebuilt/blackpill-blink.U1.elf", 3.3],
  ["stm32f429", "examples/nucleo-blink.elf", 3.3],
  ["stm32f746", "examples/lab1-f746.elf", 3.3],
]

function ranOn(def: ComponentDef, feed: Feed): string {
  const [, image, volts] = PROGRAMS.find(([chip]) => def.id.startsWith(chip))!
  const b = builder(GRID)
  const internalClock: Record<string, string> = def.id.startsWith("atmega") ? { fuseLow: "0x62" } : {}
  const chip = b.place(def.id, 0, 0, { ...internalClock, firmware: image, firmwareData: readFileSync(join(FIRMWARE, image)).toString("base64") })
  const pins = (kind: string) => def.pins.filter((p) => p.kind === kind).map((p) => p.id)
  const high = [def.mcuReset, def.mcuEnable].filter((pin) => pin !== undefined)
  const low = def.pins.filter((p) => p.id === "IO15").map((p) => p.id)
  fed(b, chip, { plus: [...new Set([...pins("power"), ...high])], minus: [...pins("gnd"), ...low], volts }, feed)
  const { mcus, damage } = started(b.doc, 10).run(0.15)
  const burnt = Object.values(damage).map((d) => `, burnt: ${d.reason}`)
  return `${mcus[chip.id].instructions > 100 ? "runs" : "dead"}${burnt}`
}

describe("parts", () => {
  it("pass no current to the common ground except through a wire", () => {
    expect(allDefs().filter((def) => def.virtual).map((def) => def.id), "windows of the PC, with no ground of their own").toEqual(["serial-terminal"])
    const parts = allDefs().filter((def) => !def.retired && !def.virtual && def.pins.length > 0 && !isCommonGround(def))
    expect(parts.length).toBeGreaterThan(100)
    const leaks = parts.map((def) => ({ id: def.id, volts: leak(def) })).filter(({ volts }) => !(Math.abs(volts) < 0.001))
    expect(leaks.map(({ id, volts }) => `${id}: ${volts.toFixed(3)} mA`)).toEqual([])
  }, 60_000)

  it("with a supply lead open survive the 0.33 mA a signal feeds them through 10 kΩ", () => {
    const parts = allDefs().filter((def) => !def.retired && !def.virtual && ["power", "gnd"].every((kind) => def.pins.some((p) => p.kind === kind)))
    expect(parts.length).toBeGreaterThan(100)
    expect(parts.flatMap((def) => [...burntWithout("GND", def), ...burntWithout("VCC", def)])).toEqual([])
  }, 60_000)

  it("with a processor run only with both ends of a source wired", () => {
    const chips = allDefs().filter((def) => def.category === "mcus" && def.chip && !def.retired)
    expect(chips.filter((def) => !PROGRAMS.some(([chip]) => def.id.startsWith(chip))).map((def) => def.id)).toEqual([])
    const ran = chips.flatMap((def) => FEEDS.map(({ feed }) => `${def.id} on ${feed}: ${ranOn(def, feed)}`))
    expect(ran).toEqual(chips.flatMap((def) => FEEDS.map(({ feed, closed }) => `${def.id} on ${feed}: ${closed ? "runs" : "dead"}`)))
  }, 60_000)
})
