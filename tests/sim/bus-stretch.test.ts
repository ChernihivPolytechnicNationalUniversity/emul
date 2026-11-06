/**
 * Clock stretching in the Bus tab (emul-kb protocols/research/bus-decisions-table.md, B9): only
 * the model says a slave held SCL (on the waveform a slow master looks the same), so a part's
 * stretch travels as an event with the analyser's chunk, onto every probe of its SCL net, and
 * the transaction it fell in gets a note "stretch 50 µs · U3" — a note, not a fault — and a
 * stretch_s column in the CSV. A bus on other nets at the same time gets nothing.
 */
import { describe, expect, it, vi } from "vitest"
import { GRID } from "@/schematic/geometry"
import { builder } from "@/schematic/builder"
import { pinKey } from "@/schematic/types"
import type { DigitalEdge, DigitalPart, PartBusEvent } from "@/sim/digital-part"
import { LogicStore, type BusEventOn } from "@/components/logic/logic-store"
import { BusSession, busCsv, isErrorRow, resultFlags, searchRows } from "@/components/bus/bus-session"
import { DEFAULT_BUS_OPTIONS, busProbeId, type BusWatch } from "@/components/bus/bus-model"
import { Capture, i2cBus } from "../lib/edge-capture"

const overrides = new Map<string, DigitalPart>()
vi.mock("@/sim/digital", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/sim/digital")>()
  return { ...real, createDigitalPart: (def: string, object: string, props: Record<string, string>) => overrides.get(object) ?? real.createDigitalPart(def, object, props) }
})
const { SimLoop } = await import("@/sim/loop")

/** Holds SCL low for 50 µs at its first tick past 1 ms, and says so. */
class Stretcher implements DigitalPart {
  readonly pins = ["SDA", "SCL", "A0", "A1", "A2", "WP"] as const
  readonly out: DigitalEdge[] = []
  readonly busEvents: PartBusEvent[] = []
  private scl: boolean | null = null
  done = false
  readonly object: string
  constructor(object: string) {
    this.object = object
  }
  drive(pin: string) {
    return pin === "SCL" ? this.scl : null
  }
  tick(time: number) {
    if (this.done || time < 1e-3) return
    this.done = true
    this.scl = false
    this.out.push({ pin: "SCL", level: false, time }, { pin: "SCL", level: null, time: time + 50e-6 })
    this.busEvents.push({ kind: "stretch", pin: "SCL", from: time, to: time + 50e-6 })
  }
  input() {}
  reset() {}
  configure() {}
  snapshot() {
    return null
  }
}

