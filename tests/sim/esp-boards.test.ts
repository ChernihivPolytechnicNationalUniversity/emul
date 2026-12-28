import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import { partKey, pinKey } from "@/schematic/types"
import type { Engine } from "@/sim/engine"
import { SimLoop } from "@/sim/loop"
import { PRECISIONS } from "@/sim/timing"
import { runThrough } from "../lib/loop-trace"

const image = (name: string) => path.resolve(import.meta.dirname, `../../firmware/esp8266/build/${name}.ino.elf`)
const built = existsSync(image("Blink")) && existsSync(image("D1Pins"))
type Place = ReturnType<typeof builder>
type Board = ReturnType<Place["place"]>

function bench(id: string, sketch: string | null, more?: (b: Place, board: Board) => void, usb = true) {
  const b = builder(GRID)
  const board = b.place(id, 0, 0, sketch ? { firmware: `${sketch}.elf`, firmwareData: readFileSync(image(sketch)).toString("base64") } : {})
  b.doc.parts[partKey(board.id, "USB")] = { on: usb }
  more?.(b, board)
  const loop = new SimLoop()
  loop.setDoc(b.doc)
  loop.setParts(b.doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  let clock = 0
  const run = (seconds: number) => {
    for (const end = clock + seconds * 1000; clock < end; ) loop.advance((clock = Math.min(end, clock + 20)))
  }
  const port = `${board.id}:VCP-RX`
  return { board: board.id, loop, run, port, text: () => loop.snapshot()!.ports[port]!.text, v: (pin: string) => loop.snapshot()!.pinVoltage[pinKey(board.id, pin)], mcu: () => loop.snapshot()!.mcus[board.id], damage: () => loop.snapshot()!.damage }
}
const find = (id: string, mcu: string) => getDef(id)!.pins.find((p) => p.mcu === mcu)!.id

const BOARDS = [
  { id: "d1-mini", v33: "L-8", v5: "R-8", rst: "L-1", a0: "L-2", gnd: "R-7" },
  { id: "nodemcu-v3", v33: "L-11", v5: "L-3", rst: "L-13", a0: "L-1", gnd: "L-10" },
  { id: "d1-r1", v33: "POWER-4", v5: "POWER-5", rst: "POWER-3", a0: "AD-1", gnd: "POWER-6" },
  { id: "d1-r2", v33: "POWER-4", v5: "POWER-5", rst: "POWER-3", a0: "AD-1", gnd: "POWER-6" },
]

describe("the 5 V rail at power-up", () => {
  it.each([...BOARDS, { id: "nodemcu-devkit", v5: "J1-15" }])("$id never rises past the port's 5 V", ({ id, v5 }) => {
    const b = bench(id, null)
    const engine = (b.loop as unknown as { engine: Engine }).engine
    const net = engine.net.pinNet.get(pinKey(b.board, v5))!
    let peak = 0
    const step = engine.step.bind(engine)
    engine.step = (...args) => {
      const taken = step(...args)
      peak = Math.max(peak, engine.v[net])
      return taken
    }
    b.run(0.02)
    expect(peak).toBeGreaterThan(4.5)
    expect(peak).toBeLessThan(5.01)
  })
})

describe.each(BOARDS)("$id", ({ id, v33, v5, rst, a0, gnd }) => {
  it("USB gives 3.3 V, the boot pins rest where the schematic pulls them, A0 divides by 3.2", () => {
    const b = bench(id, null, ({ place, wire }, board) => {
      const s = place("supply", -14, 4, { value: "V1", voltage: "3.2" })
      wire(s, "V", board, a0)
      wire(place("ground", -14, 12), "GND", board, gnd)
    })
    b.run(0.1)
    expect(b.v(v33)).toBeCloseTo(3.3, 1)
    expect(b.v(v5)).toBeGreaterThan(4.5)
    for (const pin of [rst, find(id, "GPIO0"), find(id, "GPIO2")]) expect(b.v(pin), pin).toBeGreaterThan(3)
    expect(b.v(find(id, "GPIO15"))).toBeLessThan(0.1)
    expect(b.damage()).toEqual({})
  })
  it("takes 3.3 V on a pin while its own supply still rises, and burns past 3.6 V on 5 V", () => {
    const fed = (voltage: string) => {
      const b = bench(id, null, ({ place, wire }, board) => {
        wire(place("supply", -14, 4, { value: "V1", voltage }), "V", board, find(id, "GPIO13"))
        wire(place("ground", -14, 12), "GND", board, gnd)
      })
      b.run(0.1)
      return Object.values(b.damage()).map((d) => JSON.stringify(d))
    }
    expect(fed("3.3")).toEqual([])
    expect(fed("5").join()).toMatch(/voltage 5\.00 V exceeds the 3\.60 V rating/)
  })
  it("analogRead(A0) follows the voltage on A0 through the divider", () => {
    const knob = readFileSync(path.resolve(import.meta.dirname, "../../firmware/prebuilt/esp-knob.U1.elf")).toString("base64")
    for (const [volts, code] of [["0.8", 256], ["2.4", 768]] as const) {
      const b = bench(id, null, ({ place, wire }, board) => {
        board.props = { firmware: "knob.elf", firmwareData: knob }
        wire(place("supply", -14, 4, { value: "V1", voltage: volts }), "V", board, a0)
        wire(place("ground", -14, 12), "GND", board, gnd)
      })
      b.loop.setPortLines(b.port, { open: true, dtr: false, rts: false })
      b.run(0.8)
      const read = Number(b.text().match(/Knob (\d+)/g)!.at(-1)!.slice(5))
      expect(Math.abs(read - code), `${volts} V reads ${read}`).toBeLessThan(12)
    }
  })
  it("comes up in adaptive timing with its program on it, at every precision", () => {
    const knob = readFileSync(path.resolve(import.meta.dirname, "../../firmware/prebuilt/esp-knob.U1.elf")).toString("base64")
    for (const [precision, { id: name }] of PRECISIONS.entries()) {
      const b = builder(GRID)
      const board = b.place(id, 0, 0, { firmware: "knob.elf", firmwareData: knob })
      b.doc.parts[partKey(board.id, "USB")] = { on: true }
      const loop = runThrough(b.doc, 0.002, { mode: "adaptive", precision })
      expect(loop.snapshot()!.pinVoltage[pinKey(board.id, v33)], name).toBeCloseTo(3.3, 1)
      loop.dispose()
    }
  })
  it.skipIf(!built)("runs a sketch, prints over USB, and the port's DTR and RTS reset it", () => {
    const b = bench(id, "Blink")
    b.loop.setPortFormat(b.port, 115200, "8N1")
    b.loop.setPortLines(b.port, { open: true, dtr: true, rts: true })
    const seen = new Set<string>()
    for (let i = 0; i < 25; i++) {
      b.run(0.02)
      seen.add(b.v(find(id, "GPIO2")) > 2 ? "high" : "low")
    }
    expect(b.mcu().halted).toBeNull()
    expect([...seen].sort()).toEqual(["high", "low"])
    expect(b.text().match(/setup\r\n/g)).toHaveLength(1)
    b.loop.setPortLines(b.port, { open: true, dtr: false, rts: true })
    b.run(0.05)
    b.loop.setPortLines(b.port, { open: true, dtr: false, rts: false })
    b.run(0.4)
    expect(b.text().match(/setup\r\n/g)).toHaveLength(2)
  })
})

describe("power on the new ESP8266 boards", () => {
  it("NodeMCU V3: USB feeds VU but not VIN; 5 V on VIN runs the board without reaching VU", () => {
    const usb = bench("nodemcu-v3", null, ({ place, wire }, board) => {
      const load = place("resistor", -14, 20, { value: "10 kΩ" })
      wire(board, "L-15", load, "1")
      wire(load, "2", board, "L-14")
    })
    usb.run(0.1)
    expect(usb.v("L-3")).toBeCloseTo(5, 1)
    expect(usb.v("L-15")).toBeLessThan(0.5)
    const vin = bench("nodemcu-v3", null, ({ place, wire }, board) => {
      wire(place("supply", -14, 4, { value: "V1", voltage: "5" }), "V", board, "L-15")
      const load = place("resistor", -14, 20, { value: "10 kΩ" })
      wire(board, "L-3", load, "1")
      wire(load, "2", board, "L-2")
      wire(place("ground", -14, 12), "GND", board, "L-10")
    }, false)
    vin.run(0.1)
    expect(vin.v("L-11")).toBeCloseTo(3.3, 1)
    expect(vin.v("L-3")).toBeLessThan(0.5)
  })
  it.each(["d1-r1", "d1-r2"])("%s runs from 12 V on VIN with USB in or out", (id) => {
    for (const usb of [true, false]) {
      const b = bench(id, null, ({ place, wire }, board) => {
        wire(place("supply", -14, 30, { value: "V1", voltage: "12", imax: "3 A", rint: "0.3 Ω" }), "V", board, "POWER-8")
        wire(place("ground", -14, 36), "GND", board, "POWER-6")
      }, usb)
      b.run(0.1)
      expect(b.v("POWER-5")).toBeCloseTo(5, 1)
      expect(b.v("POWER-4")).toBeCloseTo(3.3, 1)
      expect(b.damage()).toEqual({})
    }
  })
})

describe("the two WeMos D1 pinouts", () => {
  const gpio = (id: string, label: string) => [...new Set(getDef(id)!.pins.filter((p) => new RegExp(`(^|\\W)${label}($|\\W)`).test(p.label)).map((p) => p.mcu))]
  it.each([
    ["d1-r1", { D0: 3, D1: 1, D2: 16, D3: 5, D4: 4, D5: 14, D6: 12, D7: 13, D8: 0, D9: 2, D10: 15, D11: 13, D12: 12, D13: 14, D14: 4, D15: 5 }],
    ["d1-r2", { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15 }],
    ["d1-mini", { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15 }],
  ])("%s prints the names Arduino's variant gives the pins", (id, names) => {
    for (const [name, n] of Object.entries(names)) expect(gpio(id, name), name).toEqual([`GPIO${n}`])
  })
  it.skipIf(!built)("a sketch built for the R1 blinks D5 on every hole of that net", () => {
    const b = bench("d1-r1", "D1Pins")
    const seen = new Set<string>()
    for (let i = 0; i < 25; i++) {
      b.run(0.02)
      seen.add(getDef("d1-r1")!.pins.filter((p) => p.mcu === "GPIO14").map((p) => (b.v(p.id) > 2 ? "h" : "l")).join(""))
    }
    expect([...seen].sort()).toEqual(["hh", "ll"])
  })
})
