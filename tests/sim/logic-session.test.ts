/**
 * The analyser's protocol trigger (src/components/logic/logic-session.ts): armed, it fires once on
 * the first row after arming that trips it — not on what was captured before — and waits to be
 * armed again; a NACK is an address or byte refused, never the master's last-byte NACK; a search
 * trigger needs every term; a capture that starts over keeps it armed.
 */
import { describe, expect, it } from "vitest"
import { DEFAULT_DECODER, type DecoderConfig } from "@/components/logic/decoder-config"
import { LogicSession, trips } from "@/components/logic/logic-session"
import type { EdgeSource, Packet } from "@/components/logic/frame-log"
import { encodeFrame, uartFormat, type Edge } from "@/sim/uart-frame"
import type { EdgeSeries } from "@/sim/protocols"

const BAUD = 115200
class Capture implements EdgeSource {
  end = 0
  private readonly line: Edge[]
  constructor(line: Edge[]) {
    this.line = line
  }
  edges(): EdgeSeries | null {
    const seen = this.line.filter((e) => e.time <= this.end)
    return { times: Float64Array.from(seen.map((e) => e.time)), levels: Uint8Array.from(seen.map((e) => (e.level ? 1 : 0))), count: seen.length, last: true }
  }
}
const ticks = (n: number): Edge[] => {
  const f = uartFormat(BAUD)
  const out: Edge[] = []
  for (let k = 0; k < n; k++) [...`tick ${k}\n`].forEach((c, i) => out.push(...encodeFrame(c.charCodeAt(0), k * 1e-3 + (i * 10) / BAUD, f)))
  return out
}
const cfg: DecoderConfig = { ...DEFAULT_DECODER, protocol: "uart", baud: BAUD, roles: { rx: "rx" } }

/** Run the capture to `until` in steps, as chunks arrive, checking the trigger after each. */
function run(s: LogicSession, cap: Capture, from: number, until: number) {
  const fired: string[] = []
  for (let t = from; t <= until + 1e-12; t += 0.1e-3) {
    cap.end = t
    s.sync(cap, cfg)
    const f = s.check("uart")
    if (f) fired.push(String.fromCharCode(...f.packet.data.slice(0, 4)))
  }
  return fired
}

describe("protocol trigger", () => {
  it("fires once, on the first matching row after arming, and not on what came before", () => {
    const cap = new Capture(ticks(10))
    const s = new LogicSession()
    // "tick 1" goes by unarmed.
    expect(run(s, cap, 0, 2.5e-3)).toEqual([])
    s.arm({ kind: "match", query: "tick" }, cap.end)
    expect(run(s, cap, 2.6e-3, 10e-3)).toEqual(["tick"])
    expect(s.armed).toBe(false)
    expect(s.fired?.why).toBe("tick")
    // The row is the one at 3 ms ("tick 3"), however much of it had arrived when the trigger fired.
    expect(s.takeFocus()?.start).toBeCloseTo(3e-3, 6)
    expect(s.takeFocus()).toBeNull()
  })

  it("needs every term, phrases in quotes, and fires again only when armed again", () => {
    const cap = new Capture(ticks(10))
    const s = new LogicSession()
    s.arm({ kind: "match", query: '"tick 7"' }, 0)
    expect(run(s, cap, 0, 10e-3)).toEqual(["tick"])
    expect(s.fired!.packet.start).toBeCloseTo(7e-3, 6)
    expect(run(s, cap, 10e-3, 10e-3)).toEqual([])
  })

  it("stays armed through a capture that starts over, and counts from its start", () => {
    const cap = new Capture(ticks(4))
    const s = new LogicSession()
    run(s, cap, 0, 4e-3)
    s.arm({ kind: "match", query: "tick" }, cap.end)
    // The bench restarts: the capture is empty again, then "tick 0" is the first row after arming.
    expect(run(s, cap, 0, 1e-3)).toEqual(["tick"])
  })

  it("reads a NACK as an address or byte refused, not the master's last-byte NACK", () => {
    const row = (flags: string[]): Packet => ({ id: 1, start: 0, end: 0, protocol: "i2c", type: "Read", addr: 0x50, data: [1], flags: flags.map((text) => ({ text, tone: text === "NACK last" ? "ok" : "error" })), frames: [] })
    expect(trips(row(["NACK last"]), { kind: "nack", query: "" })).toBe(false)
    expect(trips(row(["NACK addr"]), { kind: "nack", query: "" })).toBe(true)
    expect(trips(row(["NACK addr"]), { kind: "error", query: "" })).toBe(true)
    expect(trips(row(["ACK"]), { kind: "match", query: "0x50 read" })).toBe(true)
    expect(trips(row(["ACK"]), { kind: "match", query: "0x50 write" })).toBe(false)
  })

  it("does not stop on an EEPROM polled while it writes: its device decoder explains the address NACK", () => {
    const row = (flags: string[]): Packet => ({ id: 1, start: 0, end: 0, protocol: "i2c", type: "Write", addr: 0x50, data: [], flags: flags.map((text) => ({ text, tone: "error" as const })), frames: [] })
    const polling = () => ({ device: "24Cxx", text: "busy: write cycle (ACK polling)", tone: "note" as const })
    expect(trips(row(["NACK addr"]), { kind: "nack", query: "" }, polling)).toBe(false)
    expect(trips(row(["NACK addr"]), { kind: "error", query: "" }, polling)).toBe(false)
  })
})
