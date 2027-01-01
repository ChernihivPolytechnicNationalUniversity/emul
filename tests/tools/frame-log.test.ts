/**
 * The analyser's frame table model (src/components/logic/frame-log.ts): the capture decoded one
 * sync at a time from the last safe resume point gives exactly the packets a decode of the whole
 * recording gives; the newest frames are there while still provisional (a paused bench shows its
 * last byte); rows keep their ids as the capture grows; I²C transactions read as Write/Read with
 * address, data and ACK/NACK flags; a search finds bytes and words; the CSV holds every row.
 */
import { describe, expect, it } from "vitest"
import { DEFAULT_DECODER, type DecoderConfig } from "@/components/logic/decoder-config"
import { FrameLog, MAX_I2C_SEGMENTS, clockOf, cyclesText, khzText, rateTone, packetsCsv, searchPackets, type EdgeSource, type Packet } from "@/components/logic/frame-log"
import { describeAll } from "@/components/logic/meaning"
import { encodeFrame, uartFormat, type Edge } from "@/sim/uart-frame"
import type { EdgeSeries } from "@/sim/protocols"

/** A capture of fixed edges, revealed up to `end` as a running analyser would have them. */
class Capture implements EdgeSource {
  end = 0
  private readonly lines: Record<string, Edge[]>
  constructor(lines: Record<string, Edge[]>) {
    this.lines = lines
  }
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

