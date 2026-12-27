/**
 * The serial stream the Computer tab shows: the loop stamps what crosses each line (received
 * bytes, what the PC sent, breaks and errors) with simulated time and hands over only what is new;
 * the page turns it into lines and hex rows as it arrives, and counts what nobody has read yet.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { rewire } from "@/schematic/builder"
import { GRID } from "@/schematic/geometry"
import { nucleoSerial } from "@/schematic/examples"
import { SimLoop } from "@/sim/loop"
import { SerialOutbox, type SerialChunk } from "@/sim/serial-log"
import { MAX_ROWS, SerialStore, SourceLog } from "@/components/computer/serial-store"
import { parseHex, PortNamer } from "@/components/computer/sources"
import { exampleBase64 } from "../lib/firmware"

const bytes = (s: string) => [...new TextEncoder().encode(s)]
const rx = (t: number, s: string): SerialChunk => ({ t, kind: "rx", bytes: bytes(s) })

describe("the loop's outbox", () => {
  it("runs bytes of a burst into one chunk stamped at its start, and starts a new one after a pause", () => {
    const o = new SerialOutbox()
    o.push(1.0, "rx", [0x41])
    o.push(1.0002, "rx", [0x42])
    o.push(1.5, "rx", [0x43])
    expect(o.drain()).toEqual([
      { t: 1.0, kind: "rx", bytes: [0x41, 0x42] },
      { t: 1.5, kind: "rx", bytes: [0x43] },
    ])
    expect(o.drain()).toEqual([])
  })

  it("never runs a different direction or an event into a chunk", () => {
    const o = new SerialOutbox()
    o.push(1, "rx", [1])
    o.push(1, "tx", [2])
    o.push(1, "framing")
    o.push(1, "framing")
    expect(o.drain().map((c) => c.kind)).toEqual(["rx", "tx", "framing", "framing"])
  })

  it("holds a bounded amount for a page that stopped listening, newest kept", () => {
    const o = new SerialOutbox()
    for (let i = 0; i < 3000; i++) o.push(i, "rx", new Array(1000).fill(i & 0xff))
    const kept = o.drain()
    const total = kept.reduce((n, c) => n + c.bytes.length, 0)
    expect(total).toBeLessThanOrEqual(1 << 20)
    expect(kept.at(-1)!.t).toBe(2999)
  })
})

describe("the page's log of a source", () => {
  it("splits received text into lines at line feeds, dropping carriage returns, joining a line sent in pieces", () => {
    const log = new SourceLog()
    log.push(rx(1, "boot ok\r\nadc="))
    log.push(rx(2, "2047\r\n"))
    log.push(rx(3, "\r\nnext"))
    expect(log.text.map((r) => [r.t, r.text])).toEqual([
      [1, "boot ok"],
      [1, "adc=2047"],
      [3, ""],
      [3, "next"],
    ])
    expect(log.rxBytes).toBe(bytes("boot ok\r\nadc=2047\r\n\r\nnext").length)
  })

  it("puts what the PC sent on a line of its own, even mid-line", () => {
    const log = new SourceLog()
    log.push(rx(1, "> "))
    log.push({ t: 2, kind: "tx", bytes: bytes("led on\r\n") })
    log.push(rx(3, "OK\n"))
    expect(log.text.map((r) => `${r.kind}:${r.text}`)).toEqual(["rx:> ", "tx:led on\r\n", "rx:OK"])
    expect(log.txBytes).toBe(8)
  })

  it("decodes a character split across two chunks", () => {
    const log = new SourceLog()
    const b = bytes("Ω\n")
    log.push({ t: 1, kind: "rx", bytes: b.slice(0, 1) })
    log.push({ t: 1, kind: "rx", bytes: b.slice(1) })
    expect(log.text[0]!.text).toBe("Ω")
  })

  it("folds a run of the same line error into one row with a count, and counts the faults", () => {
    const log = new SourceLog()
    for (let i = 0; i < 5; i++) log.push({ t: i, kind: "framing", bytes: [] })
    log.push({ t: 9, kind: "break", bytes: [] })
    expect(log.text.map((r) => [r.event, r.count])).toEqual([
      ["framing", 5],
      ["break", 1],
    ])
    expect(log.framing).toBe(5)
    expect(log.faults).toBe(5)
  })

  it("counts a line's errors afresh once its rate or frame changes, and not when the same settings come again", () => {
    const log = new SourceLog()
    log.setFormat(9600, "8N1")
    for (let i = 0; i < 3; i++) log.push({ t: i, kind: "framing", bytes: [] })
    log.push({ t: 4, kind: "break", bytes: [] })
    log.setFormat(9600, "8N1")
    expect([log.framing, log.breaks]).toEqual([3, 1])
    log.setFormat(115200, "8N1")
    expect([log.framing, log.parity, log.breaks]).toEqual([0, 0, 0])
    expect(log.text.map((r) => r.event)).toEqual(["framing", "break"])
  })

  it("lays bytes out at most 16 to a hex row, a pause starting the next, directions never mixed", () => {
    const log = new SourceLog()
    log.push({ t: 1, kind: "rx", bytes: Array.from({ length: 20 }, (_, i) => 0x30 + i) })
    // A second later: the line was idle, a row of its own (variant B; hex-both.test.ts has the rest).
    log.push({ t: 2, kind: "rx", bytes: [0xaa] })
    log.push({ t: 3, kind: "tx", bytes: [0x55] })
    expect(log.hex.map((r) => [r.kind, r.bytes.length, !!r.wrap])).toEqual([
      ["rx", 16, false],
      ["rx", 4, true],
      ["rx", 1, false],
      ["tx", 1, false],
    ])
  })

  it("keeps at most MAX_ROWS rows, dropping the oldest", () => {
    const log = new SourceLog()
    log.push(rx(0, "x\n".repeat(MAX_ROWS + 10)))
    expect(log.text.length).toBe(MAX_ROWS)
  })
})

describe("unread", () => {
  it("counts received rows and faults since the user last looked, per source and in all", () => {
    const store = new SerialStore()
    store.push({ a: [rx(1, "one\ntwo\n")], b: [{ t: 1, kind: "parity", bytes: [] }] })
    expect(store.unread("a")).toEqual({ rows: 2, faults: 0 })
    expect(store.unread()).toEqual({ rows: 3, faults: 1 })
    store.markSeen("a")
    expect(store.unread("a")).toEqual({ rows: 0, faults: 0 })
    store.push({ a: [rx(2, "three\n")] })
    expect(store.unread("a").rows).toBe(1)
  })

  it("does not count what the PC sent itself", () => {
    const store = new SerialStore()
    store.push({ a: [{ t: 1, kind: "tx", bytes: bytes("hi\n") }, { t: 2, kind: "txbreak", bytes: [] }] })
    expect(store.unread()).toEqual({ rows: 0, faults: 0 })
  })
})

describe("port names and hex input", () => {
  it("numbers ports from COM3, keeps a number for its source and never hands it out again", () => {
    const n = new PortNamer()
    expect(n.name("u1")).toBe("COM3")
    expect(n.name("u2")).toBe("COM4")
    expect(n.name("u1")).toBe("COM3")
    expect(n.name("u3")).toBe("COM5")
  })

  it("reads hex the ways people type it", () => {
    expect(parseHex("41 42 0d 0a")).toEqual([0x41, 0x42, 0x0d, 0x0a])
    expect(parseHex("0x41,0x42")).toEqual([0x41, 0x42])
    expect(parseHex("4142")).toEqual([0x41, 0x42])
    expect(parseHex("")).toEqual([])
    expect(parseHex("414")).toBeNull()
    expect(parseHex("zz")).toBeNull()
  })
})

describe("the stream from a real board's port", () => {
  const doc = nucleoSerial.build(GRID)
  const u = doc.objects.find((o) => o.def === "nucleo-f429zi")!
  const term = doc.objects.find((o) => o.def === "serial-terminal")!
  rewire(doc, (w) => (w.from.object === term.id || w.to.object === term.id ? null : w))
  doc.objects = doc.objects.filter((o) => o.id !== term.id)
  u.props = { ...u.props, firmware: "nucleo-uart.elf", firmwareData: exampleBase64("nucleo-uart.elf") }
  const port = `${u.id}:VCP-RX`
  const loop = new SimLoop()
  const store = new SerialStore()
  let clock = 0
  const run = (seconds: number) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 30)
      loop.advance(clock)
      const snap = loop.snapshot()
      if (snap) store.push(snap.serial)
    }
  }

  beforeAll(() => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    loop.advance(clock)
    // The PC opens the port, as a terminal app does (the ST-LINK's DTR reaches nothing).
    loop.setPortLines(port, { open: true, dtr: true, rts: true })
    run(0.35)
  })

  it("arrives as stamped lines, in order, matching the text the port kept", () => {
    const rows = store.peek(port)!.text.filter((r) => r.kind === "rx")
    expect(rows.slice(0, 3).map((r) => r.text)).toEqual(["tick 0", "tick 1", "tick 2"])
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.t).toBeGreaterThanOrEqual(rows[i - 1]!.t)
    expect(rows[0]!.t).toBeGreaterThan(0)
  })

  it("records what the PC sends, at the time it goes on the line, before the board's answer", () => {
    loop.sendSerialBytes(port, bytes("hi"))
    run(0.12)
    const text = store.peek(port)!.text
    const sent = text.findIndex((r) => r.kind === "tx")
    expect(text[sent]!.text).toBe("hi")
    const answer = text.findIndex((r, i) => i > sent && r.kind === "rx" && r.text.includes("HI"))
    expect(answer).toBeGreaterThan(sent)
    expect(text[answer]!.t).toBeGreaterThan(text[sent]!.t)
  })

  it("records a break the PC sends", () => {
    loop.sendBreak(port)
    run(0.02)
    expect(store.peek(port)!.text.some((r) => r.kind === "event" && r.event === "txbreak")).toBe(true)
  })
})

describe("a sender at another rate", () => {
  const other = (t: number, kind: "rx" | "framing", data: number[] = []): SerialChunk => ({ t, kind, bytes: data, note: "74880" })
  it("is one row that names both rates, and no fault of the line", () => {
    const log = new SourceLog()
    log.setFormat(115200, "8N1")
    log.push(other(1, "framing"))
    log.push(other(1.001, "rx", [0x6c, 0xff]))
    log.push(other(1.002, "framing"))
    log.push(rx(2, "setup\n"))
    log.push({ t: 3, kind: "framing", bytes: [] })
    expect(log.text.map((r) => r.text)).toEqual(["sent at 74880 baud, read at 115200: 2 bytes unreadable (l·)", "setup", "framing error"])
    expect([log.unreadable, log.framing, log.faults, log.rxBytes]).toEqual([2, 1, 1, 8])
    expect(log.hex[0].bytes).toEqual([0x6c, 0xff])
  })
})
