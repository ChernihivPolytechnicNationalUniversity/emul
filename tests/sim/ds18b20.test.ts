/**
 * The DS18B20 model (src/sim/ds18b20.ts) against its data sheet (ADI 19-7487), driven by a master
 * with the Arduino OneWire library's timings: the power-on scratchpad, the temperature register's
 * format (Table 1's examples), tCONV by resolution polled with read slots, READ POWER SUPPLY,
 * COPY SCRATCHPAD and RECALL E² across a power cycle, ALARM SEARCH, and parasite power — a
 * conversion starved through a resistor pull-up leaves 85 °C in the register.
 */
import { describe, expect, it } from "vitest"
import { crc8 } from "@/sim/onewire"
import { DS18B20_TCONV, Ds18b20, ds18b20Celsius, ds18b20Raw, parseSerial } from "@/sim/ds18b20"
import { ARDUINO_ONEWIRE, OneWireTestMaster } from "../lib/onewire-master"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { staticProblems } from "@/components/explorer/problems"

/** A sensor powered as wired: VDD at `vdd`, DQ at `dq` volts (parasite: VDD 0). */
function sensor(opts: { vdd?: number; serial?: string; temperature?: number } = {}) {
  const d = new Ds18b20("U1", { serial: opts.serial ?? "000000A1B2C3", temperature: String(opts.temperature ?? 25) })
  d.reset()
  power(d, opts.vdd ?? 5, 5, 0)
  return d
}
function power(d: Ds18b20, vdd: number, dq: number, time: number) {
  d.senseSupply(vdd, (pin) => (pin === "DQ" ? dq : NaN), time)
}

function readScratchpad(m: OneWireTestMaster) {
  m.reset()
  m.writeByte(0xcc)
  m.writeByte(0xbe)
  return Array.from({ length: 9 }, () => m.readByte())
}

/** CONVERT T, then read slots until one reads 1; the time it took. */
function convertPolling(m: OneWireTestMaster) {
  m.reset()
  m.writeByte(0xcc)
  m.writeByte(0x44)
  const from = m.time
  while (!m.readBit()) m.wait(1e-3)
  return m.time - from
}

describe("DS18B20 temperature register", () => {
  it.each([
    [125, 0x07d0],
    [85, 0x0550],
    [25.0625, 0x0191],
    [10.125, 0x00a2],
    [0.5, 0x0008],
    [0, 0x0000],
    [-0.5, 0xfff8],
    [-10.125, 0xff5e],
    [-25.0625, 0xfe6f],
    [-55, 0xfc90],
  ])("%s °C is 0x%s at 12 bits (Table 1)", (c, raw) => {
    expect(ds18b20Raw(c, 12)).toBe(raw)
    expect(ds18b20Celsius(raw)).toBe(c)
  })

  it("fewer bits leave the low ones 0: 9 bits is 0.5 °C a step", () => {
    expect(ds18b20Raw(25.4375, 9)).toBe(0x0190)
    expect(ds18b20Raw(25.4375, 10)).toBe(0x0194)
    expect(ds18b20Raw(25.4375, 11)).toBe(0x0196)
  })

  it("a serial is printed most significant first", () => {
    expect(parseSerial("000000A1B2C3")).toEqual([0xc3, 0xb2, 0xa1, 0, 0, 0])
    expect(parseSerial("nope")).toBeNull()
  })
})

