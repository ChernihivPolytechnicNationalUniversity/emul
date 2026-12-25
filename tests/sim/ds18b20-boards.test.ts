/**
 * A DS18B20 on the bench with real firmware, end to end through the loop, the wiring and the
 * analog solver:
 *
 *   - Arduino Nano, DallasTemperature 4.0.6 Simple.ino on OneWire 2.3.8 (built by
 *     `pnpm firmware-arduino`): DQ on D2 with 4.7 kΩ to 5 V; it prints the temperature set on the
 *     part, follows a change, and without the pull-up finds nothing (−127, "Could not read").
 *   - WeAct Black Pill F411, firmware/stm32/onewire-uart (`pnpm firmware-stm32`): USART1 in
 *     single-wire half-duplex on PA9 (HAL_HalfDuplex_Init), the reset as 0xF0 at 9600 baud and
 *     the bits as bytes at 115200 — presence, the conversion polled, the scratchpad's CRC good.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { nanoDs18b20 } from "@/schematic/examples/nano-ds18b20"
import { SimLoop } from "@/sim/loop"
import type { Ds18b20Snapshot } from "@/sim/ds18b20"
import { FIRMWARE } from "../lib/firmware"

function elf(path: string, hint: string) {
  if (!existsSync(path)) throw new Error(`${path} is missing — build it with \`${hint}\``)
  return readFileSync(path).toString("base64")
}

function run(doc: Schematic) {
  const loop = new SimLoop()
  let current = doc
  loop.setDoc(current)
  loop.setParts(current.parts)
  loop.setRunning(true)
  let clock = 0
  return {
    loop,
    advance(seconds: number, each?: () => boolean | void) {
      const end = clock + seconds * 1000
      while (clock < end - 1e-9) {
        clock = Math.min(end, clock + 10)
        loop.advance(clock)
        if (each?.()) return
      }
    },
    setProps(object: PlacedObject, props: Record<string, string>) {
      current = { ...current, objects: current.objects.map((o) => (o.id === object.id ? { ...o, props: { ...o.props, ...props } } : o)) }
      loop.setDoc(current)
    },
  }
}

/** Nano header pins (J1: TX1…D12, J2: VIN…D13). */
const NANO = { D2: "J1-5", "5V": "J2-4", GND: "J2-2" }

function nanoBench(opts: { pullUp: boolean; temperature: string; parasite?: boolean }) {
  const b = builder(GRID)
  const nano = b.place("arduino-nano", 0, 0, { firmware: "ds18b20-simple.elf", firmwareData: elf(join(FIRMWARE, "arduino", "build", "ds18b20-simple.elf"), "pnpm firmware-arduino") })
  const term = b.place("serial-terminal", 4, -10, { baud: "9600" })
  b.wire(nano, "VCP-TX", term, "RX")
  b.wire(nano, "VCP-RX", term, "TX")
  const ds = b.place("ds18b20", 30, 20, { temperature: opts.temperature })
  b.wire(nano, opts.parasite ? NANO.GND : NANO["5V"], ds, "VDD")
  b.wire(nano, NANO.GND, ds, "GND")
  b.wire(nano, NANO.D2, ds, "DQ")
  if (opts.pullUp) {
    const r = b.place("resistor", 40, 10, { value: "4.7 kΩ", power: "0.25" })
    b.wire(r, "1", nano, NANO["5V"])
    b.wire(r, "2", ds, "DQ")
  }
  const sim = run(b.doc)
  const text = () => (sim.loop.snapshot()!.terminals[term.id]?.text ?? "") as string
  const sensor = () => sim.loop.snapshot()!.digital[ds.id] as Ds18b20Snapshot
  return { ...sim, ds, text, sensor }
}

describe("DS18B20 on an Arduino Nano: DallasTemperature Simple.ino", () => {
  it("prints the temperature set on the part, and the new one after a change", () => {
    const t = nanoBench({ pullUp: true, temperature: "23.5" })
    t.advance(4, () => /device 1 \(index 0\) is: -?\d+\.\d\d\r\n/.test(t.text()))
    expect.soft(t.text()).toContain("Temperature for the device 1 (index 0) is: 23.50")
    expect.soft(t.sensor().power, "powered from 5 V").toBe("external")
    t.setProps(t.ds, { temperature: "-10.125" })
    const before = t.text().length
    t.advance(6, () => /is: -10\.\d\d\r\n/.test(t.text().slice(before)))
    // 12 bits: −10.125 exactly; Serial.println(float) prints two decimals.
    expect.soft(t.text().slice(before)).toContain("is: -10.13")
  }, 120_000)

  it("on parasite power (VDD to GND) the library finds it out with READ POWER SUPPLY and holds DQ high itself through the conversion", () => {
    const t = nanoBench({ pullUp: true, temperature: "36.6", parasite: true })
    t.advance(5, () => /device 1 \(index 0\) is: -?\d+\.\d\d\r\n/.test(t.text()))
    expect.soft(t.sensor().power).toBe("parasite")
    expect.soft(t.sensor().starved, "OneWire's write(0x44, power=1): a strong pull-up").toBe(false)
    expect.soft(t.text()).toContain("is: 36.63")
  }, 120_000)

  it("without the pull-up nobody answers the reset: the sketch says it could not read", () => {
    const t = nanoBench({ pullUp: false, temperature: "23.5" })
    t.advance(4, () => /Could not read temperature data\r\n/.test(t.text()))
    expect(t.text()).toContain("Error: Could not read temperature data")
  }, 120_000)
})

