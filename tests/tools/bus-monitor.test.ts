/**
 * The Bus tab's model (src/components/bus): "Watch bus…" finds a bus from one wire by what the
 * pins on its net are called, taking the other signals from the same part's pins (an EEPROM's
 * SDA wire gives its SCL too); a UART line is found the same way but goes to Logic and the
 * Computer tab, not here; a UART line's baud is measured from its shortest pulse; the session logs every bus's transactions in time order, numbered, and keeps them through a
 * decoder setting changed (no row twice), the bus removed (rows stay, marked), a restart (a new
 * run) — until Clear.
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { getDef } from "@/schematic/registry"
import { pinKey } from "@/schematic/types"
import { BusSession, isErrorRow, resultFlags, searchRows, type BusRow } from "@/components/bus/bus-session"
import { DEFAULT_BUS_OPTIONS, busDecoder, busProbeId, busProbes, detectBuses, detectUart, nextBusName, stackOfPart, type BusWatch } from "@/components/bus/bus-model"
import { estimateBaud } from "@/sim/uart-baud"
import { nucleoBlink } from "@/schematic/examples"
import { describeAll } from "@/components/logic/meaning"
import { Capture, i2cBus, uartLine } from "../lib/edge-capture"

const ctxOf = (doc: ReturnType<typeof builder>["doc"]) => ({ objects: doc.objects, nets: wiringOf(new WireGraph(), { ...doc, objects: [...doc.objects], wires: [...doc.wires] }).nets, defOf: (o: { def: string }) => getDef(o.def) })

describe("Watch bus…: the bus from one wire", () => {
  it("an EEPROM on an Uno's A4/A5: I²C, both lines from the EEPROM's own pins", () => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 10, 10)
    const rom = place("eeprom-24c", 60, 10)
    wire(uno, "AD-5", rom, "SDA")
    wire(uno, "AD-6", rom, "SCL")
    const ctx = ctxOf(doc)
    for (const from of ["AD-5", "AD-6"]) {
      const [best] = detectBuses(ctx.nets.netOfPin(pinKey(uno.id, from))!, ctx)
      expect(best.protocol, from).toBe("i2c")
      expect(best.pins, from).toEqual({ sda: pinKey(rom.id, "SDA"), scl: pinKey(rom.id, "SCL") })
      expect(best.device, from).toBe(rom.id)
      expect(best.stack, from).toBe("auto")
      // The EEPROM declares its bus (B11): the menu offers it at the top; the Uno's A4 "SDA" function is only a name.
      expect(best.evidence, from).toBe("part")
    }
  })

  it("an Uno's A4 on its own is no I²C bus: its SCL is wired to nothing", () => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 10, 10)
    const r = place("resistor", 60, 10)
    wire(uno, "AD-5", r, "1")
    const ctx = ctxOf(doc)
    expect(detectBuses(ctx.nets.netOfPin(pinKey(uno.id, "AD-5"))!, ctx).map((g) => g.protocol)).not.toContain("i2c")
  })

  it("a USB-UART adapter on a Nano: a UART line named from the adapter, and no bus to watch", () => {
    const { doc, place, wire } = builder(GRID)
    const nano = place("arduino-nano", 10, 10)
    const ad = place("usb-uart-cp2102", 60, 10)
    wire(ad, "RXD", nano, "J1-1")
    wire(ad, "TXD", nano, "J1-2")
    const ctx = ctxOf(doc)
    const net = ctx.nets.netOfPin(pinKey(ad.id, "TXD"))!
    expect(detectUart(net, ctx)?.pins).toEqual({ rx: pinKey(ad.id, "RXD"), tx: pinKey(ad.id, "TXD") })
    // The Bus tab watches transactional buses: a UART line is Logic's and the Computer tab's.
    expect(detectBuses(net, ctx)).toEqual([])
  })

  it("a net of plain parts says nothing", () => {
    const { doc, place, wire } = builder(GRID)
    const a = place("resistor", 10, 10)
    const b = place("resistor", 30, 10)
    wire(a, "2", b, "1")
    const ctx = ctxOf(doc)
    expect(detectBuses(ctx.nets.netOfPin(pinKey(a.id, "2"))!, ctx)).toEqual([])
    expect(detectUart(ctx.nets.netOfPin(pinKey(a.id, "2"))!, ctx)).toBeNull()
  })

  it("an SPI OLED on an Uno's D13/D11/D10: SPI with its data line, from the OLED's pins", () => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 10, 10)
    const oled = place("oled-ssd1306-spi", 60, 10)
    wire(uno, "IOH-6", oled, "D0")
    wire(uno, "IOH-4", oled, "D1")
    wire(uno, "IOH-3", oled, "CS")
    const ctx = ctxOf(doc)
    for (const pin of ["IOH-6", "IOH-4", "IOH-3"]) {
      const [best] = detectBuses(ctx.nets.netOfPin(pinKey(uno.id, pin))!, ctx)
      expect(best?.protocol, `from ${pin}`).toBe("spi")
      expect(best.pins, pin).toEqual({ sck: pinKey(oled.id, "D0"), mosi: pinKey(oled.id, "D1"), cs: pinKey(oled.id, "CS") })
      expect(best.evidence, "the OLED declares D0, D1, CS").toBe("part")
    }
  })

  it("two Unos on A4/A5: I²C, taken from the board's own wired pins and marked as a guess", () => {
    const { doc, place, wire } = builder(GRID)
    const a = place("arduino-uno", 10, 10)
    const b = place("arduino-uno", 80, 10)
    wire(a, "AD-5", b, "AD-5")
    wire(a, "AD-6", b, "AD-6")
    const ctx = ctxOf(doc)
    const [best] = detectBuses(ctx.nets.netOfPin(pinKey(a.id, "AD-5"))!, ctx)
    expect(best?.protocol).toBe("i2c")
    expect(best.evidence).toBe("board")
    expect(Object.keys(best.pins).sort()).toEqual(["scl", "sda"])
  })

  it("an LED on a Nucleo's D13 is at most a guess from the pin's functions, never a part's bus", () => {
    const doc = nucleoBlink.build(GRID)
    const ctx = ctxOf(doc)
    const nets = [...new Set(doc.objects.flatMap((o) => (getDef(o.def)?.pins ?? []).map((p) => ctx.nets.netOfPin(pinKey(o.id, p.id))).filter((n): n is string => !!n)))]
    expect(nets).not.toEqual([])
    expect(nets.flatMap((net) => detectBuses(net, ctx)).filter((g) => g.evidence !== "board")).toEqual([])
  })

  it("an encoder's CLK is no SPI clock without a data line", () => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 10, 10)
    const enc = place("ky-040", 60, 10)
    wire(uno, "IOL-3", enc, "CLK")
    wire(uno, "IOL-4", enc, "DT")
    const ctx = ctxOf(doc)
    expect(detectBuses(ctx.nets.netOfPin(pinKey(enc.id, "CLK"))!, ctx).map((g) => g.protocol)).not.toContain("spi")
    // Nothing on that net declares a bus: no guess goes to the top of the menu.
    expect(detectBuses(ctx.nets.netOfPin(pinKey(enc.id, "CLK"))!, ctx).filter((g) => g.evidence === "part")).toEqual([])
  })

  it("an I²C OLED and an LCD backpack declare their bus; a part's word comes before a board's names", () => {
    for (const def of ["oled-ssd1306-i2c", "lcd-1602-i2c"]) {
      const { doc, place, wire } = builder(GRID)
      const uno = place("arduino-uno", 10, 10)
      const part = place(def, 60, 10)
      wire(uno, "AD-5", part, "SDA")
      wire(uno, "AD-6", part, "SCL")
      const ctx = ctxOf(doc)
      const guesses = detectBuses(ctx.nets.netOfPin(pinKey(uno.id, "AD-5"))!, ctx)
      expect(guesses[0], def).toMatchObject({ protocol: "i2c", evidence: "part", device: part.id })
    }
  })

  it("a 24C32 and up is read with two address bytes", () => {
    const def = getDef("eeprom-24c")
    expect(stackOfPart(def, { value: "24C02" }, "i2c")).toBe("auto")
    expect(stackOfPart(def, { value: "24LC256" }, "i2c")).toBe("auto-eeprom2")
    expect(stackOfPart(def, undefined, "i2c")).toBe("auto")
    // Auto with the size known: the EEPROM's rows read two address bytes, other devices still by address.
    const [w] = describeAll("i2c", "auto-eeprom2", [{ id: 1, start: 0, end: 1, protocol: "i2c", type: "Write", addr: 0x50, data: [0x01, 0x23, 0xaa, 0xbb], flags: [], frames: [] }])
    expect(w?.text).toMatch(/0x0123/)
  })

  it("a W25Q is found by its pins and its frames are named as in its data sheet (§8.1.2)", () => {
    const { doc, place, wire } = builder(GRID)
    const board = place("nodemcu-devkit", 0, 0)
    const flash = place("w25q64jv", 30, 0)
    for (const [a, b] of [["J2-2", "CS"], ["J2-8", "CLK"], ["J2-9", "IO1"], ["J2-10", "IO0"]]) wire(board, a, flash, b)
    const ctx = ctxOf(doc)
    expect(detectBuses(ctx.nets.netOfPin(pinKey(board.id, "J2-8"))!, ctx)[0]).toMatchObject({ protocol: "spi", evidence: "part", device: flash.id, stack: "w25q" })
    const frame = (data: number[], dataIn: number[]) => ({ id: 1, start: 0, end: 1, protocol: "spi" as const, type: "Transfer" as const, data, dataIn, flags: [], frames: [] })
    const rows = describeAll("spi", "w25q", [
      frame([0x9f, 0, 0, 0], [0xff, 0xef, 0x40, 0x17]), frame([0x06], [0xff]), frame([0x02, 0x00, 0x01, 0x00, 0xaa, 0xbb], []), frame([0x05, 0], [0xff, 0x03]), frame([0x0b, 0, 1, 0, 0, 0], [0, 0, 0, 0, 0, 0xaa]), frame([0x38], [0xff]),
    ]).map((m) => m?.text)
    expect(rows).toEqual(["read JEDEC ID, 3 B: EF 40 17", "write enable", "page program @ 0x000100, 2 B: AA BB", "read status 1: busy, write enabled", "fast read @ 0x000100, 1 B: AA", "unknown command 0x38"])
  })

  it("names buses I2C1, I2C2, … and never reuses a removed one's", () => {
    expect(nextBusName("i2c", [])).toBe("I2C1")
    expect(nextBusName("i2c", ["I2C1", "SPI1"])).toBe("I2C2")
    expect(nextBusName("onewire", ["I2C1"])).toBe("1W1")
  })
})

describe("auto-baud", () => {
  for (const baud of [9600, 115200, 1_000_000]) {
    it(`finds ${baud} from text on the line`, () => {
      const cap = new Capture({ rx: uartLine(baud, [[1e-3, "hello, world"]]) })
      cap.end = 1
      expect(estimateBaud(cap.edges("rx")!), `${baud}`).toBe(baud)
    })
  }

  it("waits while the line has said too little", () => {
    const cap = new Capture({ rx: uartLine(9600, [[1e-3, "U"]]) })
    cap.end = 1
    expect(estimateBaud(cap.edges("rx")!)).toBeNull()
  })

  it("reads 0x30 and 0xCC, which have no lone bit, at their true rate, and shrugs off a glitch", () => {
    const text = String.fromCharCode(0x30, 0xcc, 0x30, 0xcc, 0x30, 0xcc, 0x30, 0xcc)
    const cap = new Capture({ rx: uartLine(115200, [[1e-3, text], [3e-3, text]]) })
    cap.end = 1
    expect(estimateBaud(cap.edges("rx")!)).toBe(115200)
    // A 1 µs pulse when the pin was set up, then text: not 1 Mbaud.
    const glitch = new Capture({ rx: [{ time: 0.2e-3, level: false }, { time: 0.201e-3, level: true }, ...uartLine(115200, [[1e-3, "hello, world"]])] })
    glitch.end = 1
    expect(estimateBaud(glitch.edges("rx")!)).toBe(115200)
  })
})

const i2cWatch = (id: string, name = "I2C1"): BusWatch => ({ id, name, protocol: "i2c", pins: { sda: "U2:SDA", scl: "U2:SCL" }, labels: {}, device: "U2", stack: "auto", options: DEFAULT_BUS_OPTIONS, color: "#d946ef" })
const rtcWatch = (id: string): BusWatch => ({ ...i2cWatch(id, "I2C2"), pins: { sda: "U3:SDA", scl: "U3:SCL" }, device: "U3", color: "#06b6d4" })

/** A capture with an I²C bus (write 0x3C, then nobody at 0x3D, then 0x50) and a second one (0x68 twice), under the buses' probe ids. */
function bench() {
  const i2c = i2cBus([
    { at: 0.1e-3, bytes: [[0x3c << 1, true], [0x00, true], [0xae, true]] },
    { at: 3e-3, bytes: [[0x3d << 1, false]] },
    { at: 9e-3, bytes: [[0x50 << 1, true], [0x00, true]] },
  ])
  const rtc = i2cBus([
    { at: 1e-3, bytes: [[0x68 << 1, true], [0x00, true]] },
    { at: 12e-3, bytes: [[0x68 << 1, true], [0x07, true]] },
  ])
  return new Capture({ [busProbeId("a", "sda")]: i2c.sda, [busProbeId("a", "scl")]: i2c.scl, [busProbeId("b", "sda")]: rtc.sda, [busProbeId("b", "scl")]: rtc.scl })
}

