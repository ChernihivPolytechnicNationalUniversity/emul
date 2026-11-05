/**
 * The analyser's frame table model (src/components/logic/frame-log.ts): the capture decoded one
 * sync at a time from the last safe resume point gives exactly the packets a decode of the whole
 * recording gives; the newest frames are there while still provisional (a paused bench shows its
 * last byte); rows keep their ids as the capture grows; I²C transactions read as Write/Read with
 * address, data and ACK/NACK flags; a search finds bytes and words; the CSV holds every row.
 */
import { describe, expect, it } from "vitest"
import { DEFAULT_DECODER, type DecoderConfig } from "@/components/logic/decoder-config"
import { FrameLog, packetsCsv, searchPackets, type EdgeSource, type Packet } from "@/components/logic/frame-log"
import { encodeFrame, uartFormat, type Edge } from "@/sim/uart-frame"
import type { EdgeSeries } from "@/sim/protocols"

/** A capture of fixed edges, revealed up to `end` as a running analyser would have them. */
class Capture implements EdgeSource {
  end = 0
  constructor(private readonly lines: Record<string, Edge[]>) {}
  edges(id: string): EdgeSeries | null {
    const all = this.lines[id]
    if (!all) return null
    const seen = all.filter((e) => e.time <= this.end)
    return { times: Float64Array.from(seen.map((e) => e.time)), levels: Uint8Array.from(seen.map((e) => (e.level ? 1 : 0))), count: seen.length, last: seen.length ? seen[seen.length - 1].level : true }
  }
}

/** Sync in steps of `step` seconds to `until`, as the analyser's chunks arrive. */
function stream(cap: Capture, cfg: DecoderConfig, until: number, step: number): FrameLog {
  const log = new FrameLog()
  for (let t = step; t < until + step; t += step) {
    cap.end = Math.min(t, until)
    log.sync(cap, cfg)
  }
  return log
}

function oneShot(cap: Capture, cfg: DecoderConfig, until: number): FrameLog {
  const log = new FrameLog()
  cap.end = until
  log.sync(cap, cfg)
  return log
}

const shape = (ps: readonly Packet[]) => ps.map((p) => ({ type: p.type, addr: p.addr, data: p.data, flags: p.flags.map((f) => f.text), start: +p.start.toFixed(9) }))

const BAUD = 115200
const uartCfg: DecoderConfig = { ...DEFAULT_DECODER, protocol: "uart", baud: BAUD, roles: { rx: "rx" } }

function uartLine(bursts: [number, string][]): Edge[] {
  const fmt = uartFormat(BAUD)
  const edges: Edge[] = []
  for (const [at, text] of bursts) [...text].forEach((ch, i) => edges.push(...encodeFrame(ch.charCodeAt(0), at + (i * 10) / BAUD, fmt)))
  return edges
}

describe("UART", () => {
  const cap = new Capture({ rx: uartLine([[1e-3, "Hello"], [3e-3, "World!"]]) })
  const END = 5e-3

  it("reads two bursts as two rows, streamed or at once alike", () => {
    const streamed = stream(cap, uartCfg, END, 37e-6)
    const whole = oneShot(cap, uartCfg, END)
    expect(shape(streamed.packets)).toEqual(shape(whole.packets))
    expect(streamed.packets.map((p) => String.fromCharCode(...p.data))).toEqual(["Hello", "World!"])
  })

  it("shows the newest byte before it is final, with the bench paused right after it", () => {
    const lastStop = 3e-3 + (6 * 10) / BAUD
    const log = oneShot(cap, uartCfg, lastStop + 1e-6)
    expect(String.fromCharCode(...log.packets[log.packets.length - 1].data)).toBe("World!")
  })

  it("keeps a row's id while the capture grows", () => {
    const log = new FrameLog()
    cap.end = 2e-3
    log.sync(cap, uartCfg)
    const id = log.packets[0].id
    cap.end = 4e-3
    log.sync(cap, uartCfg)
    cap.end = END
    log.sync(cap, uartCfg)
    expect(log.packets[0].id).toBe(id)
  })

  it("decodes afresh with new settings", () => {
    const log = oneShot(cap, uartCfg, END)
    log.sync(cap, { ...uartCfg, baud: 9600 })
    expect(log.packets.map((p) => String.fromCharCode(...p.data)).join("")).not.toContain("Hello")
  })
})

/** An I²C master at 100 kHz: START, bytes with the acknowledge the slave (or the master) gives, STOP. */
function i2cBus(transactions: { at: number; bytes: [number, boolean][]; stop?: boolean }[]) {
  const sda: Edge[] = []
  const scl: Edge[] = []
  const T = 10e-6
  let s = true
  let c = true
  const setSda = (t: number, v: boolean) => {
    if (v !== s) sda.push({ time: t, level: (s = v) })
  }
  const setScl = (t: number, v: boolean) => {
    if (v !== c) scl.push({ time: t, level: (c = v) })
  }
  for (const tr of transactions) {
    let t = tr.at
    // (Repeated) START: SDA high with SCL high, then SDA falls, then SCL.
    setSda(t, true)
    setScl((t += T / 4), true)
    setSda((t += T / 4), false)
    setScl((t += T / 4), false)
    for (const [byte, ack] of tr.bytes) {
      for (let b = 7; b >= -1; b--) {
        const bit = b >= 0 ? ((byte >> b) & 1) === 1 : !ack
        setSda((t += T / 4), bit)
        setScl((t += T / 4), true)
        setScl((t += T / 2), false)
      }
    }
    if (tr.stop !== false) {
      setSda((t += T / 4), false)
      setScl((t += T / 4), true)
      setSda((t += T / 4), true)
    }
  }
  return { sda, scl }
}

