/** @module-tag slow */
/**
 * B4's marks within a run: what happens to a board while the bench goes on (its RESET pulled by
 * the PC's DTR, the debugger's reset, a new image, its supply gone and back) comes out of the model
 * as a mark at its own time, and onto the PC's ports whose lines the board is on, as a note in
 * their stream. The Bus log and the waveform place them; the page adds a probe's move along its wire.
 * Firmware: firmware/avr/examples/blink.c ("tick n" a second at 9600 baud from reset).
 */
import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop, type BenchMark } from "@/sim/loop"
import { BusSession } from "@/components/bus/bus-session"
import { probeMoves, type BusWatch } from "@/components/bus/bus-model"
import { SourceLog } from "@/components/computer/serial-store"
import { exampleBase64 } from "../lib/firmware"

function uno() {
  const { doc, place } = builder(GRID)
  const board = place("arduino-uno", 10, 10, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
  doc.parts[partKey(board.id, "USB")] = { on: true }
  doc.parts[partKey(board.id, "RESET-EN")] = { on: true }
  const port = `${board.id}:VCP-RX`
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  const marks: BenchMark[] = []
  const notes: string[] = []
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 20)
      loop.advance(clock)
      const s = loop.snapshot()!
      marks.push(...s.marks)
      for (const c of s.serial[port] ?? []) if (c.kind === "note") notes.push(c.note!)
    }
  }
  loop.setPortFormat(port, 9600, "8N1")
  return { loop, doc, board, port, run, marks, notes }
}

describe("marks within a run", () => {
  it("the first power-up is the run itself: no mark", () => {
    const b = uno()
    b.run(1)
    expect(b.marks).toEqual([])
  })

  it("the PC's DTR resets the board: a mark at that time, and a note in the port's stream", () => {
    const b = uno()
    b.run(1.2)
    b.loop.setPortLines(b.port, { open: true, dtr: true })
    b.run(0.2)
    expect(b.marks).toHaveLength(1)
    expect(b.marks[0]).toMatchObject({ object: b.board.id, kind: "reset", text: "U1 reset · DTR" })
    expect(b.marks[0].t).toBeGreaterThan(1.19)
    expect(b.marks[0].t).toBeLessThan(1.3)
    expect(b.notes).toContain("U1 reset · DTR")
  })

  it("the debugger's reset and a new image are marked", () => {
    const b = uno()
    b.run(0.5)
    b.loop.resetCore(b.board.id)
    b.run(0.1)
    expect(b.marks.map((m) => m.text)).toEqual(["U1 reset by the debugger"])
    const flash = (name: string, file: string) => b.loop.setDoc({ ...b.doc, objects: b.doc.objects.map((o) => (o.id === b.board.id ? { ...o, props: { ...o.props, firmware: name, firmwareData: exampleBase64(file) } } : o)) })
    // The same bytes under a new name reload nothing: the image is what counts.
    flash("again.elf", "avr-blink.elf")
    b.run(0.1)
    expect(b.marks.map((m) => m.kind)).toEqual(["debug-reset"])
    flash("avr-adc.elf", "avr-adc.elf")
    b.run(0.1)
    expect(b.marks.map((m) => m.text)).toEqual(["U1 reset by the debugger", "U1 reflashed · avr-adc.elf"])
  })

  it("the USB cable pulled and plugged back: lost power, powered up", () => {
    const b = uno()
    b.run(0.5)
    b.loop.setParts({ ...b.doc.parts, [partKey(b.board.id, "USB")]: { on: false } })
    b.run(0.3)
    b.loop.setParts({ ...b.doc.parts, [partKey(b.board.id, "USB")]: { on: true } })
    b.run(0.3)
    expect(b.marks.map((m) => m.text)).toEqual(["U1 lost power", "U1 powered up"])
    expect(b.marks[0].t).toBeLessThan(b.marks[1].t)
  })

  it("a board resetting in a loop floods nothing: at most 256 marks a snapshot", () => {
    const b = uno()
    b.run(0.2)
    for (let i = 0; i < 400; i++) b.loop.resetCore(b.board.id)
    expect(b.loop.snapshot()!.marks).toHaveLength(256)
    expect(b.loop.snapshot()!.marks).toHaveLength(0)
  })

  it("a restart forgets the marks not yet handed over", () => {
    const b = uno()
    b.run(0.2)
    b.loop.resetCore(b.board.id)
    b.loop.restart()
    expect(b.loop.snapshot()?.marks ?? []).toEqual([])
  })
})