/**
 * The board reset in the middle of 1-Wire traffic (its RESET button; the PC's DTR does the same):
 * the sensor may be holding DQ low in a read slot just then. Two loop bugs showed here, both on the
 * Computer tab as "Could not read temperature data" for ever after: the button's contact rebuilt the
 * digital nets and the sensor's planned release landed on the old net object, leaving DQ low; and a
 * core leaving reset kept the input latch it had, not the line's level.
 */
describe("DS18B20 on the Nano example, the board reset mid-transfer", () => {
  it.each(["000000000001", "00FFFFFFFFFF", "00123456789A", "0000000000FF", "00C2C2F14B9F"])("serial %s: the sketch starts over and reads the sensor again", (serial) => {
    const doc = nanoDs18b20.build(GRID)
    const u = doc.objects.find((o) => o.def === "arduino-nano")!
    u.props = { ...u.props, firmwareData: elf(join(FIRMWARE, "prebuilt", "nano-ds18b20.U1.elf"), "pnpm example-firmware-avr nano-ds18b20") }
    const ds = doc.objects.find((o) => o.def === "ds18b20")!
    ds.props = { ...ds.props, serial }
    const term = doc.objects.find((o) => o.def === "serial-terminal")!
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    let ms = 0
    const to = (end: number) => {
      for (; ms <= end; ms += 10) loop.advance(ms)
    }
    // 0.3 s: the first conversion is being polled, read slot after read slot.
    to(300)
    loop.setParts({ ...doc.parts, [partKey(u.id, "RESET")]: { pressed: true } })
    to(320)
    loop.setParts({ ...doc.parts, [partKey(u.id, "RESET")]: { pressed: false } })
    to(3000)
    const text = loop.snapshot()!.terminals[term.id].text
    const restarted = text.slice(text.lastIndexOf("Library Demo"))
    expect(restarted).toContain("Temperature for the device 1 (index 0) is: 22.00")
    expect(restarted).not.toContain("Could not read")
  }, 120_000)
})

/** Black Pill header: P1-2 G, P1-3 3V3; P2-6 A9 (PA9, USART1_TX). */
/**
 * The board reset in the middle of 1-Wire traffic (its RESET button; the PC's DTR does the same):
 * the sensor may be holding DQ low in a read slot just then. Two loop bugs showed here, both on the
 * Computer tab as "Could not read temperature data" for ever after: the button's contact rebuilt the
 * digital nets and the sensor's planned release landed on the old net object, leaving DQ low; and a
 * core leaving reset kept the input latch it had, not the line's level.
 */
describe("DS18B20 on the Nano example, the board reset mid-transfer", () => {
  it.each(["000000000001", "00FFFFFFFFFF", "00123456789A", "0000000000FF", "00C2C2F14B9F"])("serial %s: the sketch starts over and reads the sensor again", (serial) => {
    const doc = nanoDs18b20.build(GRID)
    const u = doc.objects.find((o) => o.def === "arduino-nano")!
    u.props = { ...u.props, firmwareData: elf(join(FIRMWARE, "prebuilt", "nano-ds18b20.U1.elf"), "pnpm example-firmware-avr nano-ds18b20") }
    const ds = doc.objects.find((o) => o.def === "ds18b20")!
    ds.props = { ...ds.props, serial }
    const term = doc.objects.find((o) => o.def === "serial-terminal")!
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    let ms = 0
    const to = (end: number) => {
      for (; ms <= end; ms += 10) loop.advance(ms)
    }
    // 0.3 s: the first conversion is being polled, read slot after read slot.
    to(300)
    loop.setParts({ ...doc.parts, [partKey(u.id, "RESET")]: { pressed: true } })
    to(320)
    loop.setParts({ ...doc.parts, [partKey(u.id, "RESET")]: { pressed: false } })
    to(3000)
    const text = loop.snapshot()!.terminals[term.id].text
    const restarted = text.slice(text.lastIndexOf("Library Demo"))
    expect(restarted).toContain("Temperature for the device 1 (index 0) is: 22.00")
    expect(restarted).not.toContain("Could not read")
  }, 120_000)
})

