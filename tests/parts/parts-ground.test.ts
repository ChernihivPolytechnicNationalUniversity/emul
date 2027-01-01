import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { allDefs } from "@/schematic/registry"
import { partKey, pinKey, type ComponentDef, type PlacedObject } from "@/schematic/types"
import type { ServoSnapshot } from "@/sim/servo"
import { BL616_PARTS, BL616_WIRES, RP2350_FLASH, RP2350_PARTS, RP2350_WIRES, type Wire } from "../lib/bare-chip"
import { exampleBase64, FIRMWARE } from "../lib/firmware"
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

type Around = { parts: Record<string, readonly [def: string, props?: Record<string, string>]>; wires: readonly Wire[] }
const PROGRAMS: [chip: string, image: string, volts: number, around?: Around][] = [
  ["atmega328p", "examples/avr-adc.elf", 5],
  ["esp-", "prebuilt/esp-relay.U1.elf", 3.3],
  ["bl616", "../tests/data/m0s/m0s_blink.bin", 3.3, { parts: BL616_PARTS, wires: BL616_WIRES }],
  ["m0s", "../tests/data/m0s/m0s_blink.bin", 3.3],
  ["pic16", "examples/pic-blink.hex", 5],
  ["rp2350a", "../tests/data/pico2/blink.bin", 3.3, { parts: RP2350_PARTS, wires: [...RP2350_WIRES, ...RP2350_FLASH] }],
  ["rp2354a", "../tests/data/pico2/blink.bin", 3.3, { parts: RP2350_PARTS, wires: RP2350_WIRES }],
  ["stm32f401cc", "prebuilt/blackpill-f401cc-blink.U1.elf", 3.3],
  ["stm32f401ce", "prebuilt/blackpill-f401ce-blink.U1.elf", 3.3],
  ["stm32f405", "prebuilt/discovery-running-light.U1.elf", 3.3],
  ["stm32f407", "prebuilt/discovery-running-light.U1.elf", 3.3],
  ["stm32f411", "prebuilt/blackpill-blink.U1.elf", 3.3],
  ["stm32f429", "examples/nucleo-blink.elf", 3.3],
  ["stm32f446", "prebuilt/nucleo-f446re-calculator.U1.elf", 3.3],
  ["stm32f746", "examples/lab1-f746.elf", 3.3],
  ["stm32l476", "prebuilt/nucleo-l476rg-blink.U1.elf", 3.3],
  ["stm32f767", "prebuilt/nucleo-f767zi-blink.U1.elf", 3.3],
]

/** The parts around the chip, each end on a rail joined to the chip's own pin on that rail; returns those pins. */
function surrounded(b: ReturnType<typeof builder>, chip: PlacedObject, { parts, wires }: Around): { plus: string[]; minus: string[] } {
  const placed = new Map<string, PlacedObject>([["U", chip]])
  Object.entries(parts).forEach(([name, [part, props]], i) => placed.set(name, b.place(part, 30 + 14 * (i % 4), 14 * Math.floor(i / 4), props)))
  const onRail = (rail: string) => wires.filter(([from, to]) => to === rail && from.startsWith("U.")).map(([from]) => from.slice(2))
  const rails: Record<string, string[]> = { "3V3": onRail("3V3"), GND: onRail("GND") }
  const end = (name: string): [PlacedObject, string] => {
    if (rails[name]) return [chip, rails[name][0]]
    const [object, pin] = name.split(".")
    return [placed.get(object)!, pin]
  }
  for (const [from, to] of wires) if (!(rails[to] && from.startsWith("U."))) b.wire(...end(from), ...end(to))
  return { plus: rails["3V3"], minus: rails.GND }
}

function ranOn(def: ComponentDef, feed: Feed): string {
  const [, image, volts, around] = PROGRAMS.find(([chip]) => def.id.startsWith(chip))!
  const b = builder(GRID)
  const internalClock: Record<string, string> = def.id.startsWith("atmega") ? { fuseLow: "0x62" } : {}
  const chip = b.place(def.id, 0, 0, { ...internalClock, firmware: image, firmwareData: readFileSync(join(FIRMWARE, image)).toString("base64") })
  const pins = (kind: string) => def.pins.filter((p) => p.kind === kind && !/^(VCAP|VBAT)/.test(p.id)).map((p) => p.id)
  const high = [def.mcuReset, def.mcuEnable].filter((pin) => pin !== undefined)
  const low = def.pins.filter((p) => p.id === "IO15").map((p) => p.id)
  const ends = around ? surrounded(b, chip, around) : { plus: [...new Set([...pins("power"), ...high])], minus: [...pins("gnd"), ...low] }
  fed(b, chip, { ...ends, volts }, feed)
  const { mcus, damage } = started(b.doc, 10).run(0.15)
  const burnt = Object.values(damage).map((d) => `, burnt: ${d.reason}`)
  return `${mcus[chip.id].instructions > 100 ? "runs" : "dead"}${burnt}`
}

type Contact = [part: PlacedObject, pin: string]
type Bench = ReturnType<typeof builder>

const through = (id: string, props: Record<string, string>, [from, to]: [string, string]) => (b: Bench, lead: Contact, ground: Contact) => {
  const link = b.place(id, 40, 60, props)
  b.wire(...lead, link, from)
  b.wire(link, to, ...ground)
}

