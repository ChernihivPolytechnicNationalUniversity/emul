/**
 * Fixes found while building B11: an address refused with no such part on the wires is nobody
 * answering, not a busy EEPROM; a START with no address is not "ok"; a board's COM port is offered
 * only on its own line; a 1-Wire line of short slots is one fault, not one per slot.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { getDef } from "@/schematic/registry"
import { pinKey } from "@/schematic/types"
import { DEFAULT_BUS_OPTIONS, busProbeId, i2cDevices, type BusWatch } from "@/components/bus/bus-model"
import { BusSession, isErrorRow, resultFlags } from "@/components/bus/bus-session"
import { sourceOnNet } from "@/components/computer/sources"
import { decodeOneWire } from "@/sim/onewire"
import { Capture, i2cBus } from "../lib/edge-capture"

const ctxOf = (doc: ReturnType<typeof builder>["doc"]) => ({ objects: doc.objects, nets: wiringOf(new WireGraph(), { ...doc, objects: [...doc.objects], wires: [...doc.wires] }).nets, defOf: (o: { def: string }) => getDef(o.def) })

describe("Auto reads an address only with a part that is on the bus", () => {
  it("the decoders a net's parts give: none for bare pull-ups, the EEPROM's with one, no saying with a second board", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const r = place("resistor", 40, 0)
    wire(u, "CN7-4", r, "2")
    let ctx = ctxOf(doc)
    expect(i2cDevices(ctx.nets.netOfPin(pinKey(u.id, "CN7-4")), ctx)).toEqual([])
    const rom = place("eeprom-24c", 60, 10)
    wire(u, "CN7-4", rom, "SDA")
    ctx = ctxOf(doc)
    expect(i2cDevices(ctx.nets.netOfPin(pinKey(u.id, "CN7-4")), ctx)).toEqual(["eeprom"])
    const uno = place("arduino-uno", 0, 80)
    wire(uno, "AD-5", rom, "SDA")
    ctx = ctxOf(doc)
    expect(i2cDevices(ctx.nets.netOfPin(pinKey(u.id, "CN7-4")), ctx)).toBeUndefined()
  })

  it("0x50 refused: busy with an EEPROM on the bus, a fault (nobody there) without one", () => {
    const watch = (devices?: BusWatch["devices"]): BusWatch => ({ id: "a", name: "I2C1", protocol: "i2c", pins: { sda: "U1:SDA", scl: "U1:SCL" }, labels: {}, device: "U1", stack: "auto", options: DEFAULT_BUS_OPTIONS, color: "#000", ...(devices ? { devices } : {}) })
    const polls = i2cBus([
      { at: 1e-3, bytes: [[0x50 << 1, false]] },
      { at: 3e-3, bytes: [[0x50 << 1, false]] },
      { at: 5e-3, bytes: [[0x50 << 1, false]] },
    ])
    const rows = (devices?: BusWatch["devices"]) => {
      const cap = new Capture({ [busProbeId("a", "sda")]: polls.sda, [busProbeId("a", "scl")]: polls.scl })
      const s = new BusSession()
      for (let t = 0.5e-3; t <= 20e-3; t += 0.5e-3) {
        cap.end = t
        s.sync(cap, [watch(devices)])
      }
      return s.rows
    }
    for (const r of rows(["eeprom"])) expect(resultFlags(r)).toEqual([{ text: "busy", tone: "note" }])
    for (const r of rows([])) expect(isErrorRow(r)).toBe(true)
    // The bench cannot tell (no list): read by address, as before.
    for (const r of rows(undefined)) expect(isErrorRow(r)).toBe(false)
  })
})

describe("A START with no address", () => {
  it("is flagged, not ok", () => {
    // START then STOP at once: no byte.
    const { sda, scl } = i2cBus([{ at: 1e-3, bytes: [] }])
    const cap = new Capture({ [busProbeId("a", "sda")]: sda, [busProbeId("a", "scl")]: scl })
    const s = new BusSession()
    const bus: BusWatch = { id: "a", name: "I2C1", protocol: "i2c", pins: { sda: "U1:SDA", scl: "U1:SCL" }, labels: {}, device: "U1", stack: "auto", options: DEFAULT_BUS_OPTIONS, color: "#000" }
    for (let t = 0.5e-3; t <= 10e-3; t += 0.5e-3) {
      cap.end = t
      s.sync(cap, [bus])
    }
    expect(s.rows.length).toBeGreaterThan(0)
    expect(resultFlags(s.rows[0])).toContainEqual({ text: "no address", tone: "note" })
  })
})

describe("A board's COM port in a net's menu", () => {
  it("on the bridge's own pin and on the pad the bench finds on its line, not on any other pin of the board", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const a = place("resistor", 40, 0)
    const b = place("resistor", 44, 0)
    wire(u, "CN7-4", a, "2")
    wire(u, "VCP-TX", b, "2")
    const ctx = ctxOf(doc)
    const port = { kind: "port" as const, object: u.id }
    const pinsOn = (pin: string) => ctx.nets.pinsOf(ctx.nets.netOfPin(pinKey(u.id, pin))!)
    expect(sourceOnNet(port, pinsOn("CN7-4"), doc.objects)).toBe(false)
    expect(sourceOnNet(port, pinsOn("VCP-TX"), doc.objects)).toBe(true)
    // The running bench says PB9 (D14) is on the port's line: then it is.
    expect(sourceOnNet(port, pinsOn("CN7-4"), doc.objects, { listen: [{ mcu: u.id, pad: { port: 1, pin: 9 } }], drive: [] })).toBe(true)
  })
})

describe("1-Wire on another protocol's clock", () => {
  it("a run of short slots is one fault, not one per slot", () => {
    const hz = 100_000
    const n = 2000
    const times = Float64Array.from({ length: n }, (_, i) => (i + 1) / (2 * hz))
    const levels = Uint8Array.from({ length: n }, (_, i) => (i % 2 ? 1 : 0))
    const frames = decodeOneWire({ times, levels, count: n, last: true }, 0, 1)
    const faults = frames.filter((f) => f.kind === "error")
    expect(faults).toHaveLength(1)
    expect(faults[0].text).toMatch(/^\d+ slots < 60 µs/)
  })
})