  it("decoded at once, then streamed on over idle gaps, logs no transaction twice", () => {
    // A quiet bus between transactions: the address byte was dated from the middle of the gap (the
    // clock measured from the last STOP's rise), before its own START, and a resume from that START
    // read it a second time. Found by the Bus tab, whose log re-decodes on a setting change.
    const slow = new Capture(i2cBus([
      { at: 0.1e-3, bytes: [[0x3c << 1, true], [0x00, true]] },
      { at: 3e-3, bytes: [[0x3d << 1, false]] },
      { at: 9e-3, bytes: [[0x50 << 1, true], [0x00, true]] },
    ]))
    const log = new FrameLog()
    for (const t of [6.5e-3, 7e-3, 9.5e-3, 12e-3]) {
      slow.end = t
      log.sync(slow, cfg)
    }
    expect(log.packets.map((p) => p.addr)).toEqual([0x3c, 0x3d, 0x50])
    for (const p of log.packets) expect(p.frames[1].frame.start, `${p.id}`).toBeGreaterThanOrEqual(p.start)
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

describe("I²C: a repeated START is one transaction", () => {
  const cfg: DecoderConfig = { ...DEFAULT_DECODER, protocol: "i2c", roles: { sda: "sda", scl: "scl" } }
  const ADDR_W = (a: number) => [a << 1, true] as [number, boolean]
  const ADDR_R = (a: number) => [(a << 1) | 1, true] as [number, boolean]
  const capOf = (transactions: Parameters<typeof i2cBus>[0]) => {
    const b = i2cBus(transactions)
    return new Capture({ sda: b.sda, scl: b.scl })
  }

  it("a register read, the pointer written then read back, is one row: W→R, a segment each", () => {
    // DS3231's time: S 68 W [00] Sr 68 R [56 34 12] P, the master NACKing its last byte.
    const cap = capOf([
      { at: 0.1e-3, bytes: [ADDR_W(0x68), [0x00, true]], stop: false },
      { at: 0.4e-3, bytes: [ADDR_R(0x68), [0x56, true], [0x34, true], [0x12, false]] },
    ])
    const [p, ...rest] = oneShot(cap, cfg, 2e-3).packets
    expect(rest).toEqual([])
    expect({ type: p.type, addr: p.addr, data: p.data, flags: p.flags.map((f) => f.text) }).toEqual({ type: "W→R", addr: 0x68, data: [0x00, 0x56, 0x34, 0x12], flags: ["NACK last"] })
    expect(p.segments!.map((s) => [s.repeated, s.rw, s.addr, s.data, s.nack])).toEqual([
      [false, "W", 0x68, [0x00], null],
      [true, "R", 0x68, [0x56, 0x34, 0x12], 2],
    ])
    expect(p.segments![1].start).toBeGreaterThan(p.segments![0].end - 1e-9)
    expect(cyclesText(p, "hex")).toBe("00 │ 56 34 12*")
    // The search still finds a byte of either cycle; the CSV still has one line for it.
    expect(searchPackets([p], "0x56")).toEqual([0])
    expect(packetsCsv([p]).trim().split("\n")).toHaveLength(2)
  })

  it("a repeated START to another slave is noted; its address NACKed says which cycle", () => {
    const cap = capOf([
      { at: 0.1e-3, bytes: [ADDR_W(0x50), [0x00, true]], stop: false },
      { at: 0.4e-3, bytes: [[(0x3c << 1) | 1, false]] },
    ])
    const [p] = oneShot(cap, cfg, 2e-3).packets
    expect(p.flags.map((f) => [f.text, f.tone])).toEqual([
      ["NACK addr (Sr 2)", "error"],
      ["Sr → 0x3C", "note"],
    ])
    expect(p.segments![1].nack).toBe(-1)
  })

  it(`a master that never sends a STOP: the row closes as "no STOP" after ${MAX_I2C_SEGMENTS} cycles`, () => {
    const cap = capOf(Array.from({ length: MAX_I2C_SEGMENTS + 2 }, (_, i) => ({ at: 0.1e-3 + i * 0.3e-3, bytes: [ADDR_W(0x50), [i, true]], stop: false })))
    const ps = oneShot(cap, cfg, 8e-3).packets
    expect(ps.map((p) => p.segments!.length)).toEqual([MAX_I2C_SEGMENTS, 2])
    expect(ps[0].flags.map((f) => f.text)).toEqual(["ACK", "no STOP"])
    expect(ps[1].segments![0].repeated).toBe(true)
  })

  it("the device decoder reads each cycle in turn: the EEPROM's pointer, then the read from it", () => {
    const cap = capOf([
      { at: 0.1e-3, bytes: [ADDR_W(0x50), [0x10, true]], stop: false },
      { at: 0.4e-3, bytes: [ADDR_R(0x50), [0xaa, true], [0xbb, false]] },
    ])
    const [m] = describeAll("i2c", "auto", oneShot(cap, cfg, 2e-3).packets)
    expect(m?.text).toBe("read 2 B @ 0x0010: AA BB")
  })
})

describe("the bus clock of a transaction", () => {
  const cfg: DecoderConfig = { ...DEFAULT_DECODER, protocol: "i2c", roles: { sda: "sda", scl: "scl" } }
  /** A row whose byte frames last the given numbers of SCL periods of `T`. */
  const row = (protocol: "i2c" | "spi", T: number, periods: number[]): Packet => {
    let t = 0
    const frames = periods.map((n, i) => {
      const f = { channel: "sda", frame: { start: t, end: t + n * T, channel: 0, text: "0x00 A", kind: "data" as const, value: i } }
      t += n * T + 3 * T
      return f
    })
    return { id: 1, start: 0, end: t, protocol, type: "Write", data: [], flags: [], frames }
  }

  it("an I²C master at 100 kHz, as the framer dates its bytes", () => {
    const b = i2cBus([{ at: 0.1e-3, bytes: [[0x50 << 1, true], [0x00, true], [0x41, true]] }])
    const [p] = oneShot(new Capture({ sda: b.sda, scl: b.scl }), cfg, 2e-3).packets
    const c = clockOf(p)!
    expect(c.khz).toBeCloseTo(100, 0)
    expect(c.bytes).toBe(3)
  })

  it("is the median over the bytes: a byte the slave stretched leaves it where the master set it", () => {
    const c = clockOf(row("i2c", 2.5e-6, [9, 9, 9 + 20, 9]))!
    expect(c.khz).toBeCloseTo(400, 6)
    // The stretched byte is the slowest: the tooltip's figure.
    expect(c.min).toBeCloseTo(400 * (9 / 29), 6)
  })

  it("times an SPI word over its bits; one byte, or a protocol with no clock, says nothing", () => {
    expect(clockOf(row("spi", 1e-6, [16, 16]), 16)!.khz).toBeCloseTo(1000, 6)
    expect(clockOf(row("i2c", 10e-6, [9]))).toBeNull()
    expect(clockOf({ ...row("i2c", 10e-6, [9, 9]), protocol: "uart" })).toBeNull()
  })

  it("reads a rate against the standard ones and prints three figures", () => {
    expect([99.8, 400, 1000, 250, 1200, 71].map(rateTone)).toEqual(["ok", "ok", "ok", "odd", "odd", "slow"])
    expect([99.83, 400, 999.9, 1000, 12.345].map(khzText)).toEqual(["99.8", "400", "1.00k", "1.00k", "12.3"])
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

describe("UART, both lines", () => {
  // A shell: the host types "ls\r", the board echoes it and answers.
  const cap = new Capture({
    rx: uartLine([[1e-3, "ls\r"]]),
    tx: uartLine([
      [1.1e-3, "ls\r\n"],
      [2e-3, "a.txt\r\n"],
    ]),
  })
  const cfg: DecoderConfig = { ...uartCfg, roles: { rx: "rx", tx: "tx" } }
  const END = 4e-3
  const text = (ps: readonly Packet[]) => ps.map((p) => `${p.type}:${String.fromCharCode(...p.data)}`)

  it("reads each line on its own and puts them in time order, a row per line's run", () => {
    // The echo starts while the host is still typing: the rows interleave by time.
    const whole = oneShot(cap, cfg, END).packets
    expect(whole.map((p) => p.line)).toEqual(whole.map((p) => p.type.toLowerCase()))
    expect(
      whole
        .filter((p) => p.line === "rx")
        .map((p) => String.fromCharCode(...p.data))
        .join(""),
    ).toBe("ls\r")
    expect(
      whole
        .filter((p) => p.line === "tx")
        .map((p) => String.fromCharCode(...p.data))
        .join(""),
    ).toBe("ls\r\na.txt\r\n")
    for (let i = 1; i < whole.length; i++) expect(whole[i].start, `${i}`).toBeGreaterThanOrEqual(whole[i - 1].start)
  })

  it("streams to the same rows as one decode of the whole capture", () => {
    for (const step of [13e-6, 37e-6, 0.4e-3]) expect(text(stream(cap, cfg, END, step).packets), `${step}`).toEqual(text(oneShot(cap, cfg, END).packets))
  })

  it("reads a TX line alone", () => {
    const log = oneShot(cap, { ...uartCfg, roles: { tx: "tx" } }, END)
    expect(log.packets.every((p) => p.type === "TX")).toBe(true)
    expect(log.packets.map((p) => String.fromCharCode(...p.data)).join("")).toBe("ls\r\na.txt\r\n")
  })

  it("names a probe on a TX pin for the TX line", async () => {
    const { assignRoles } = await import("@/components/logic/decoder-config")
    expect(assignRoles(["rx", "tx"], [{ id: "a", label: "U1.PA9 TX" }])).toEqual({ tx: "a" })
    expect(
      assignRoles(
        ["rx", "tx"],
        [
          { id: "a", label: "U1.PA9 TX" },
          { id: "b", label: "PA10 RX" },
        ],
      ),
    ).toEqual({ tx: "a", rx: "b" })
  })
})

describe("terminal view", () => {
  const cap = new Capture({
    rx: uartLine([[1e-3, "ls\r"]]),
    tx: uartLine([
      [1.5e-3, "ls\r\n"],
      [2e-3, "a.txt\r\n\x1b[0m"],
    ]),
  })
  const cfg: DecoderConfig = { ...uartCfg, roles: { rx: "rx", tx: "tx" } }
  const END = 4e-3
  const lines = (v: import("@/components/logic/terminal-log").TermView) =>
    Array.from({ length: v.length }, (_, i) => v.at(i)).map((l) => `${l.segments[0]?.line ?? "-"}:${l.segments.map((s) => s.text).join("")}`)

  it("reads the conversation a line of text at a time, each side's on its own lines", async () => {
    const { TerminalLog } = await import("@/components/logic/terminal-log")
    const v = new TerminalLog().view(oneShot(cap, cfg, END), "ascii")
    expect(lines(v)).toEqual(["rx:ls", "tx:ls", "tx:a.txt", "tx:⟨1B⟩[0m"])
  })

  it("builds the same lines streamed as at once, and in hex sixteen bytes or an LF to a line", async () => {
    const { TerminalLog } = await import("@/components/logic/terminal-log")
    const term = new TerminalLog()
    const log = new FrameLog()
    let v = term.view(log, "ascii")
    for (let t = 17e-6; t < END + 17e-6; t += 17e-6) {
      cap.end = Math.min(t, END)
      log.sync(cap, cfg)
      v = term.view(log, "ascii")
    }
    expect(lines(v)).toEqual(lines(new TerminalLog().view(oneShot(cap, cfg, END), "ascii")))
    // The host's "ls" CR has no LF: in hex its line stays open, with the other unfinished one, at the bottom.
    expect(lines(term.view(log, "hex"))).toEqual(["tx:6C 73 0D 0A", "tx:61 2E 74 78 74 0D 0A", "rx:6C 73 0D", "tx:1B 5B 30 6D"])
  })

  it("keeps each side's text whole while both talk at once (an echo over the typing)", async () => {
    const { TerminalLog } = await import("@/components/logic/terminal-log")
    const enc = (t: string) => String.fromCharCode(...new TextEncoder().encode(t))
    // The board echoes upper-cased, a byte behind the host: the two lines' bytes alternate on the wire.
    const c = new Capture({ tx: uartLine([[1e-3, enc("привет emul\r\n")]]), rx: uartLine([[1e-3 + 10 / BAUD / 2, enc("ПРИВЕТ EMUL\r\n")]]) })
    const log = oneShot(c, { ...uartCfg, roles: { rx: "rx", tx: "tx" } }, 6e-3)
    const v = new TerminalLog().view(log, "ascii")
    expect(lines(v)).toEqual(["tx:привет emul", "rx:ПРИВЕТ EMUL"])
    // A row is a run of one line's bytes, not a byte at a time.
    expect(log.packets.length).toBeLessThanOrEqual(4)
  })

  it("reads UTF-8 as text, and a sequence broken off as its bytes", async () => {
    const { TerminalLog } = await import("@/components/logic/terminal-log")
    const bytes = (b: number[]) => String.fromCharCode(...b)
    // "тік" in UTF-8, then a lead byte the line cuts off with a plain "x".
    const c = new Capture({ rx: uartLine([[1e-3, bytes([0xd1, 0x82, 0xd1, 0x96, 0xd0, 0xba, 0x0a, 0xd1, 0x78, 0x0a])]]) })
    const v = new TerminalLog().view(oneShot(c, uartCfg, 4e-3), "ascii")
    expect(lines(v)).toEqual(["rx:тік", "rx:⟨D1⟩x"])
  })

  it("finds the line of a row, for the waveform's hover", async () => {
    const { TerminalLog } = await import("@/components/logic/terminal-log")
    const log = oneShot(cap, cfg, END)
    const v = new TerminalLog().view(log, "ascii")
    const second = log.packets[1]
    expect(v.at(v.lineOf(second.id)).segments.some((s) => s.packet === second.id)).toBe(true)
    expect(v.lineOf(-5)).toBe(-1)
  })
})
