import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

const blink = path.resolve(import.meta.dirname, "../../firmware/esp8266/build/Blink.ino.elf")

function bench(opts: { enable?: boolean; io15?: boolean } = {}) {
  const b = builder(GRID)
  const esp = b.place("esp-12e", 0, 0, { firmware: "Blink.elf", firmwareData: readFileSync(blink).toString("base64") })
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
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  const seen = new Set<string>()
  for (let t = 20; t <= 800; t += 20) {
    loop.advance(t)
    seen.add(loop.snapshot()!.pinVoltage[pinKey(esp.id, "IO2")] > 2 ? "high" : "low")
  }
  const s = loop.snapshot()!
  return { seen: [...seen].sort(), vcc: s.pinVoltage[pinKey(esp.id, "VCC")], mcu: s.mcus[esp.id] }
}

describe.skipIf(!existsSync(blink))("ESP-12E on its own", () => {
  it("runs from an NCP1117 with EN pulled up and IO15 pulled down", () => {
    const b = bench()
    expect(b.vcc).toBeCloseTo(3.3, 1)
    expect(b.mcu.halted).toBeNull()
    expect(b.seen).toEqual(["high", "low"])
  })
  it("stays off while EN floats", () => {
    expect(bench({ enable: false }).seen).toEqual(["high"])
  })
  it("does not start the sketch without the IO15 pull-down, and says why", () => {
    const b = bench({ io15: false })
    expect(b.seen).toEqual(["high"])
    expect(b.mcu.faults[0]).toContain("GPIO15")
  })
})
