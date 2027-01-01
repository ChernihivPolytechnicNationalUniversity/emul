/**
 * "Watch bus…" by whose word it is: a part that declares its bus, the firmware that switched a
 * block on (its pads, from the MCU's status), or only names. And a watched bus that says nothing is
 * told as such: lines toggling with no transaction the protocol accepts, or not moving at all.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { getDef } from "@/schematic/registry"
import { pinKey } from "@/schematic/types"
import { DEFAULT_BUS_OPTIONS, busProbeId, detectBuses, detectUart, i2cDevices, netChoices, pinsFromNets, prefillRoles, type BusWatch } from "@/components/bus/bus-model"
import { BusSession, QUIET_AFTER_S, isTraffic } from "@/components/bus/bus-session"
import { sourceOnNet } from "@/components/computer/sources"
import { FrameLog } from "@/components/logic/frame-log"
import { DEFAULT_DECODER } from "@/components/logic/decoder-config"
import { decodeOneWire } from "@/sim/onewire"
import type { BusLine } from "@/sim/core-host"
import type { Edge } from "@/sim/uart-frame"
import { Capture, i2cBus } from "../lib/edge-capture"

type Doc = ReturnType<typeof builder>["doc"]
const ctxOf = (doc: Doc, firmware: Record<string, BusLine[]> = {}) => ({
  objects: doc.objects,
  nets: wiringOf(new WireGraph(), { ...doc, objects: [...doc.objects], wires: [...doc.wires] }).nets,
  defOf: (o: { def: string }) => getDef(o.def),
  firmware: (object: string) => firmware[object],
})

/** I2C1 on PB9 (SDA) and PB8 (SCL), as an F429 reports it after HAL_I2C_Init. */
const I2C1: BusLine = {
  name: "I2C1",
  protocol: "i2c",
  pads: [
    { pad: { port: 1, pin: 9 }, role: "sda" },
    { pad: { port: 1, pin: 8 }, role: "scl" },
  ],
}

describe("Watch bus…: the firmware's word", () => {
  it("a Pico's GP4 runs I2C0: its UART name is not offered, nor ever paired with GP0's other UART", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("pico-2", 0, 0)
    for (const [n, pin] of ["J0-6", "J0-7", "J0-1"].entries()) wire(u, pin, place("resistor", 40 + 4 * n, 0), "2")
    const I2C0: BusLine = { name: "I2C0", protocol: "i2c", pads: [{ pad: { port: 0, pin: 4 }, role: "sda" }, { pad: { port: 0, pin: 5 }, role: "scl" }] }
    const running = ctxOf(doc, { [u.id]: [I2C0] })
    const sda = running.nets.netOfPin(pinKey(u.id, "J0-6"))!
    expect(detectBuses(sda, running)[0]).toMatchObject({ protocol: "i2c", evidence: "firmware", unit: "I2C0" })
    expect(detectUart(sda, running)).toBeNull()
    expect(detectUart(sda, ctxOf(doc))?.pins).toEqual({ tx: pinKey(u.id, "J0-6"), rx: pinKey(u.id, "J0-7") })
  })

  it("a Nucleo's D14/D15 to bare pull-ups, I2C1 switched on: on top, as U1 I2C1 on D14 and D15", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const r1 = place("resistor", 40, 0)
    const r2 = place("resistor", 44, 0)
    wire(u, "CN7-2", r1, "2")
    wire(u, "CN7-4", r2, "2")
    const ctx = ctxOf(doc, { [u.id]: [I2C1] })
    const [top] = detectBuses(ctx.nets.netOfPin(pinKey(u.id, "CN7-4"))!, ctx)
    expect(top).toMatchObject({ protocol: "i2c", evidence: "firmware", unit: "I2C1", device: u.id, pins: { sda: pinKey(u.id, "CN7-4"), scl: pinKey(u.id, "CN7-2") } })
  })

  it("the same wires with no firmware running: names only, nothing on top", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const r1 = place("resistor", 40, 0)
    const r2 = place("resistor", 44, 0)
    wire(u, "CN7-2", r1, "2")
    wire(u, "CN7-4", r2, "2")
    const ctx = ctxOf(doc)
    expect(detectBuses(ctx.nets.netOfPin(pinKey(u.id, "CN7-4"))!, ctx).filter((g) => g.evidence !== "board")).toEqual([])
  })

  it("a pad the firmware runs on a net elsewhere: not offered on this one", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const r = place("resistor", 40, 0)
    wire(u, "CN7-4", r, "2")
    // I2C1 on PB6/PB7 instead: D14 (PB9) is a GPIO.
    const elsewhere: BusLine = { ...I2C1, pads: [{ pad: { port: 1, pin: 7 }, role: "sda" }, { pad: { port: 1, pin: 6 }, role: "scl" }] }
    const ctx = ctxOf(doc, { [u.id]: [elsewhere] })
    expect(detectBuses(ctx.nets.netOfPin(pinKey(u.id, "CN7-4"))!, ctx).filter((g) => g.evidence === "firmware")).toEqual([])
  })

  it("an LCD backpack on an Uno with Wire.begin(): one offer, the part's, not the TWI's again", () => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 10, 10)
    const lcd = place("lcd-1602-i2c", 60, 10)
    wire(uno, "AD-5", lcd, "SDA")
    wire(uno, "AD-6", lcd, "SCL")
    const twi: BusLine = { name: "TWI", protocol: "i2c", pads: [{ pad: { port: 2, pin: 4 }, role: "sda" }, { pad: { port: 2, pin: 5 }, role: "scl" }] }
    const ctx = ctxOf(doc, { [uno.id]: [twi] })
    const top = detectBuses(ctx.nets.netOfPin(pinKey(uno.id, "AD-5"))!, ctx).filter((g) => g.evidence !== "board")
    expect(top).toHaveLength(1)
    expect(top[0]).toMatchObject({ evidence: "part", device: lcd.id })
  })

  it("an LED on a Nano's D13 with SPI switched on: the firmware says SCK, so SPI is offered", () => {
    const { doc, place, wire } = builder(GRID)
    const nano = place("arduino-nano", 10, 10)
    const led = place("led", 60, 10)
    const d13 = getDef("arduino-nano")!.pins.find((p) => p.mcu === "PB5" && p.label === "D13")!
    wire(nano, d13.id, led, "1")
    const spi: BusLine = { name: "SPI", protocol: "spi", pads: [{ pad: { port: 1, pin: 5 }, role: "sck" }, { pad: { port: 1, pin: 3 }, role: "mosi" }, { pad: { port: 1, pin: 4 }, role: "miso" }] }
    const net = wiringOf(new WireGraph(), { ...doc, objects: [...doc.objects], wires: [...doc.wires] }).nets.netOfPin(pinKey(nano.id, d13.id))!
    expect(detectBuses(net, ctxOf(doc)).filter((g) => g.evidence !== "board")).toEqual([])
    const [top] = detectBuses(net, ctxOf(doc, { [nano.id]: [spi] }))
    expect(top).toMatchObject({ protocol: "spi", evidence: "firmware", unit: "SPI" })
    expect(top.pins.sck).toBe(pinKey(nano.id, d13.id))
  })
})