describe("I²C", () => {
  const bus = i2cBus([
    // SSD1306 commands: write 0x3C, control 0x00, DISPLAY OFF.
    { at: 0.1e-3, bytes: [[0x3c << 1, true], [0x00, true], [0xae, true]] },
    // Nobody at 0x3D.
    { at: 0.6e-3, bytes: [[(0x3d << 1) | 0, false]] },
    // Read one byte: the master NACKs its last byte, as it should.
    { at: 1.0e-3, bytes: [[(0x3c << 1) | 1, true], [0x43, false]] },
  ])
  const cap = new Capture({ sda: bus.sda, scl: bus.scl })
  const cfg: DecoderConfig = { ...DEFAULT_DECODER, protocol: "i2c", roles: { sda: "sda", scl: "scl" } }
  const END = 2e-3

  it("reads each transaction as a row: Write/Read, address, data, flags", () => {
    expect(shape(oneShot(cap, cfg, END).packets).map(({ start: _, ...p }) => p)).toEqual([
      { type: "Write", addr: 0x3c, data: [0x00, 0xae], flags: ["ACK"] },
      { type: "Write", addr: 0x3d, data: [], flags: ["NACK addr"] },
      { type: "Read", addr: 0x3c, data: [0x43], flags: ["NACK last"] },
    ])
  })

  it("streamed in odd steps, gives what the whole capture gives", () => {
    expect(shape(stream(cap, cfg, END, 23e-6).packets)).toEqual(shape(oneShot(cap, cfg, END).packets))
  })

  it("finds rows by byte and by word, and exports them all", () => {
    const ps = oneShot(cap, cfg, END).packets
    expect(searchPackets(ps, "0xAE")).toEqual([0])
    expect(searchPackets(ps, "3c")).toEqual([0, 2])
    expect(searchPackets(ps, "nack addr")).toEqual([1])
    expect(searchPackets(ps, "")).toEqual([])
    const csv = packetsCsv(ps).trim().split("\n")
    expect(csv[0]).toBe("start_s,end_s,decoder,type,address,data,data_in,flags")
    expect(csv).toHaveLength(4)
    expect(csv[1]).toMatch(/,i2c,Write,0x3C,00 AE,,ACK$/)
  })
})

/** SPI mode 0 at 1 MHz, MSB first: MOSI and MISO change on the falling edge, sampled on the rising. */
function spiBus(bursts: { at: number; mosi: number[]; miso: number[] }[]) {
  const sck: Edge[] = []
  const mosi: Edge[] = []
  const miso: Edge[] = []
  const T = 1e-6
  let m = false
  let s = false
  for (const b of bursts) {
    let t = b.at
    b.mosi.forEach((byte, k) => {
      for (let i = 7; i >= 0; i--) {
        const mv = ((byte >> i) & 1) === 1
        const sv = ((b.miso[k] >> i) & 1) === 1
        if (mv !== m) mosi.push({ time: t, level: (m = mv) })
        if (sv !== s) miso.push({ time: t, level: (s = sv) })
        sck.push({ time: t + T / 2, level: true }, { time: t + T, level: false })
        t += T
      }
    })
  }
  return { sck, mosi, miso }
}

describe("SPI", () => {
  const bus = spiBus([
    { at: 50e-6, mosi: [0x9f, 0x00, 0x00], miso: [0xff, 0xef, 0x40] },
    { at: 400e-6, mosi: [0x03, 0x12], miso: [0x00, 0x34] },
  ])
  const cap = new Capture(bus)
  const cfg: DecoderConfig = { ...DEFAULT_DECODER, protocol: "spi", roles: { sck: "sck", mosi: "mosi", miso: "miso" } }
  const END = 1e-3

  it("reads each burst as a row, MOSI and MISO side by side, streamed or at once alike", () => {
    const whole = oneShot(cap, cfg, END).packets
    expect(whole.map((p) => [p.data, p.dataIn])).toEqual([
      [[0x9f, 0x00, 0x00], [0xff, 0xef, 0x40]],
      [[0x03, 0x12], [0x00, 0x34]],
    ])
    expect(shape(stream(cap, cfg, END, 3.3e-6).packets)).toEqual(shape(whole))
  })
})

describe("decoder roles", () => {
  it("go to the channels named for them, then to the rest in probe order", async () => {
    const { assignRoles } = await import("@/components/logic/decoder-config")
    const ch = (id: string, label: string) => ({ id, label })
    expect(assignRoles(["sda", "scl"], [ch("a", "U2.SCL → ground"), ch("b", "U2.SDA → ground")])).toEqual({ sda: "b", scl: "a" })
    expect(assignRoles(["sck", "mosi", "miso", "cs"], [ch("1", "PA5 SCK"), ch("2", "U3.DIN"), ch("3", "PB4")])).toEqual({ sck: "1", mosi: "2", miso: "3" })
    expect(assignRoles(["rx"], [ch("x", "probe 1")])).toEqual({ rx: "x" })
  })
})
