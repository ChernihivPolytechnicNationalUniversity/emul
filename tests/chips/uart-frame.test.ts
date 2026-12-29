/**
 * The shared UART framing core: frames written by `encodeFrame` read back by the incremental
 * receiver (terminal, bridges) and by the analyser's `decodeUart` alike, for every frame format
 * the terminal offers; parity and framing errors, breaks, inverted lines, MSB-first data.
 */
import { describe, expect, it } from "vitest"
import { encodeBreak, encodeFrame, formatName, frameSeconds, parseFormatName, uartFormat, UartReceiver, type Edge, type UartFormat } from "@/sim/uart-frame"
import { decodeUart, type EdgeSeries } from "@/sim/protocols"

const series = (edges: Edge[], idle: boolean): EdgeSeries => ({
  times: Float64Array.from(edges.map((e) => e.time)),
  levels: Uint8Array.from(edges.map((e) => (e.level ? 1 : 0))),
  count: edges.length,
  last: edges.length ? edges[edges.length - 1].level : idle,
})

/** Back-to-back frames of `values`, then idle. */
function line(values: number[], fmt: UartFormat, gap = 0) {
  const edges: Edge[] = []
  let at = 1e-3
  for (const v of values) {
    edges.push(...encodeFrame(v, at, fmt))
    at += frameSeconds(fmt) + gap
  }
  return { edges, end: at + 2 * frameSeconds(fmt) }
}

function receive(edges: Edge[], fmt: UartFormat, end: number, polls = 7) {
  const rx = new UartReceiver(fmt)
  // Edges arrive in batches, polls fall anywhere: the result must not depend on where.
  let next = 0
  for (let k = 1; k <= polls; k++) {
    const now = (end * k) / polls
    while (next < edges.length && edges[next].time <= now) rx.edge(edges[next++])
    rx.poll(now)
  }
  return rx
}

const FORMATS = ["8N1", "8E1", "8O1", "8N2", "7E1", "7O1", "7N1", "8N1.5", "6N1", "5N1", "9N1", "8M1", "8S1"]

describe("UART framing core", () => {
  it("round-trips every format back to back through the receiver and the analyser", () => {
    for (const name of FORMATS) {
      const fmt = uartFormat(9600, parseFormatName(name)!)
      const mask = (1 << fmt.dataBits) - 1
      const values = [0x00, 0x55, 0xaa, 0xff, 0x41, 0x1ff, 0x80].map((v) => v & mask)
      const { edges, end } = line(values, fmt)
      const rx = receive(edges, fmt, end)
      expect.soft(rx.words.map((w) => w.value), `${name}: receiver`).toEqual(values)
      expect.soft(rx.framingErrors + rx.parityErrors + rx.breaks, `${name}: no errors`).toBe(0)
      const frames = decodeUart(series(edges, true), fmt, 0, end)
      expect.soft(frames.map((f) => f.value), `${name}: analyser`).toEqual(values)
      expect.soft(frames.every((f) => f.kind === "data"), `${name}: analyser, no errors`).toBe(true)
    }
  })

  it("names formats the way terminals do", () => {
    expect(["8N1", "7E1", "8O2", "8N1.5"].map((n) => formatName(uartFormat(1, parseFormatName(n)!)))).toEqual(["8N1", "7E1", "8O2", "8N1.5"])
    expect(parseFormatName("8X1")).toBeNull()
  })

  it("reads an inverted line, idling low", () => {
    const fmt = uartFormat(115200, { invert: true })
    const { edges, end } = line([0x31, 0x32], fmt)
    expect(edges[0].level, "start bit is high").toBe(true)
    expect(receive(edges, fmt, end).words.map((w) => w.value)).toEqual([0x31, 0x32])
    expect(decodeUart(series(edges, false), { baud: 115200, invert: true }, 0, end).map((f) => f.value)).toEqual([0x31, 0x32])
  })

  it("reads MSB-first data", () => {
    const fmt = uartFormat(9600, { msbFirst: true })
    const { edges, end } = line([0x01, 0xc3], fmt)
    expect(receive(edges, fmt, end).words.map((w) => w.value)).toEqual([0x01, 0xc3])
  })

  it("flags a parity mismatch: 8O1 sent, 8E1 expected", () => {
    const sent = uartFormat(9600, parseFormatName("8O1")!)
    const expected = uartFormat(9600, parseFormatName("8E1")!)
    const { edges, end } = line([0x41], sent)
    const rx = receive(edges, expected, end)
    expect.soft(rx.parityErrors).toBe(1)
    const f = decodeUart(series(edges, true), expected, 0, end)
    expect.soft(f[0].kind).toBe("error")
    expect.soft(f[0].text).toContain("PE")
  })

  it("flags a framing error when the stop bit reads low: 7N1 read as 8N1 with a 0 in bit 7's slot", () => {
    // 7 data bits, no parity: an 8N1 receiver reads the 7N1 stop bit as bit 7 and the next
    // frame's start as its stop bit.
    const sent = uartFormat(9600, parseFormatName("7N1")!)
    const { edges, end } = line([0x41, 0x00], sent)
    const rx = receive(edges, uartFormat(9600), end)
    expect(rx.framingErrors).toBeGreaterThan(0)
  })

  it("tells a break from a character and resumes after it", () => {
    const fmt = uartFormat(9600)
    const a = encodeFrame(0x41, 1e-3, fmt)
    const brk = encodeBreak(1e-3 + frameSeconds(fmt), fmt, 20)
    const b = encodeFrame(0x42, 1e-3 + frameSeconds(fmt) + 22 / 9600, fmt)
    const edges = [...a, ...brk, ...b]
    const end = 1e-3 + frameSeconds(fmt) * 6
    const rx = receive(edges, fmt, end)
    expect.soft(rx.breaks, "one break").toBe(1)
    expect.soft(rx.words.filter((w) => !w.break).map((w) => w.value), "characters around it").toEqual([0x41, 0x42])
    expect.soft(rx.framingErrors, "a break is not a framing error").toBe(0)
    expect.soft(decodeUart(series(edges, true), { baud: 9600 }, 0, end).map((f) => f.text), "analyser").toEqual(["0x41 'A'", "BREAK", "0x42 'B'"])
  })

  it("takes a low shorter than half a bit for noise, not a start bit (ATmega328P DS40002061B, 19.8.1)", () => {
    const fmt = uartFormat(9600)
    const { edges, end } = line([0x54, 0x79], fmt)
    const noise = [{ time: 0.9e-3, level: false }, { time: 0.9e-3 + 0.7e-6, level: true }]
    expect(receive([...noise, ...edges], fmt, end)).toEqual(receive(edges, fmt, end))
  })

  it("keeps a frame whose stop bit has not been sampled yet for the next poll", () => {
    const fmt = uartFormat(9600)
    const edges = encodeFrame(0x55, 0, fmt)
    const rx = new UartReceiver(fmt)
    for (const e of edges) rx.edge(e)
    rx.poll(9 / 9600)
    expect.soft(rx.words, "before the stop sample").toHaveLength(0)
    rx.poll(9.5 / 9600)
    expect.soft(rx.words.map((w) => w.value), "at the stop sample").toEqual([0x55])
  })
})
