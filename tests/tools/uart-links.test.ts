import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { partKey } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { exampleBase64 } from "../lib/firmware"

const terminal = "serial-terminal"
const bridges = ["usb-uart-ch340g", "usb-uart-cp2102", "usb-uart-ft232rl"]

/** A single port with a jumper, or two UARTs with crossed data wires. No MCU drives these nets. */
function link(first: string, second?: string, baud = 115200, frame = "8N1") {
  const { doc, place, wire } = builder(GRID)
  const endpoint = (model: string, x: number) => {
    const adapter = model !== terminal
    const part = place(model, x, 0, adapter ? {} : { baud: String(baud), format: frame })
    if (model === "usb-uart-ft232rl") doc.parts[partKey(part.id, "VIO")] = { on: false }
    return { part, adapter, tx: adapter ? "TXD" : "TX", rx: adapter ? "RXD" : "RX", id: adapter ? `${part.id}:TXD` : part.id }
  }
  const a = endpoint(first, 0)
  const b = second ? endpoint(second, 40) : a
  wire(a.part, a.tx, b.part, b.rx)
  if (a !== b) {
    wire(b.part, b.tx, a.part, a.rx)
    if (a.adapter && b.adapter) wire(a.part, "GND", b.part, "GND")
  }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  let clock = 0
  loop.advance(0)
  for (const p of new Set([a, b])) {
    if (!p.adapter) continue
    loop.setPortFormat(p.id, baud, frame)
    loop.setPortLines(p.id, { open: true })
  }
  const run = () => {
    clock += 20
    loop.advance(clock)
    return loop.snapshot()!
  }
  run()
  return { loop, doc, a, b, run }
}

const received = (s: Snapshot, id: string) => (s.serial[id] ?? []).filter((c) => c.kind === "rx").flatMap((c) => c.bytes)