describe("a part's stretch through the loop", () => {
  it("reaches the analyser's store on every probe of its SCL net, and no other", () => {
    const { doc, place, wire } = builder(GRID)
    const a = place("eeprom-24c", 10, 10, { value: "24C02" })
    const b = place("eeprom-24c", 30, 10, { value: "24C02" })
    const rail = place("supply", 20, 0, { value: "+3V3", voltage: "3.3 V" })
    const gnd = place("ground", 20, 20)
    const pull = (pin: string, x: number) => {
      const r = place("resistor", x, 4, { value: "4.7 kΩ", power: "0.25" }, 90)
      wire(rail, "V", r, "1")
      wire(r, "2", a, pin)
    }
    wire(a, "SCL", b, "SCL")
    wire(a, "SDA", b, "SDA")
    pull("SCL", 20)
    pull("SDA", 24)
    for (const x of [a, b]) {
      wire(rail, "V", x, "VCC")
      wire(x, "GND", gnd, "GND")
    }
    const part = new Stretcher(b.id)
    overrides.set(b.id, part)

    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    // Two probes on SCL (Logic's and a watched bus's), one on SDA.
    loop.setProbes([
      { id: "scl", a: pinKey(a.id, "SCL"), b: null },
      { id: busProbeId("w", "scl"), a: pinKey(b.id, "SCL"), b: null },
      { id: "sda", a: pinKey(a.id, "SDA"), b: null },
    ])
    loop.setLogic(true)
    loop.setRunning(true)
    const store = new LogicStore()
    for (let clock = 0; clock <= 3; clock += 0.25) {
      loop.advance(clock)
      const s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    expect(part.done).toBe(true)
    const on = (ch: string) => store.eventsOn(ch, 0, 1).map((e) => [e.kind, e.object, Math.round((e.to - e.from) * 1e6)])
    expect(on("scl")).toEqual([["stretch", b.id, 50]])
    expect(on(busProbeId("w", "scl"))).toEqual([["stretch", b.id, 50]])
    expect(on("sda")).toEqual([])
    expect(store.eventsOn("scl", 0.5, 1)).toEqual([])
    store.clear()
    expect(store.eventsOn("scl", 0, 1)).toEqual([])
  })
})

const i2cWatch = (id: string, name: string, part: string): BusWatch => ({ id, name, protocol: "i2c", pins: { sda: `${part}:SDA`, scl: `${part}:SCL` }, labels: {}, device: part, stack: "auto", options: DEFAULT_BUS_OPTIONS, color: "#d946ef" })

/** Two buses at once, and a stretch the model reported on the first one's SCL during its first transaction. */
class Bench extends Capture {
  readonly reported: BusEventOn[] = [{ kind: "stretch", object: "obj-u3", channels: [busProbeId("a", "scl")], from: 0.2e-3, to: 0.212e-3 }]
  eventsOn(channel: string, from: number, to: number) {
    return this.reported.filter((e) => e.channels.includes(channel) && e.from <= to && e.to >= from)
  }
}

function bench() {
  const a = i2cBus([
    { at: 0.1e-3, bytes: [[0x3c << 1, true], [0x00, true], [0xae, true]] },
    { at: 3e-3, bytes: [[0x3c << 1, true], [0x00, true]] },
  ])
  const b = i2cBus([{ at: 0.15e-3, bytes: [[0x68 << 1, true], [0x00, true]] }])
  return new Bench({ [busProbeId("a", "sda")]: a.sda, [busProbeId("a", "scl")]: a.scl, [busProbeId("b", "sda")]: b.sda, [busProbeId("b", "scl")]: b.scl })
}

describe("a stretch in the Bus tab", () => {
  const s = new BusSession()
  const cap = bench()
  const buses = [i2cWatch("a", "I2C1", "U2"), i2cWatch("b", "I2C2", "U4")]
  for (let t = 0; t <= 10e-3 + 1e-12; t += 0.5e-3) {
    cap.end = t
    s.sync(cap, buses)
  }
  const ref = (o: string) => (o === "obj-u3" ? "U3" : undefined)
  const rowsOf = (bus: string) => s.rows.filter((r) => r.bus === bus)

  it("is a note on the transaction it fell in, named by the part that held SCL", () => {
    const [first, second] = rowsOf("a")
    expect(first.stretch).toEqual({ total: expect.closeTo(12e-6, 12), by: ["obj-u3"] })
    expect(resultFlags(first, ref).at(-1)).toEqual({ text: "stretch 12 µs · U3", tone: "note" })
    expect(isErrorRow(first), "a stretch is the bus working as specified").toBe(false)
    expect(second.stretch).toBeUndefined()
  })

  it("not on another bus's transaction at the same time", () => {
    expect(rowsOf("b").every((r) => !r.stretch)).toBe(true)
  })

  it("is found by a search and logged in the CSV's stretch_s", () => {
    const rows = s.rows
    expect(searchRows(rows, "stretch", (id) => id).map((i) => rows[i].bus)).toEqual(["a"])
    const csv = busCsv(rows, (id) => id, (i) => i + 1).split("\n")
    const col = csv[0].split(",").indexOf("stretch_s")
    expect(col).toBeGreaterThan(0)
    expect(csv.slice(1, -1).map((l) => l.split(",")[col])).toEqual(["0.000012000", "", ""])
  })
})

/** A core in a worker hands its stretches over a snapshot late: after the row they belong to was logged. */
class LateBench extends Bench {
  override readonly reported: BusEventOn[] = []
  eventsTaken = 0
  eventsFromSince(since: number) {
    return Math.min(...this.reported.slice(since).map((e) => e.from))
  }
  report(e: BusEventOn) {
    this.reported.push(e)
    this.eventsTaken++
  }
}

describe("a stretch that comes late (an AVR's TWI slave, its core in a worker)", () => {
  it("reaches the row already logged, and only that one", () => {
    const s = new BusSession()
    const cap = new LateBench({ ...bench().lines })
    const buses = [i2cWatch("a", "I2C1", "U2"), i2cWatch("b", "I2C2", "U4")]
    for (let t = 0; t <= 5e-3 + 1e-12; t += 0.5e-3) {
      cap.end = t
      s.sync(cap, buses)
    }
    const first = () => s.rows.filter((r) => r.bus === "a")[0]
    expect(first().open).toBeUndefined()
    expect(first().stretch).toBeUndefined()
    cap.report({ kind: "stretch", object: "obj-u1", channels: [busProbeId("a", "scl")], from: 0.2e-3, to: 0.24e-3 })
    expect(s.sync(cap, buses)).toBe(true)
    expect(first().stretch).toEqual({ total: expect.closeTo(40e-6, 12), by: ["obj-u1"] })
    expect(s.rows.filter((r) => r.stretch).length).toBe(1)
    // Read once: the next chunk does not walk the log again.
    expect(s.sync(cap, buses)).toBe(false)
  })
})