describe("the Bus log places marks between the transactions they fell between", () => {
  const row = (run: number, start: number) => ({ key: `${run}:${start}`, bus: "b", run, packet: { start, end: start + 0.001 } as never, meaning: null })

  it("in time order, within a run; after the last row they trail the log", () => {
    const s = new BusSession()
    s.mark(1.5, "U1 reset · DTR")
    s.mark(0.5, "late but earlier")
    const a = row(1, 1)
    const b = row(1, 2)
    expect(s.marksBefore(null, a).map((m) => m.text)).toEqual(["late but earlier"])
    expect(s.marksBefore(a, b).map((m) => m.text)).toEqual(["U1 reset · DTR"])
    expect(s.marksAfter(b)).toEqual([])
    s.mark(3, "U1 lost power")
    expect(s.marksAfter(b).map((m) => m.text)).toEqual(["U1 lost power"])
  })

  it("a mark belongs to its run: the next run's first row does not show the last run's", () => {
    const s = new BusSession()
    s.mark(5, "run 1's")
    s.restart()
    s.mark(0.2, "run 2's")
    expect(s.marksBefore(row(1, 4), row(2, 1)).map((m) => m.text)).toEqual(["run 2's"])
    s.clear()
    expect(s.marksAfter(null)).toEqual([])
  })
})

describe("a probe's move along its wire (B10)", () => {
  const bus = (over: Partial<BusWatch>): BusWatch =>
    ({ id: "b1", name: "I2C1", protocol: "i2c", pins: { sda: "u2:SDA", scl: "u2:SCL" }, labels: { sda: "U2.SDA", scl: "U2.SCL" }, device: "u2", stack: [], options: {}, color: "#000", state: "live", ...over }) as BusWatch
  const present = (gone: string[]) => (id: string) => !gone.includes(id)

  it("the part removed, the probes on the board's pins", () => {
    const now = bus({ pins: { sda: "u1:D14", scl: "u1:D15" }, labels: { sda: "U1.D14", scl: "U1.D15" } })
    expect(probeMoves(bus({}), now, present(["u2"]))).toEqual(["I2C1: U2 removed · SDA → U1.D14 · SCL → U1.D15"])
  })

  it("detached, and back with Undo", () => {
    const gone = bus({ pins: {}, labels: {}, state: "detached" })
    expect(probeMoves(bus({}), gone, present(["u2"]))).toEqual(["I2C1 detached · U2 removed"])
    expect(probeMoves(gone, bus({}), present([]))).toEqual(["I2C1 back on U2.SDA, U2.SCL"])
  })

  it("nothing moved: nothing said", () => {
    expect(probeMoves(bus({}), bus({ name: "renamed" }), present([]))).toEqual([])
  })
})

describe("the Computer tab's hex view keeps notes", () => {
  it("a note breaks the 16-byte rows: what comes after starts its own", () => {
    const log = new SourceLog()
    log.push({ t: 0, kind: "rx", bytes: [0x41, 0x42] })
    log.push({ t: 0.1, kind: "note", bytes: [], note: "U1 reset · DTR" })
    log.push({ t: 0.2, kind: "rx", bytes: [0x43] })
    expect(log.hex.map((r) => [r.kind, r.bytes.length, r.label])).toEqual([
      ["rx", 2, undefined],
      ["mark", 0, "U1 reset · DTR"],
      ["rx", 1, undefined],
    ])
  })
})