describe("direct UART links", () => {
  it.each([
    ["arduino-uno", "IOL-1", "IOL-2"],
    ["arduino-nano", "J1-2", "J1-1"],
    ["arduino-uno", "VCP-RX", "VCP-TX"],
    ["arduino-nano", "VCP-RX", "VCP-TX"],
    ["nucleo-f429zi", "VCP-RX", "VCP-TX"],
    ["nucleo-l476rg", "VCP-RX", "VCP-TX"],
    ["open746i-c", "VCP-RX", "VCP-TX"],
    ["open746i-c", "P20-27", "P20-26"],
  ])("%s loops back through a %s–%s jumper without firmware", (model, rx, tx) => {
    const { doc, place, wire } = builder(GRID)
    const board = place(model, 0, 0)
    wire(board, rx, board, tx)
    const port = `${board.id}:VCP-RX`
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    loop.setPortLines(port, { open: true })
    loop.sendSerial(port, "Hi")
    loop.advance(20)
    expect(loop.snapshot()!.ports[port].text).toBe("Hi")
  })

  // An adaptive step just after power-on can be so short that a few picofarads seem to hold the line.
  it.each([
    ["nothing", undefined, "Hi"],
    ["1 nF", "1 nF", "Hi"],
    ["1 µF, too much for it,", "1 µF", ""],
  ])("an Uno's loop through its two 1 kΩ, with %s on the line, carries the same in every timing", (_, value, text) => {
    const heard = [undefined, 0, 1, 2, 3].map((precision) => {
      const { doc, place, wire } = builder(GRID)
      const board = place("arduino-uno", 0, 0)
      wire(board, "IOL-1", board, "IOL-2")
      if (value) {
        const c = place("capacitor", 60, 0, { value })
        wire(board, "IOL-1", c, "1")
        wire(c, "2", board, "POWER-6")
      }
      const port = `${board.id}:VCP-RX`
      const loop = new SimLoop()
      loop.setTiming({ mode: precision === undefined ? "fixed" : "adaptive", precision: precision ?? 1 })
      loop.setDoc(doc)
      loop.setParts(doc.parts)
      loop.setRunning(true)
      loop.advance(0)
      loop.setPortLines(port, { open: true })
      loop.sendSerial(port, "Hi")
      loop.advance(20)
      return loop.snapshot()!.ports[port].text
    })
    expect(heard).toEqual(heard.map(() => text))
  })

  it.each(["arduino-uno", "arduino-nano"])("%s starts with a terminal on D0/D1 and replies through its firmware", (model) => {
    const { doc, place, wire } = builder(GRID)
    const board = place(model, 0, 0, { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") })
    const term = place(terminal, -20, 0, { baud: "9600" })
    wire(term, "TX", board, model === "arduino-uno" ? "IOL-1" : "J1-2")
    wire(term, "RX", board, model === "arduino-uno" ? "IOL-2" : "J1-1")
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    for (let t = 10; t <= 150; t += 10) loop.advance(t)
    loop.sendSerial(term.id, "hi")
    loop.advance(170)
    const s = loop.snapshot()!
    expect(s.damage[board.id]).toBeUndefined()
    expect(s.terminals[term.id].text).toBe("HI")
  })

  it("does not transmit through a common ground", () => {
    const { doc, place, wire } = builder(GRID)
    const a = place(terminal, 0, 0)
    const b = place(terminal, 20, 0)
    wire(a, "TX", place("ground", 0, 10), "GND")
    wire(b, "RX", place("ground", 20, 10), "GND")
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    loop.sendSerial(a.id, "Hi")
    loop.advance(20)
    expect(received(loop.snapshot()!, b.id)).toEqual([])
  })

  it.each([
    ["22 Ω", ""],
    ["4.7 kΩ", "Hi"],
  ])("checks whether TX can pull RX low against a %s pull-up", (value, expected) => {
    const { doc, place, wire } = builder(GRID)
    const tx = place(terminal, 0, 0, { baud: "9600" })
    const rx = place(terminal, 30, 0, { baud: "9600" })
    const r = place("resistor", 10, -15, { value })
    wire(tx, "TX", rx, "RX")
    wire(r, "1", tx, "TX")
    wire(r, "2", place("supply", 13, -20), "V")
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    loop.sendSerial(tx.id, "Hi")
    loop.advance(20)
    expect(loop.snapshot()!.terminals[rx.id].text).toBe(expected)
  })

  it.each(["supply", "pull-down", "firmware"])("does not echo through a D0–D1 jumper held by %s", (load) => {
    const { doc, place, wire } = builder(GRID)
    const uno = place("arduino-uno", 0, 0, load === "firmware" ? { firmware: "avr-blink.elf", firmwareData: exampleBase64("avr-blink.elf") } : {})
    wire(uno, "IOL-1", uno, "IOL-2")
    if (load === "supply") wire(uno, "IOL-1", uno, "POWER-5")
    if (load === "pull-down") {
      const r = place("resistor", 40, 0, { value: "100 Ω" })
      wire(uno, "IOL-1", r, "1")
      wire(r, "2", uno, "POWER-7")
    }
    const port = uno.id + ":VCP-RX"
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    loop.setPortLines(port, { open: true })
    const start = load === "firmware" ? 200 : 0
    for (let t = 10; t <= start; t += 10) loop.advance(t)
    loop.sendSerial(port, "q")
    loop.advance(start + 4)
    expect(loop.snapshot()!.ports[port].text).toBe("")
  })

  it("ignores errors and partial frames sent to a closed port", () => {
    const { loop, a, b, run } = link(terminal, bridges[1], 9600, "8E1")
    loop.setPortFormat(b.id, 9600, "8O1")
    loop.setPortLines(b.id, { open: false })
    loop.sendSerial(a.id, "x")
    loop.sendBreak(a.id)
    const closed = run().ports[b.id]
    expect(closed.parityErrors).toBe(0)
    expect(closed.breaks).toBe(0)
    loop.setPortFormat(b.id, 9600, "8E1")
    loop.sendSerialBytes(a.id, [0x00])
    loop.advance(40.8)
    loop.setPortLines(b.id, { open: true })
    expect(received(run(), b.id)).toEqual([])
  })

  it.each([terminal, ...bridges])("%s receives its own bytes through a TX to RX jumper", (model) => {
    const { loop, a, run } = link(model)
    loop.sendSerial(a.id, "Hi\r\n")
    const s = run()
    expect(received(s, a.id)).toEqual([0x48, 0x69, 0x0d, 0x0a])
    expect((a.adapter ? s.ports : s.terminals)[a.id].text).toBe("Hi\r\n")
    expect(received(run(), a.id)).toEqual([])
  })

  it("only delivers to connected receivers, even when a whole frame fits in one step", () => {
    const { doc, place, wire } = builder(GRID)
    const rx = place(terminal, 40, 0, { baud: "921600" })
    const tx = place(terminal, 0, 0, { baud: "921600" })
    wire(tx, "TX", rx, "RX")
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(0)
    const bytes = [0x00, 0x55, 0xff, 0xaa, 0x00]
    loop.sendSerialBytes(tx.id, bytes)
    loop.sendSerial(rx.id, "unwired")
    loop.advance(20)
    const s = loop.snapshot()!
    expect(received(s, rx.id)).toEqual(bytes)
    expect(received(s, tx.id)).toEqual([])
  })

  it.each([
    [terminal, terminal],
    ...bridges.map((b) => [terminal, b]),
    ...bridges.flatMap((a, i) => bridges.slice(i + 1).map((b) => [a, b])),
  ])("%s and %s exchange simultaneous bursts in both directions", (first, second) => {
    const { loop, a, b, run } = link(first, second)
    loop.sendSerialBytes(a.id, [0x55, 0x00, 0xff])
    loop.sendSerialBytes(b.id, [0xaa, 0xff, 0x00])
    const s = run()
    expect(received(s, b.id)).toEqual([0x55, 0x00, 0xff])
    expect(received(s, a.id)).toEqual([0xaa, 0xff, 0x00])
  })

  it("runs the receiver at its own frame settings and reports breaks", () => {
    const { loop, a, b, run } = link(terminal, bridges[0], 9600, "8E1")
    loop.setPortFormat(b.id, 9600, "8O1")
    loop.sendSerial(a.id, "A")
    const s = run()
    expect(received(s, b.id)).toEqual([])
    expect(s.ports[b.id].parityErrors).toBe(1)
    loop.sendBreak(b.id)
    expect(run().terminals[a.id].breaks).toBe(1)
  })

  it("does not replay bytes sent while the receiver was closed or unplugged", () => {
    const { loop, doc, a, b, run } = link(terminal, bridges[1], 9600)
    loop.setPortLines(b.id, { open: false })
    loop.sendSerial(a.id, "A")
    expect(received(run(), b.id)).toEqual([])
    loop.setPortLines(b.id, { open: true })
    loop.setParts({ ...doc.parts, [partKey(b.part.id, "USB")]: { on: false } })
    loop.sendSerial(a.id, "B")
    expect(received(run(), b.id)).toEqual([])
    loop.setParts(doc.parts)
    loop.sendSerial(a.id, "C")
    expect(received(run(), b.id)).toEqual([0x43])
  })
})
