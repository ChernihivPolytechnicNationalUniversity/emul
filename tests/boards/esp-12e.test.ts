import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey, pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

/** Counts out loud into a shift register: its data line on IO13 rests at the count's last bit, a new one every 250 ms. */
const counter = readFileSync(path.resolve(import.meta.dirname, "../../firmware/prebuilt/esp-counter.U1.elf")).toString("base64")

function bench(opts: { enable?: boolean; io15?: boolean; io2Low?: boolean } = {}) {
  const b = builder(GRID)
  const esp = b.place("esp-12e", 0, 0, { firmware: "counter.elf", firmwareData: counter })
  const supply = b.place("supply", -24, 0, { value: "V1", voltage: "5" })
  const reg = b.place("ncp1117", -16, 0, { vout: "3.3" })
  const ground = b.place("ground", -16, 16)
  b.wire(supply, "V", reg, "IN")
  b.wire(reg, "GND", ground, "GND")
  b.wire(reg, "OUT", esp, "VCC")
  b.wire(esp, "GND", ground, "GND")
  const pull = (pin: string, x: number) => {
    const r = b.place("resistor", x, 24, { value: "10 kΩ" })
    b.wire(esp, pin, r, "1")
    return r
  }
  if (opts.enable !== false) {
    b.wire(pull("EN", -8), "2", reg, "OUT")
  }
  if (opts.io15 !== false) {
    b.wire(pull("IO15", 16), "2", ground, "GND")
  }
  b.wire(pull("IO13", 24), "2", ground, "GND") // an open pin has no net to read
  if (opts.io2Low) b.wire(esp, "IO2", ground, "GND")
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  const seen = new Set<string>()
  for (let t = 20; t <= 800; t += 20) {
    loop.advance(t)
    seen.add(loop.snapshot()!.pinVoltage[pinKey(esp.id, "IO13")] > 2 ? "high" : "low")
  }
  const s = loop.snapshot()!
  return { counts: seen.size === 2, lamp: s.parts[partKey(esp.id, "LED")]?.amps ?? 0, vcc: s.pinVoltage[pinKey(esp.id, "VCC")], mcu: s.mcus[esp.id] }
}

describe("esp-12e", () => {
  it("runs from an NCP1117 with EN pulled up and IO15 pulled down", () => {
    const b = bench()
    expect(b.vcc).toBeCloseTo(3.3, 1)
    expect(b.mcu.halted).toBeNull()
    expect(b.counts).toBe(true)
  })
  it("stays off while EN floats", () => {
    const b = bench({ enable: false })
    expect(b.counts).toBe(false)
    expect(b.mcu.instructions).toBe(0)
  })
  it("does not start the sketch without the IO15 pull-down, and says why", () => {
    const b = bench({ io15: false })
    expect(b.counts).toBe(false)
    expect(b.mcu.faults[0]).toContain("GPIO15")
  })
  it("lights its LED while IO2 is low", () => {
    expect(bench({ enable: false, io2Low: true }).lamp).toBeGreaterThan(0)
    expect(bench({ enable: false }).lamp).toBeCloseTo(0, 7)
  })
})