describe("DS18B20 on the line", () => {
  it("powers on with 85 °C, the factory TH/TL and 12 bits, the CRC good", () => {
    const m = new OneWireTestMaster([sensor()])
    const pad = readScratchpad(m)
    expect.soft(pad.slice(0, 8)).toEqual([0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10])
    expect.soft(pad[8], "CRC").toBe(crc8(pad, 8))
  })

  it("READ ROM: family 0x28, the serial, its CRC", () => {
    const m = new OneWireTestMaster([sensor()])
    m.reset()
    m.writeByte(0x33)
    const rom = Array.from({ length: 8 }, () => m.readByte())
    expect(rom.slice(0, 7)).toEqual([0x28, 0xc3, 0xb2, 0xa1, 0, 0, 0])
    expect(rom[7]).toBe(crc8(rom, 7))
  })

  it.each([
    [0x1f, 9, 0],
    [0x3f, 10, 1],
    [0x5f, 11, 2],
    [0x7f, 12, 3],
  ])("config 0x%s: %s bits, polled done after tCONV", (config, bits, k) => {
    const d = sensor({ temperature: 23.4375 })
    const m = new OneWireTestMaster([d])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x4e)
    for (const b of [0x4b, 0x46, config]) m.writeByte(b)
    const took = convertPolling(m)
    expect.soft(took).toBeGreaterThanOrEqual(DS18B20_TCONV[k])
    expect.soft(took).toBeLessThan(DS18B20_TCONV[k] + 2e-3)
    const pad = readScratchpad(m)
    expect.soft(pad[4], "config").toBe(config)
    expect.soft(ds18b20Celsius(pad[0] | (pad[1] << 8)), "reading").toBe(ds18b20Celsius(ds18b20Raw(23.4375, bits as 9 | 10 | 11 | 12)))
    expect.soft(pad[8], "CRC").toBe(crc8(pad, 8))
  })

  it("READ POWER SUPPLY: externally powered answers 1, parasite-powered pulls the slot low", () => {
    const ext = new OneWireTestMaster([sensor()])
    ext.reset()
    ext.writeByte(0xcc)
    ext.writeByte(0xb4)
    expect.soft(ext.readBit(), "external").toBe(true)
    const par = new OneWireTestMaster([sensor({ vdd: 0 })])
    par.reset()
    par.writeByte(0xcc)
    par.writeByte(0xb4)
    expect.soft(par.readBit(), "parasite").toBe(false)
  })

  it("COPY SCRATCHPAD keeps TH, TL and the resolution over a power cycle; a bare write does not", () => {
    const d = sensor()
    const m = new OneWireTestMaster([d])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x4e)
    for (const b of [0x1e, 0x05, 0x3f]) m.writeByte(b)
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x48)
    m.wait(11e-3)
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x4e)
    for (const b of [0x00, 0x00, 0x1f]) m.writeByte(b)
    power(d, 0, 0, m.time)
    power(d, 5, 5, m.time + 1e-3)
    m.wait(2e-3)
    const pad = readScratchpad(m)
    expect(pad.slice(0, 5)).toEqual([0x50, 0x05, 0x1e, 0x05, 0x3f])
  })

  it("ALARM SEARCH finds only the sensor past its limits after a conversion", () => {
    const hot = sensor({ serial: "000000000001", temperature: 80 })
    // Factory limits TH +75, TL +70: 72 °C is inside them, 80 °C above.
    const ok = sensor({ serial: "000000000002", temperature: 72 })
    const m = new OneWireTestMaster([hot, ok])
    expect(m.search(0xec), "nothing converted yet").toEqual([])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x44)
    m.wait(0.76)
    const found = m.search(0xec)
    expect(found.map((r) => r[1])).toEqual([0x01])
  })
})

describe("DS18B20 on parasite power", () => {
  it("with a strong pull-up through tCONV it converts", () => {
    const d = sensor({ vdd: 0, temperature: 21.5 })
    const m = new OneWireTestMaster([d])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x44)
    power(d, 0, 4.95, m.time + 0.1)
    m.wait(0.76)
    expect(readScratchpad(m).slice(0, 2)).toEqual([0x58, 0x01])
    expect(d.snapshot().power).toBe("parasite")
  })

  it("starved through a 4.7 kΩ pull-up DQ sags under the die's reset level: it resets, 85 °C, and the sensor says why", () => {
    const d = sensor({ vdd: 0, temperature: 21.5 })
    const m = new OneWireTestMaster([d])
    m.reset()
    m.writeByte(0xcc)
    m.writeByte(0x44)
    // Sensed every solver step on the bench: here once, 1 ms into the conversion.
    power(d, 0, 2.6, m.time + 1e-3)
    m.wait(0.76)
    expect.soft(readScratchpad(m).slice(0, 2)).toEqual([0x50, 0x05])
    expect.soft(d.snapshot().warnings.join()).toMatch(/strong pull-up/)
  })
})