const RETURNS: { link: string; hears: boolean; wire: (b: Bench, lead: Contact, ground: Contact) => void }[] = [
  { link: "an ammeter", hears: true, wire: through("ammeter", {}, ["+", "-"]) },
  { link: "22 Ω", hears: true, wire: through("resistor", { value: "22 Ω" }, ["1", "2"]) },
  { link: "1 kΩ", hears: true, wire: through("resistor", { value: "1 kΩ" }, ["1", "2"]) },
  { link: "a diode", hears: true, wire: through("diode", {}, ["1", "2"]) },
  { link: "a diode the wrong way round", hears: false, wire: through("diode", {}, ["2", "1"]) },
  {
    link: "a saturated NPN transistor",
    hears: true,
    wire: (b, lead, ground) => {
      const [bias, base, switched] = [b.place("dc-source", 60, 60, { value: "5 V" }), b.place("resistor", 60, 80, { value: "1 kΩ" }), b.place("npn", 60, 100)]
      b.wire(bias, "-", ...ground)
      b.wire(bias, "+", base, "1")
      b.wire(base, "2", switched, "B")
      b.wire(...lead, switched, "C")
      b.wire(switched, "E", ...ground)
    },
  },
  { link: "nothing", hears: false, wire: () => {} },
  {
    link: "10 Ω that 0.3 A of another load lifts by 3 V",
    hears: false,
    wire: (b, lead, ground) => {
      const [other, load] = [b.place("dc-source", 60, 60, { value: "6 V" }), b.place("resistor", 60, 80, { value: "10 Ω", power: "5" })]
      through("resistor", { value: "10 Ω", power: "5" }, ["1", "2"])(b, lead, ground)
      b.wire(other, "-", ...ground)
      b.wire(other, "+", load, "1")
      b.wire(load, "2", ...lead)
    },
  },
]

function microsecondsHeard(wire: (typeof RETURNS)[number]["wire"], reversed: boolean): (number | null)[] {
  const b = builder(GRID)
  const signal = b.place("pulse-source", 0, 0, { high: "5 V", low: "0 V", freq: "50 Hz", width: "1753 µs", rint: "25 Ω" })
  const servos = ["wired", "linked", "stray"].map((name, i) => {
    const servo = b.place("servo-sg90", 40 * i, 20, { ref: name })
    const battery = b.place("dc-source", 40 * i, 40, { value: "5 V" })
    b.wire(battery, "+", servo, "VCC")
    b.wire(battery, "-", servo, "GND")
    b.wire(signal, "+", servo, "SIG")
    return servo
  })
  b.wire(servos[0], "GND", signal, "-")
  wire(b, [servos[1], "GND"], [signal, "-"])
  if (reversed) b.doc.objects.reverse()
  const { digital } = started(b.doc).run(0.045)
  const pulses = servos.map(({ id }) => (digital[id] as ServoSnapshot).pulse)
  return pulses.map((seconds) => seconds && Math.round(seconds * 1e6))
}

function ticksOfANucleo(): string {
  const b = builder(GRID)
  const board = b.place("nucleo-f429zi", 0, 0, { firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") })
  const adapter = b.place("usb-uart-cp2102", 120, 0)
  b.wire(board, "VCP-TX", adapter, "RXD")
  through("ammeter", {}, ["+", "-"])(b, [adapter, "GND"], [board, "CN8-11"])
  const { loop, run } = started(b.doc)
  const port = `${adapter.id}:TXD`
  loop.setPortLines(port, { open: true })
  loop.setPortFormat(port, 115200, "8N1")
  return run(1.2).ports[port].text
}

function typedThroughAnAmmeter(reversed: boolean): string[] {
  const b = builder(GRID)
  const adapters = [0, 60].map((x) => b.place("usb-uart-cp2102", x, 0))
  const [here, there] = adapters
  b.wire(here, "TXD", there, "RXD")
  b.wire(there, "TXD", here, "RXD")
  through("ammeter", {}, ["+", "-"])(b, [here, "GND"], [there, "GND"])
  if (reversed) b.doc.objects.reverse()
  const { loop, run } = started(b.doc)
  const [atHere, atThere] = adapters.map(({ id }) => `${id}:TXD`)
  const typed = () => {
    for (const port of [atHere, atThere]) {
      loop.setPortLines(port, { open: true })
      loop.setPortFormat(port, 1e6, "8N1")
    }
    run(0.01)
    loop.sendSerial(atHere, "from here")
    loop.sendSerial(atThere, "from there")
    const { ports } = run(0.01)
    return [ports[atHere].text, ports[atThere].text]
  }
  const first = typed()
  loop.restart()
  return [...first, ...typed()]
}

describe("a signal", () => {
  it.each(RETURNS)("whose ground comes back through $link: heard $hears, whichever part is drawn first", ({ hears, wire }) => {
    for (const reversed of [false, true]) expect.soft(microsecondsHeard(wire, reversed), `wired, linked and stray servo, drawn in ${reversed ? "reverse" : "this"} order`).toEqual([1753, hears ? 1753 : null, null])
  })

  it("typed at 1 Mbaud arrives both ways across an ammeter between grounds, and again after a restart", () => {
    for (const reversed of [false, true]) expect.soft(typedThroughAnAmmeter(reversed)).toEqual(["from there", "from here", "from there", "from here"])
  })

  it("from an STM32's USART arrives whole through an ammeter in the ground", () => {
    expect(ticksOfANucleo()).toMatch(/^tick 0\r\n((tick|Крок) \d+\r\n)+$/)
  })
})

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