function stream(s: BusSession, cap: Capture, buses: BusWatch[], from: number, to: number, step = 0.5e-3) {
  for (let t = from; t <= to + 1e-12; t += step) {
    cap.end = t
    s.sync(cap, buses)
  }
}

describe("BusSession", () => {
  it("logs both buses in time order, numbered, with the device's reading and the faults", () => {
    const s = new BusSession()
    const cap = bench()
    const buses = [i2cWatch("a"), rtcWatch("b")]
    stream(s, cap, buses, 0, 40e-3)
    // The last transaction of each bus is still open (nothing came after it yet): in its place all the same.
    const rows = s.rows
    expect(rows.map((r) => [r.bus, r.packet.type])).toEqual([
      ["a", "Write"],
      ["b", "Write"],
      ["a", "Write"],
      ["a", "Write"],
      ["b", "Write"],
    ])
    expect(rows.map((r) => r.packet.start)).toEqual([...rows.map((r) => r.packet.start)].sort((x, y) => x - y))
    expect(s.numberAt(0)).toBe(1)
    expect(rows[1].packet.addr).toBe(0x68)
    expect(rows[0].meaning?.device).toMatch(/SSD1306/)
    expect(rows.filter(isErrorRow).map((r) => r.packet.addr)).toEqual([0x3d])
    expect(searchRows(rows, "i2c1 nack", (b) => (b === "a" ? "I2C1" : "I2C2"))).toEqual([2])
  })

  it("an EEPROM polled while it writes is busy, not a fault", () => {
    const packet = { id: 1, start: 0, end: 1e-4, protocol: "i2c" as const, type: "Write", addr: 0x50, data: [], flags: [{ text: "NACK addr", tone: "error" as const }], frames: [] }
    const polled: BusRow = { key: "k", bus: "a", run: 1, packet, meaning: { device: "24Cxx", text: "busy: write cycle (ACK polling)", tone: "note" } }
    expect(resultFlags(polled)).toEqual([{ text: "busy", tone: "note" }])
    expect(isErrorRow(polled)).toBe(false)
    // Nobody to explain it: an address nobody answers is a fault.
    expect(isErrorRow({ ...polled, meaning: null })).toBe(true)
  })

  it("0x50 refused is busy with an EEPROM on the bus, a fault without one", () => {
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
    for (const r of rows(["eeprom"])) expect(resultFlags(r), `${r.key}`).toEqual([{ text: "busy", tone: "note" }])
    for (const r of rows([])) expect(isErrorRow(r), `${r.key}`).toBe(true)
    // The bench cannot tell (no list): read by address, as before.
    for (const r of rows(undefined)) expect(isErrorRow(r), `${r.key}`).toBe(false)
  })

  it("a START with no address is flagged, not ok", () => {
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

  it("hands the Logic tab each bus's frames with the key of their row, on the bus's own probes", () => {
    const s = new BusSession()
    const cap = bench()
    stream(s, cap, [i2cWatch("a"), rtcWatch("b")], 0, 20e-3)
    const frames = s.framesIn(0, 20e-3)
    const keys = new Set(s.rows.map((r) => r.key))
    expect(frames.length).toBeGreaterThan(10)
    for (const f of frames) expect(keys.has(f.key), f.key).toBe(true)
    expect(new Set(frames.map((f) => f.channel))).toEqual(new Set(["bus:a:sda", "bus:b:sda"]))
    // A bubble clicked there: the tab takes the row once.
    s.focus(frames[0].key)
    expect(s.takeFocus()).toBe(frames[0].key)
    expect(s.takeFocus()).toBeNull()
  })

  it("decodes each bus on its own probes", () => {
    expect(busDecoder(i2cWatch("a")).roles).toEqual({ sda: "bus:a:sda", scl: "bus:a:scl" })
    expect(busProbes([i2cWatch("a"), rtcWatch("b")]).map((p) => p.id)).toEqual(["bus:a:sda", "bus:a:scl", "bus:b:sda", "bus:b:scl"])
  })

  it("a setting changed decodes afresh without logging a row twice", () => {
    const s = new BusSession()
    const cap = bench()
    stream(s, cap, [i2cWatch("a")], 0, 6e-3)
    expect(s.rows.map((r) => r.packet.addr)).toEqual([0x3c, 0x3d])
    // A new option makes a new decoder config: the log decodes the whole capture again.
    const bus = { ...i2cWatch("a"), options: { ...DEFAULT_BUS_OPTIONS, spiBits: 16 } }
    stream(s, cap, [bus], 6.5e-3, 20e-3)
    expect(s.rows.map((r) => r.packet.addr)).toEqual([0x3c, 0x3d, 0x50])
  })

  it("keeps a removed bus's rows and says so; a restart is a new run; Clear empties the log", () => {
    const s = new BusSession()
    const cap = bench()
    stream(s, cap, [i2cWatch("a"), rtcWatch("b")], 0, 20e-3)
    const n = s.closedCount
    s.sync(cap, [rtcWatch("b")])
    expect(s.info.get("a")?.removed).toBe(true)
    // Its open transaction is logged as it stood: one row more, none lost.
    expect(s.closedCount).toBe(n + 1)
    expect(s.rows.some((r) => r.bus === "a")).toBe(true)
    // The bench restarted: the clock is back at zero, the old rows stay, the new ones are run 2.
    stream(s, cap, [rtcWatch("b")], 0.5e-3, 20e-3)
    const runs = s.rows.map((r) => r.run)
    const firstRun = runs.filter((r) => r === 1).length
    expect(runs.slice(0, firstRun).every((r) => r === 1)).toBe(true)
    expect(runs.slice(firstRun)).toEqual([2, 2])
    s.clear()
    expect(s.rows).toHaveLength(0)
    // What was decoded before Clear is not logged again.
    cap.end = 20.5e-3
    s.sync(cap, [rtcWatch("b")])
    expect(s.closedCount).toBe(0)
  })

  it("a restart logs what each bus had open; a bus removed keeps its last row; numbers never shift", () => {
    const s = new BusSession()
    const cap = bench()
    stream(s, cap, [i2cWatch("a"), rtcWatch("b")], 0, 20e-3)
    const before = s.rows.map((r, i) => [r.key, s.numberAt(i)] as const).filter(([, n]) => n !== null)
    // The I²C bus's last transaction (0x50) is open: removing the bus logs it, and nothing renumbers.
    expect(s.rows.some((r) => r.open && r.packet.addr === 0x50)).toBe(true)
    s.sync(cap, [rtcWatch("b")])
    const keyed = new Map(s.rows.map((r, i) => [r.key, s.numberAt(i)]))
    for (const [key, n] of before) expect(keyed.get(key), key).toBe(n)
    expect(s.rows.some((r) => !r.open && r.packet.addr === 0x50)).toBe(true)
    // A restart: the second bus's last transaction, open till now, is logged with run 1.
    const lines = s.rows.filter((r) => r.bus === "b").length
    s.restart()
    expect(s.rows.filter((r) => r.bus === "b" && r.run === 1 && !r.open)).toHaveLength(lines)
  })

  it("Clear does not bring back the transaction that was open when it was pressed", () => {
    const s = new BusSession()
    const cap = bench()
    stream(s, cap, [i2cWatch("a")], 0, 5e-3)
    s.clear()
    // 0x3D was open at Clear; it closes when 0x50 comes, and must not be logged then.
    stream(s, cap, [i2cWatch("a")], 5.5e-3, 20e-3)
    expect(s.rows.map((r) => r.packet.addr)).toEqual([0x50])
  })
})
