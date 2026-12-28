/** @module-tag needs-esp8266 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { runtimeProblems } from "@/components/explorer/problems"
import { ESP8266EX_1MB } from "@/mcu/esp8266/chip"
import { Esp8266 } from "@/mcu/esp8266/mcu"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { buffer } from "../lib/firmware"

const clock = readFileSync(path.resolve(import.meta.dirname, "../../firmware/prebuilt/esp-clock.DD1.elf")).toString("base64")
const sketch = path.resolve(import.meta.dirname, "../../firmware/esp8266/build/Esp01.ino.elf")

function bench(id: string, opts: { enable?: boolean; io0?: boolean; led?: boolean } = {}) {
  const b = builder(GRID)
  const esp = b.place(id, 0, 0, { firmware: "clock.elf", firmwareData: clock })
  const supply = b.place("supply", -14, 4, { value: "V1", voltage: "3.3" })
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
  for (let t = 5; t <= 400; t += 5) loop.advance(t)
  const s = loop.snapshot()!
  return { v: (pin: string) => s.pinVoltage[pinKey(esp.id, pin)], mcu: s.mcus[esp.id], objects: b.doc.objects, id: esp.id }
}

/** The current through each LED of a module without a program, one of its pins held low or high. */
function lamps(id: string, pin: string, low: boolean) {
  const b = builder(GRID)
  const esp = b.place(id, 0, 0)
  const supply = b.place("supply", -14, 4, { voltage: "3.3" })
  const ground = b.place("ground", 4, 30)
  b.wire(supply, "V", esp, "VCC")
  b.wire(esp, "GND", ground, "GND")
  b.wire(esp, pin, low ? ground : supply, low ? "GND" : "V")
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setRunning(true)
  loop.advance(0)
  loop.advance(20)
  const amps = (part: string) => loop.snapshot()!.parts[partKey(esp.id, part)]?.amps ?? 0
  return { power: amps("PWR"), signal: amps("LED") }
}

describe("esp-01", () => {
  it("lights its power LED always, and its blue LED while TXD is low", () => {
    const [low, high] = [lamps("esp-01", "TXD", true), lamps("esp-01", "TXD", false)]
    expect.soft(low.power).toBeGreaterThan(0)
    expect.soft(high.power).toBeGreaterThan(0)
    expect.soft(low.signal).toBeGreaterThan(0)
    expect.soft(high.signal).toBeCloseTo(0, 7)
  })
  it("the ESP-01S lights its LED while IO2 is low", () => {
    expect(lamps("esp-01s", "IO2", true).signal).toBeGreaterThan(0)
    expect(lamps("esp-01s", "IO2", false).signal).toBeCloseTo(0, 7)
  })
  it("the ESP-01S runs from 3.3 V alone, its own resistors holding EN and IO0 high", () => {
    const b = bench("esp-01s")
    expect(b.mcu.halted).toBeNull()
    expect(b.mcu.faults).toEqual([])
    expect(b.mcu.instructions).toBeGreaterThan(5e5)
    expect(b.v("EN")).toBeGreaterThan(3)
    expect(b.v("IO0")).toBeGreaterThan(3)
  })
  it("the ESP-01 stays off until EN is pulled up", () => {
    expect(bench("esp-01").mcu.instructions).toBe(0)
    expect(bench("esp-01", { enable: true }).mcu.instructions).toBeGreaterThan(5e5)
  })
  it("warns that an LED from IO2 to ground may keep a real board from starting", () => {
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
    expect(b.mcu.faults[0]).toContain("GPIO0")
  })
  it("refuses a program bigger than its 1 MB of flash", () => {
    const big = new Uint8Array(0x100001).fill(0xff)
    big.set([0xe9, 0, 3, 0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xef])
    expect(() => new Esp8266(ESP8266EX_1MB.flash).load(big.buffer, "big.bin")).toThrow("larger than the 1 MB flash")
  })
  it("tells a sketch it has 1 MB of flash", () => {
    const m = new Esp8266(ESP8266EX_1MB.flash)
    m.load(buffer(readFileSync(sketch)))
    m.gpio.wired = 1 << 15
    m.gpio.setExternal(15, false)
    m.runUntil(0.6)
    expect(m.serial).toContain("flash 1048576 of 1048576")
  })
})
