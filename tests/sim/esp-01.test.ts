import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { runtimeProblems } from "@/components/explorer/problems"
import { ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

const sketch = path.resolve(import.meta.dirname, "../../firmware/esp8266/build/Esp01.ino.elf")

function bench(id: string, opts: { enable?: boolean; io0?: boolean; led?: boolean; volts?: string } = {}) {
  const b = builder(GRID)
  const esp = b.place(id, 0, 0, { firmware: "Esp01.elf", firmwareData: readFileSync(sketch).toString("base64") })
  const supply = b.place("supply", -14, 4, { value: "V1", voltage: opts.volts ?? "3.3" })
  const ground = b.place("ground", 4, 30)
  b.wire(supply, "V", esp, "VCC")
  b.wire(esp, "GND", ground, "GND")
  if (opts.enable) {
    const r = b.place("resistor", -8, 24, { value: "10 kΩ" })
    b.wire(esp, "EN", r, "1")
    b.wire(r, "2", supply, "V")
    const up = b.place("resistor", 20, 24, { value: "10 kΩ" })
    b.wire(esp, "IO2", up, "1")
    b.wire(up, "2", supply, "V")
  }
  if (opts.io0) b.wire(esp, "IO0", ground, "GND")
  if (opts.led) {
    const r = b.place("resistor", 20, 24, { value: "330 Ω" })
    const led = b.place("led", 26, 24)
    b.wire(esp, "IO2", r, "1")
    b.wire(r, "2", led, "1")
    b.wire(led, "2", ground, "GND")
  }
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  const io2 = new Set<string>()
  for (let t = 5; t <= 800; t += 5) {
    loop.advance(t)
    const v = loop.snapshot()!.pinVoltage
    io2.add(v[pinKey(esp.id, "IO2")] > 2 ? "high" : "low")
  }
  const s = loop.snapshot()!
  return { started: s.mcus[esp.id].instructions > 0, io2: [...io2].sort(), v: (pin: string) => s.pinVoltage[pinKey(esp.id, pin)], mcu: s.mcus[esp.id], objects: b.doc.objects, id: esp.id }
}

it.each([true, false])("the ESP-01 power and TXD LEDs with TXD low = %s", (low) => {
  const b = builder(GRID)
  const esp = b.place("esp-01", 0, 0)
  const supply = b.place("supply", -14, 4, { voltage: "3.3" })
  const ground = b.place("ground", 4, 30)
  b.wire(supply, "V", esp, "VCC")
  b.wire(esp, "GND", ground, "GND")
  b.wire(esp, "TXD", low ? ground : supply, low ? "GND" : "V")
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setRunning(true)
  loop.advance(0)
  loop.advance(20)
  const parts = loop.snapshot()!.parts
  expect.soft(parts[partKey(esp.id, "PWR")]?.amps).toBeGreaterThan(0)
  const current = parts[partKey(esp.id, "LED")]?.amps
  if (low) expect(current).toBeGreaterThan(0)
  else expect(current ?? 0).toBeCloseTo(0, 7)
})

describe.skipIf(!existsSync(sketch))("ESP-01S and ESP-01", () => {
  it("an ESP-01S runs from 3.3 V alone and blinks IO2", () => {
    const b = bench("esp-01s")
    expect(b.mcu.halted).toBeNull()
    expect(b.io2).toEqual(["high", "low"])
    expect(b.v("EN")).toBeGreaterThan(3)
    expect(b.v("IO0")).toBeGreaterThan(3)
  })
  it("an ESP-01 stays off until EN is pulled up", () => {
    expect(bench("esp-01").started).toBe(false)
    const b = bench("esp-01", { enable: true })
    expect(b.started).toBe(true)
    expect(b.io2).toEqual(["high", "low"])
  })
  it("an LED from IO2 to ground leaves a boot pin between levels: it runs here, with a warning for a real board", () => {
    const problems = (opts: { led?: boolean }) => {
      const { mcu, objects, id } = bench("esp-01s", opts)
      expect(mcu.instructions).toBeGreaterThan(0)
      return runtimeProblems(objects, { live: true, converged: true, damage: {}, mcu: (o) => (o === id ? mcu : undefined) })
    }
    expect(problems({})).toEqual([])
    const [problem, ...rest] = problems({ led: true })
    expect(rest).toEqual([])
    expect(problem.severity).toBe("warning")
    expect(problem.title).toMatch(/may not start on a real board$/)
    expect(problem.detail).toMatch(/^GPIO2 at 1\.\d\d V at reset/)
  })
  it("IO0 to ground at power-up waits for an upload and says why", () => {
    const b = bench("esp-01s", { io0: true })
    expect(b.io2).toEqual(["high"])
    expect(b.mcu.faults[0]).toContain("GPIO0")
  })
  it("boots with an I²C display on its boot pins, let out of reset late by the capacitor on RST", () => {
    const b = builder(GRID)
    const esp = b.place("esp-01", 0, 0, { firmware: "Esp01.elf", firmwareData: readFileSync(sketch).toString("base64") })
    const supply = b.place("supply", -14, 0, { value: "+3V3", voltage: "3.3 V" })
    const up = (pin: string, y: number) => {
      const r = b.place("resistor", -10, y, { value: "10 kΩ" })
      b.wire(supply, "V", r, "1", [[-13, y + 1]])
      b.wire(r, "2", esp, pin, pin === "RST" ? [[-3, y + 1], [-3, 9]] : [])
    }
    b.wire(supply, "V", esp, "VCC", [[-13, 4]])
    up("EN", 7)
    up("RST", 12)
    b.wire(esp, "GND", b.place("ground", -5, 6), "GND")
    const oled = b.place("oled-ssd1306-i2c", 20, 14)
    b.wire(oled, "VCC", supply, "V", [[25, -3], [-13, -3]])
    b.wire(oled, "GND", b.place("ground", 19, 10), "GND", [[23, 9], [20, 9]])
    b.wire(esp, "IO0", oled, "SDA", [[29, 7]])
    b.wire(esp, "IO2", oled, "SCL", [[27, 8]])
    const loop = new SimLoop()
    loop.setDoc(b.doc)
    loop.setParts(b.doc.parts)
    loop.setRunning(true)
    for (let t = 0; t <= 100; t += 5) loop.advance(t)
    const mcu = loop.snapshot()!.mcus[esp.id]
    expect(mcu.faults).toEqual([])
    expect(mcu.instructions).toBeGreaterThan(0)
  })
  it("the sketch finds 1 MB of flash, and a bigger program is refused", () => {
    const load = (chip = ESP8266EX_1MB, name = sketch) => {
      const m = new Esp8266(chip.flash)
      const f = readFileSync(name)
      m.load(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer)
      m.gpio.wired = 1 << 15
      m.gpio.setExternal(15, false)
      return m
    }
    const m = load()
    m.runUntil(0.6)
    expect(m.serial).toContain("flash 1048576 of 1048576")
    const big = new Uint8Array(0x100001).fill(0xff)
    big.set([0xe9, 0, 3, 0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xef])
    expect(() => new Esp8266(ESP8266EX_1MB.flash).load(big.buffer, "big.bin")).toThrow("larger than the 1 MB flash")
  })
})