describe("Watch bus…: a board's own chips", () => {
  it("Discovery's PA5: SPI1 to the board's accelerometer, on its header pins, read with its decoder", () => {
    for (const [accel, chip] of [["lis302dl", "LIS302DL"], ["lis3dsh", "LIS3DSH"]] as const) {
      const { doc, place, wire } = builder(GRID)
      const u = place("stm32f4-discovery", 0, 0, { accel })
      const led = place("led", 80, 0)
      wire(u, "P1-15", led, "1")
      const ctx = ctxOf(doc)
      const [top] = detectBuses(ctx.nets.netOfPin(pinKey(u.id, "P1-15"))!, ctx)
      expect(top, chip).toMatchObject({ protocol: "spi", evidence: "part", unit: `SPI1 · ${chip}`, stack: chip.toLowerCase() })
      expect(top.pins, `${accel} ${chip}`).toEqual({ sck: pinKey(u.id, "P1-15"), mosi: pinKey(u.id, "P1-17"), miso: pinKey(u.id, "P1-18"), cs: pinKey(u.id, "P2-16") })
    }
  })

  it("Discovery's PB9: the codec on I2C1 at 0x4A, once though the firmware runs I2C1 there too", () => {
    const { doc, place, wire } = builder(GRID)
    const u = place("stm32f4-discovery", 0, 0)
    const r = place("resistor", 80, 0)
    wire(u, "P2-20", r, "1")
    const ctx = ctxOf(doc, { [u.id]: [{ name: "I2C1", protocol: "i2c", pads: [{ pad: { port: 1, pin: 9 }, role: "sda" }, { pad: { port: 1, pin: 6 }, role: "scl" }] }] })
    const top = detectBuses(ctx.nets.netOfPin(pinKey(u.id, "P2-20"))!, ctx).filter((g) => g.evidence !== "board")
    expect(top.map((g) => g.unit)).toEqual(["I2C1 · CS43L22 (0x4A)"])
  })
})

describe("Watch this line as… by hand: the roles", () => {
  function eepromBench() {
    const { doc, place, wire } = builder(GRID)
    const u = place("nucleo-f429zi", 0, 0)
    const rom = place("eeprom-24c", 40, 10, { value: "24C32" })
    wire(u, "CN7-2", rom, "SCL")
    wire(u, "CN7-4", rom, "SDA")
    return { doc, u, rom, ctx: ctxOf(doc) }
  }

  it("the clicked net in the role given, the other from the part's word; probes on the board's pins", () => {
    const { u, ctx } = eepromBench()
    const scl = ctx.nets.netOfPin(pinKey(u.id, "CN7-2"))!
    const sda = ctx.nets.netOfPin(pinKey(u.id, "CN7-4"))!
    const pre = prefillRoles("i2c", "scl", scl, ctx)
    expect(pre).toEqual({ nets: { scl, sda }, stack: "auto-eeprom2" })
    expect(pinsFromNets(pre.nets, ctx)).toEqual({ scl: pinKey(u.id, "CN7-2"), sda: pinKey(u.id, "CN7-4") })
  })

  it("a role that contradicts the part's (SDA on its SCL wire): nothing else is filled in", () => {
    const { u, ctx } = eepromBench()
    const scl = ctx.nets.netOfPin(pinKey(u.id, "CN7-2"))!
    expect(prefillRoles("i2c", "sda", scl, ctx).nets).toEqual({ sda: scl })
  })

  it("the lists offer the nets with something on both ends, named by their pins, board first", () => {
    const { u, ctx } = eepromBench()
    const choices = netChoices(ctx, ctx.nets.nets)
    const d14 = choices.find((c) => c.net === ctx.nets.netOfPin(pinKey(u.id, "CN7-4")))
    expect(d14?.label).toMatch(/^U1\.D14 · /)
    expect(choices.every((c) => ctx.nets.pinsOf(c.net).length > 1)).toBe(true)
  })
})

