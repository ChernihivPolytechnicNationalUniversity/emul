/**
 * Clock stretching in the Bus tab (emul-kb protocols/research/bus-decisions-table.md, B9): only
 * the model says a slave held SCL (on the waveform a slow master looks the same), so a part's
 * stretch travels as an event with the analyser's chunk, onto every probe of its SCL net, and
 * the transaction it fell in gets a note "stretch 50 µs · U3" — a note, not a fault — and a
 * stretch_s column in the CSV. A bus on other nets at the same time gets nothing.
 */
import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { builder } from "@/schematic/builder"
import { pinKey } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"
import { LogicStore, type BusEventOn } from "@/components/logic/logic-store"
import { BusSession, busCsv, isErrorRow, resultFlags, searchRows } from "@/components/bus/bus-session"
import { DEFAULT_BUS_OPTIONS, busProbeId, type BusWatch } from "@/components/bus/bus-model"
import { ldi, lds, prog, rjmp, sts } from "../lib/avr-asm"
import { Capture, i2cBus } from "../lib/edge-capture"

const [TWBR, TWAR, TWDR, TWCR] = [0xb8, 0xba, 0xbb, 0xbc]
const R16 = 16
const R17 = 17
const brne = (k: number) => [0xf401 | ((k & 0x7f) << 3)]
const dec = (d: number) => [0x940a | (d << 4)]
const write = (register: number, value: number) => prog(ldi(R16, value), sts(register, R16))
/** Until TWCR.TWINT is set: LDS, SBRS R16,7 and back. */
const untilDone = prog(lds(R16, TWCR), [0xff07], rjmp(-4))
const THREE_CYCLES = 50
/** The program as an Intel HEX file. */
const image = (words: number[]) => {
  const record = (address: number, type: number, data: number[]) => {
    const bytes = [data.length, address >> 8, address & 0xff, type, ...data]
    return ":" + [...bytes, -bytes.reduce((sum, b) => sum + b, 0) & 0xff].map((b) => b.toString(16).padStart(2, "0")).join("")
  }
  return btoa([...words.map((w, i) => record(2 * i, 0, [w & 0xff, w >> 8])), record(0, 1, [])].join("\n"))
}

/** ATmega328P §22.7: a master writes one byte to address 0x20; the slave holds SCL while its TWINT is set, 50 turns of a loop here. */
const MASTER = prog(write(TWBR, 2), ldi(R17, 0), dec(R17), brne(-2), write(TWCR, 0xa4), untilDone, write(TWDR, 0x40), write(TWCR, 0x84), untilDone, write(TWDR, 0x55), write(TWCR, 0x84), untilDone, write(TWCR, 0x94), rjmp(-1))
const answer = prog(untilDone, ldi(R17, THREE_CYCLES), dec(R17), brne(-2), write(TWCR, 0xc4))
const SLAVE = prog(write(TWAR, 0x40), write(TWCR, 0xc4), answer, rjmp(-answer.length - 1))

describe("a part's stretch through the loop", () => {
  it("reaches the analyser's store on every probe of its SCL net, and no other", () => {
    const { doc, place, wire } = builder(GRID)
    const rail = place("supply", 20, 0, { value: "+5V", voltage: "5 V" })
    const gnd = place("ground", 20, 60)
    const [a, b] = [MASTER, SLAVE].map((words, i) => {
      const chip = place("atmega328p", 40 + 40 * i, 10, { firmware: "program.hex", firmwareData: image(words) })
      for (const pin of ["VCC", "AVCC"]) wire(rail, "V", chip, pin)
      wire(chip, "GND", gnd, "GND")
      return chip
    })
    for (const [pin, x] of [["PC5", 20], ["PC4", 24]] as const) {
      const r = place("resistor", x, 4, { value: "4.7 kΩ", power: "0.25" }, 90)
      wire(rail, "V", r, "1")
      wire(r, "2", a, pin)
      wire(a, pin, b, pin)
    }

    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    // Two probes on SCL (Logic's and a watched bus's), one on SDA.
    loop.setProbes([
      { id: "scl", a: pinKey(a.id, "PC5"), b: null },
      { id: busProbeId("w", "scl"), a: pinKey(b.id, "PC5"), b: null },
      { id: "sda", a: pinKey(a.id, "PC4"), b: null },
    ])
    loop.setLogic(true)
    loop.setRunning(true)
    const store = new LogicStore()
    for (let clock = 0; clock <= 100; clock += 1) {
      loop.advance(clock)
      const s = loop.snapshot()!
      if (s.logic) store.push(s.logic, s.traceProbes)
    }
    const on = (ch: string) => store.eventsOn(ch, 0, 1)
    // The address and the byte. 1 MHz from the factory's fuses: three cycles a turn, and some for the way in and out.
    expect(on("scl").map((e) => [e.kind, e.object])).toEqual([["stretch", b.id], ["stretch", b.id]])
    for (const { from, to } of on("scl")) expect((to - from) * 1e6, `${from} ${to}`).toBeNear(3 * THREE_CYCLES, 20)
    expect(on(busProbeId("w", "scl"))).toEqual(on("scl").map((e) => expect.objectContaining({ from: e.from, to: e.to })))
    expect(on("sda")).toEqual([])
    expect(store.eventsOn("scl", 0.5, 1)).toEqual([])
    store.clear()
    expect(on("scl")).toEqual([])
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
    expect(s.rows.filter((r) => r.stretch)).toHaveLength(1)
    // Read once: the next chunk does not walk the log again.
    expect(s.sync(cap, buses)).toBe(false)
  })
})