describe("DS18B20 problems on the bench", () => {
  function line(opts: { pullUp: boolean; serials: (string | undefined)[]; vdd?: boolean }) {
    const b = builder(GRID)
    const rail = b.place("supply", 0, 0, { value: "+5V", voltage: "5 V" })
    const gnd = b.place("ground", 0, 40)
    const sensors = opts.serials.map((serial, i) => b.place("ds18b20", 10 + i * 8, 20, serial ? { serial } : {}))
    for (const s of sensors) {
      if (opts.vdd !== false) b.wire(rail, "V", s, "VDD")
      b.wire(s, "GND", gnd, "GND")
    }
    for (let i = 1; i < sensors.length; i++) b.wire(sensors[i - 1], "DQ", sensors[i], "DQ")
    const mcu = b.place("resistor", 40, 0, { value: "1 kΩ", power: "0.25" })
    b.wire(mcu, "1", sensors[0], "DQ")
    if (opts.pullUp) {
      const r = b.place("resistor", 30, 0, { value: "4.7 kΩ", power: "0.25" })
      b.wire(r, "1", rail, "V")
      b.wire(r, "2", sensors[0], "DQ")
    }
    return { sensors, problems: staticProblems(b.doc.objects, wiringOf(new WireGraph(), { ...b.doc, objects: [...b.doc.objects], wires: [...b.doc.wires] }).nets) }
  }
  const titles = (p: { title: string }[]) => p.map((x) => x.title)

  it("DQ with no resistor up to a supply is an error; with 4.7 kΩ it is not", () => {
    expect.soft(titles(line({ pullUp: false, serials: [undefined] }).problems)).toEqual([expect.stringMatching(/^No pull-up on .*DQ/)])
    expect.soft(line({ pullUp: true, serials: [undefined] }).problems).toEqual([])
  })

  it("two sensors with one serial on the line are an error; derived serials differ", () => {
    expect.soft(titles(line({ pullUp: true, serials: ["0000000000AA", "0000000000AA"] }).problems)).toEqual(["Two sensors share a ROM code"])
    expect.soft(line({ pullUp: true, serials: [undefined, undefined, undefined] }).problems).toEqual([])
  })

  it("VDD open is neither power: a warning that names both ways", () => {
    const p = line({ pullUp: true, serials: [undefined], vdd: false }).problems
    expect(p.map((x) => [x.severity, x.title, x.fix])).toEqual([["warning", expect.stringMatching(/VDD left open/), "Wire VDD to 3.3–5 V, or to ground for parasite power."]])
  })
})

describe("DS18B20 as a genuine part behaves (Petrich, family A1)", () => {
  it("byte 6 is 0x0C at power-on and 0x10 − (LSB & 0x0F) after a conversion — what DallasTemperature 4.0.6 tells 85 °C apart by", () => {
    const d = sensor({ temperature: 25.0625 })
    const m = new OneWireTestMaster([d])
    expect.soft(readScratchpad(m)[6], "power-on").toBe(0x0c)
    convertPolling(m)
    const pad = readScratchpad(m)
    expect.soft(pad.slice(0, 2), "25.0625 °C").toEqual([0x91, 0x01])
    expect.soft(pad[6], "0x10 − 1").toBe(0x0f)
    expect.soft(pad[8]).toBe(crc8(pad, 8))
  })

  it("a reset longer than 960 µs on parasite power resets the part: 85 °C again", () => {
    const d = sensor({ vdd: 0, temperature: 30 })
    const normal = new OneWireTestMaster([d])
    normal.reset()
    normal.writeByte(0xcc)
    normal.writeByte(0x44)
    power(d, 0, 4.95, normal.time + 0.1)
    normal.wait(0.76)
    expect.soft(readScratchpad(normal).slice(0, 2), "converted").toEqual([0xe0, 0x01])
    // The same line, the master's reset now 1.2 ms long.
    power(d, 0, 4.95, normal.time)
    Object.assign(normal, { timing: { ...ARDUINO_ONEWIRE, resetLow: 1.2e-3 } })
    expect.soft(readScratchpad(normal).slice(0, 2), "after the long reset").toEqual([0x50, 0x05])
  })
})