describe("what else a net's menu offers", () => {
  it("the decoders of the parts on it: none for pull-ups, the EEPROM's, unknown with a second board", () => {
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

  it("a board's COM port on the bridge's own pin and the pad on its line, and on no other pin", () => {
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

const watch = (protocol: BusWatch["protocol"], roles: string[]): BusWatch => ({
  id: "w",
  name: "W1",
  protocol,
  pins: Object.fromEntries(roles.map((r) => [r, `U1:${r}`])),
  labels: {},
  device: "U1",
  stack: "off",
  options: DEFAULT_BUS_OPTIONS,
  color: "#000",
})

/** A square wave on one line: `hz` toggles per second over [0, until]. */
function clock(hz: number, until: number): Edge[] {
  const out: Edge[] = []
  let level = true
  for (let t = 1 / hz; t <= until; t += 1 / hz) out.push({ time: t, level: (level = !level) })
  return out
}

function run(s: BusSession, cap: Capture, buses: BusWatch[], to: number, step = 0.05) {
  for (let t = step; t <= to + 1e-9; t += step) {
    cap.end = t
    s.sync(cap, buses)
  }
}

describe("A watched bus that says nothing", () => {
  it("I²C on a clock and a stuck line: noise after two seconds, with the edges counted", () => {
    const bus = watch("i2c", ["sda", "scl"])
    const cap = new Capture({ [busProbeId("w", "scl")]: clock(1000, 3), [busProbeId("w", "sda")]: [] })
    const s = new BusSession()
    run(s, cap, [bus], QUIET_AFTER_S - 0.1)
    expect(s.quietOf("w")).toBeNull()
    run(s, cap, [bus], 3)
    expect(s.quietOf("w")).toMatchObject({ kind: "noise" })
    expect((s.quietOf("w") as { edges: number }).edges).toBeGreaterThanOrEqual(2000)
    // Not a fault: nothing for the badge.
    expect(s.errorsTotal).toBe(0)
  })

  it("lines that never move: idle, with the time", () => {
    const bus = watch("i2c", ["sda", "scl"])
    const s = new BusSession()
    run(s, new Capture({}), [bus], 2.5)
    expect(s.quietOf("w")).toEqual({ kind: "idle", seconds: 2, edges: 0 })
  })

  it("a bus that talks is never quiet, and one that starts talking stops being so", () => {
    const bus = watch("i2c", ["sda", "scl"])
    const i2c = i2cBus([{ at: 2.5, bytes: [[0x50 << 1, true]] }])
    const s = new BusSession()
    const cap = new Capture({ [busProbeId("w", "sda")]: i2c.sda, [busProbeId("w", "scl")]: i2c.scl })
    run(s, cap, [bus], 2.2)
    expect(s.quietOf("w")).toMatchObject({ kind: "idle" })
    run(s, cap, [bus], 3)
    expect(s.quietOf("w")).toBeNull()
  })

  it("1-Wire on another protocol's clock: slots, but no reset pulse — noise, and its rows stay bounded", () => {
    const bus = watch("onewire", ["dq"])
    const cap = new Capture({ [busProbeId("w", "dq")]: clock(20_000, 2.2) })
    const s = new BusSession()
    run(s, cap, [bus], 2.2, 0.1)
    expect(s.quietOf("w")).toMatchObject({ kind: "noise" })
    const log = new FrameLog()
    log.sync(cap, { ...DEFAULT_DECODER, protocol: "onewire", roles: { dq: busProbeId("w", "dq") } })
    const rows = [...log.closedPackets, ...log.openPackets]
    expect(rows.length).toBeGreaterThan(1)
    for (const p of rows) {
      expect(p.data.length, `${p.id}`).toBeLessThanOrEqual(256)
      expect(p.flags.filter((f) => f.text === "no reset"), `${p.id}`).toHaveLength(1)
      expect(new Set(p.flags.map((f) => f.text)).size, `${p.id}`).toBe(p.flags.length)
      expect(isTraffic(p, bus), `${p.id}`).toBe(false)
    }
  })

  it("1-Wire slots too short for the protocol are one fault, not one per slot", () => {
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