describe("DS18B20 on the Nano example, started in a bench that is already running", () => {
  const thermometer = () => {
    const doc = nanoDs18b20.build(GRID)
    const u = doc.objects.find((o) => o.def === "arduino-nano")!
    u.props = { ...u.props, firmwareData: elf(join(FIRMWARE, "prebuilt", "nano-ds18b20.U1.elf"), "pnpm example-firmware-avr nano-ds18b20") }
    return { doc, usb: partKey(u.id, "USB"), term: doc.objects.find((o) => o.def === "serial-terminal")!.id }
  }
  const earlier = () => {
    const b = builder(GRID)
    const rail = b.place("supply", 0, 0, { value: "+5V", voltage: "5 V" })
    const r = b.place("resistor", 6, 0, { value: "1 kΩ", power: "0.25" })
    const g = b.place("ground", 14, 6)
    b.wire(rail, "V", r, "1")
    b.wire(r, "2", g, "GND")
    return b.doc
  }
  const finds = (text: string) => {
    expect.soft(text, "the sketch prints the temperature").toContain("Temperature for the device 1 (index 0) is: 22.00")
    expect.soft(text, "no failed reading").not.toContain("Could not read")
  }

  it.each([0, 60, 100, 300])("the sketch finds the sensor when the schematic is loaded %i ms into the run", (at) => {
    const { doc, term } = thermometer()
    const sim = run(at ? earlier() : doc)
    sim.advance(at / 1000)
    if (at) {
      sim.loop.setDoc(doc)
      sim.loop.setParts(doc.parts)
    }
    sim.advance(3)
    finds(sim.loop.snapshot()!.terminals[term].text)
  }, 120_000)

  it.each(["fixed", "adaptive"] as const)("the sketch reads the sensor in %s timing", (mode) => {
    const { doc, term } = thermometer()
    const sim = run(doc)
    sim.loop.setTiming({ mode, precision: 1 })
    sim.advance(3)
    finds(sim.loop.snapshot()!.terminals[term].text)
  }, 120_000)

  it("the sketch finds the sensor after the USB cable is out for 20 ms, 60 ms into the run", () => {
    const { doc, usb, term } = thermometer()
    const sim = run(doc)
    sim.advance(0.06)
    sim.loop.setParts({ ...doc.parts, [usb]: { on: false } })
    sim.advance(0.02)
    sim.loop.setParts({ ...doc.parts, [usb]: { on: true } })
    sim.advance(3)
    finds(sim.loop.snapshot()!.terminals[term].text)
  }, 120_000)
})

/** Black Pill header: P1-2 G, P1-3 3V3; P2-6 A9 (PA9, USART1_TX). */
function blackPill(opts: { parasite?: boolean; temperature: string }) {
  const b = builder(GRID)
  const u = b.place("weact-blackpill-f411", 0, 0, { firmware: "onewire-uart.elf", firmwareData: elf(join(FIRMWARE, "stm32", "build", "onewire-uart.elf"), "pnpm firmware-stm32") })
  const ds = b.place("ds18b20", 30, 20, { temperature: opts.temperature })
  const r = b.place("resistor", 40, 10, { value: "4.7 kΩ", power: "0.25" })
  b.wire(u, opts.parasite ? "P1-2" : "P1-3", ds, "VDD")
  b.wire(u, "P1-2", ds, "GND")
  b.wire(u, "P2-6", ds, "DQ")
  b.wire(r, "1", u, "P1-3")
  b.wire(r, "2", ds, "DQ")
  const sim = run(b.doc)
  type Core = { bus: { read: (a: number, n: number) => number }; firmware: { symbols: { name: string; value: number }[] } }
  const core = () => (sim.loop as unknown as { mcus: Map<string, { mcu: { mcu: Core } }> }).mcus.get(u.id)!.mcu.mcu
  const read = (name: string, n: 1 | 2 | 4) => core().bus.read(core().firmware.symbols.find((s) => s.name === name)!.value, n)
  const sensor = () => sim.loop.snapshot()!.digital[ds.id] as Ds18b20Snapshot
  return { ...sim, read, sensor }
}

describe("DS18B20 on a Black Pill: 1-Wire on USART1 in half-duplex (HDSEL)", () => {
  it("finds the sensor, waits out the conversion and reads a good scratchpad", () => {
    const t = blackPill({ temperature: "31.0625" })
    t.advance(2, () => t.read("readings", 4) >= 1)
    expect.soft(t.read("presence", 4), "presence").toBe(1)
    expect.soft(t.read("readings", 4), "a full read").toBeGreaterThanOrEqual(1)
    expect.soft(t.read("crc_ok", 4), "CRC").toBe(1)
    expect.soft(t.read("raw", 2), "31.0625 °C").toBe(0x01f1)
    expect.soft(t.read("polls", 4), "the 600 ms conversion polled slot by slot (~0.1 ms each)").toBeGreaterThan(4000)
  }, 120_000)

  it("on parasite power the USART's open drain is no strong pull-up: the conversion starves the sensor, 85 °C", () => {
    const t = blackPill({ temperature: "31.0625", parasite: true })
    t.advance(3, () => t.read("readings", 4) >= 2)
    expect.soft(t.sensor().power, "VDD to ground").toBe("parasite")
    expect.soft(t.sensor().starved, "DQ sagged through 4.7 kΩ").toBe(true)
    expect.soft(t.read("crc_ok", 4), "the scratchpad still reads").toBe(1)
    expect.soft(t.read("raw", 2), "the power-on 85 °C").toBe(0x0550)
  }, 120_000)
})
