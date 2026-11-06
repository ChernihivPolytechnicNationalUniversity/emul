/**
 * A restart of the bench (emul-kb protocols/research/bus-decisions-lifecycle.md, B4): the logs keep
 * their runs, the captures start afresh. The Computer tab's log keeps what each port said under a
 * separator "Run 2 · restarted 14:07:31", and reads the new run clean (a line left open is closed,
 * the fault counts start over, nothing becomes unread); the Bus tab's rows keep their run, numbered
 * on through it, found by "run2".
 */
import { describe, expect, it } from "vitest"
import { SerialStore } from "@/components/computer/serial-store"
import { BusSession, searchRows } from "@/components/bus/bus-session"
import { DEFAULT_BUS_OPTIONS, busProbeId, type BusWatch } from "@/components/bus/bus-model"
import { runLabel } from "@/lib/runs"
import { LogicStore } from "@/components/logic/logic-store"
import type { LogicChunk } from "@/sim/loop"
import { Capture, i2cBus } from "../lib/edge-capture"

const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0))

describe("the Computer tab's log across a restart", () => {
  it("keeps the rows under a separator, closes the open line, counts faults afresh, adds nothing unread", () => {
    const store = new SerialStore()
    store.push({ p: [{ t: 0.1, kind: "rx", bytes: bytes("tick 1\ntick 2") }, { t: 0.2, kind: "framing", bytes: [] }] })
    store.closedByUser.add("p")
    const log = store.log("p")
    const unread = store.unread("p")
    store.restart(2, new Date(2026, 10, 5, 14, 7, 31))
    expect(log.text.map((r) => r.text)).toEqual(["tick 1", "tick 2", "framing error", "Run 2 · restarted 14:07:31"])
    expect(log.text.at(-1)).toMatchObject({ kind: "event", event: "run" })
    expect(log.hex.at(-1)).toMatchObject({ kind: "run", label: "Run 2 · restarted 14:07:31" })
    expect([log.framing, log.lastRx]).toEqual([0, null])
    expect(store.unread("p")).toEqual(unread)
    expect(store.closedByUser.size).toBe(0)
    // The new run's first line starts a row of its own, not the tail of "tick 2".
    store.push({ p: [{ t: 0.05, kind: "rx", bytes: bytes("tick 1\n") }] })
    expect(log.text.at(-1)).toMatchObject({ kind: "rx", text: "tick 1", t: 0.05 })
    expect(log.hex.at(-1)).toMatchObject({ kind: "rx", bytes: bytes("tick 1\n") })
  })

  it("Clear and another bench still empty it", () => {
    const store = new SerialStore()
    store.push({ p: [{ t: 0.1, kind: "rx", bytes: bytes("x\n") }] })
    store.clear()
    expect(store.peek("p")).toBeUndefined()
  })
})

describe("the Bus tab's log across a restart", () => {
  const watch: BusWatch = { id: "a", name: "I2C1", protocol: "i2c", pins: { sda: "U2:SDA", scl: "U2:SCL" }, labels: {}, device: "U2", stack: "auto", options: DEFAULT_BUS_OPTIONS, color: "#d946ef" }
  const run = () => {
    const i2c = i2cBus([
      { at: 0.1e-3, bytes: [[0x3c << 1, true], [0x00, true]] },
      { at: 2e-3, bytes: [[0x50 << 1, true], [0x10, true]] },
      { at: 4e-3, bytes: [[0x3c << 1, true], [0x01, true]] },
    ])
    return new Capture({ [busProbeId("a", "sda")]: i2c.sda, [busProbeId("a", "scl")]: i2c.scl })
  }
  const stream = (s: BusSession, cap: Capture) => {
    for (let t = 0; t <= 6e-3 + 1e-12; t += 0.5e-3) {
      cap.end = t
      s.sync(cap, [watch])
    }
  }

  it("keeps run 1's rows, numbers run 2's on after them, labels the runs, finds run2", () => {
    const s = new BusSession()
    stream(s, run())
    s.restart()
    stream(s, run())
    const rows = s.rows
    expect(rows.map((r) => r.run)).toEqual([1, 1, 1, 2, 2, 2])
    expect(rows.map((_, i) => s.numberAt(i))).toEqual([1, 2, 3, 4, 5, null])
    expect(s.runLabel(2)).toMatch(/^Run 2 · restarted \d\d:\d\d:\d\d$/)
    expect(searchRows(rows, "run2", (id) => id)).toEqual([3, 4, 5])
  })

  it("names the first run as started", () => {
    expect(runLabel(1, new Date(2026, 10, 5, 9, 0, 0))).toBe("Run 1 · started 09:00:00")
  })
})

describe("the analyser's store across a restart it was not told of", () => {
  const chunk = (times: number[], end: number): LogicChunk => ({ count: times.length, times: Float64Array.from(times), codes: Uint16Array.from(times.map((_, i) => i % 2)), levels: Uint16Array.of(1), end, dropped: false, events: [] })

  it("a chunk from before its newest edge starts it afresh: no edges running back in time", () => {
    const store = new LogicStore()
    store.push(chunk([116.9, 116.95], 117), ["a"])
    store.push(chunk([0.01, 0.02], 0.05), ["a"])
    const e = store.edges("a")!
    expect([...e.times.slice(0, e.count)]).toEqual([0.01, 0.02])
    expect([store.start, store.end]).toEqual([0.05, 0.05])
  })
})
