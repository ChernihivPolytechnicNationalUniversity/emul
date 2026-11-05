import { decodeI2c, decodeSpi, decodeUart, type EdgeSeries, type Frame } from "@/sim/protocols"
import { decodeOneWire } from "@/sim/onewire"
import { parseFormatName } from "@/sim/uart-frame"
import type { DecoderConfig, Protocol } from "./decoder-config"

/** What the log reads the capture from: the analyser's store, or a test's fixture. */
export type EdgeSource = { edges(id: string): EdgeSeries | null; readonly end: number }

/** A decoded frame and the channel (probe id) it is drawn on. */
export type ChannelFrame = { channel: string; frame: Frame }

export type Tone = "ok" | "error" | "note"
export type Flag = { text: string; tone: Tone }

/**
 * One row of the analyser's table: a transaction, as a protocol reads it — an I²C START to its
 * STOP (or repeated START), a run of SPI words, a burst of UART bytes, a 1-Wire RESET to the next.
 * Its frames are the ones the waveform draws, so a row and its bubbles are the same thing.
 */
export type Packet = {
  /** Stable for the row's life: survives later syncs, so a selection does not jump. */
  id: number
  start: number
  end: number
  protocol: Exclude<Protocol, "none">
  type: string
  addr?: number
  /** MOSI, TX or the bus's data bytes; `dataIn` the MISO bytes of an SPI run. */
  data: number[]
  dataIn?: number[]
  flags: Flag[]
  frames: ChannelFrame[]
}

/** Packets kept: the oldest go first. 20 000 rows is minutes of a busy I²C display. */
export const MAX_PACKETS = 20_000

/**
 * How long after the newest sample a frame may still change: until then it is decoded again on
 * every sync (shown, but provisional). A UART frame needs its stop bits; a slow I²C or 1-Wire
 * byte takes a millisecond or so.
 */
function guardOf(cfg: DecoderConfig): number {
  if (cfg.protocol === "uart") return (14 / cfg.baud) * 2
  if (cfg.protocol === "onewire") return 6e-3
  return 2e-3
}

/** Signals a decoder needs present before it can run. */
const REQUIRED: Record<Exclude<Protocol, "none">, string[]> = { uart: ["rx"], spi: ["sck"], i2c: ["sda", "scl"], onewire: ["dq"] }

/** Run the configured decoder over [from, to]; frames carry the channel id they are drawn on. */
export function decodeRange(src: EdgeSource, cfg: DecoderConfig, from: number, to: number): ChannelFrame[] {
  if (cfg.protocol === "none") return []
  const series = (role: string): EdgeSeries | null => {
    const id = cfg.roles[role]
    return id ? src.edges(id) : null
  }
  if (REQUIRED[cfg.protocol].some((r) => !series(r))) return []
  const out: ChannelFrame[] = []
  if (cfg.protocol === "uart") {
    const frame = parseFormatName(cfg.frame ?? "8N1") ?? {}
    for (const f of decodeUart(series("rx")!, { baud: cfg.baud, ...frame, invert: cfg.invert }, from, to)) out.push({ channel: cfg.roles.rx, frame: f })
  } else if (cfg.protocol === "spi") {
    const opts = { cpol: cfg.cpol, cpha: cfg.cpha, bits: cfg.spiBits ?? 8, lsbFirst: cfg.lsbFirst ?? false, csActiveHigh: cfg.csActiveHigh ?? false }
    for (const f of decodeSpi(series("sck")!, series("mosi"), series("miso"), series("cs"), opts, from, to)) out.push({ channel: f.channel === 1 ? cfg.roles.miso : (cfg.roles.mosi ?? cfg.roles.sck), frame: f })
  } else if (cfg.protocol === "i2c") {
    for (const f of decodeI2c(series("sda")!, series("scl")!, from, to)) out.push({ channel: cfg.roles.sda, frame: f })
  } else {
    for (const f of decodeOneWire(series("dq")!, from, to)) out.push({ channel: cfg.roles.dq, frame: f })
  }
  return out
}

/**
 * Where a decode may start again without losing its place: right after the last whole UART frame
 * or SPI word (each stands alone), at the START that opened the last I²C transaction (the framer
 * needs it to tell an address from data), at the last 1-Wire RESET (the ROM phase counts bytes
 * from it). Null: from the beginning.
 */
function resumePoint(cfg: DecoderConfig, finals: readonly ChannelFrame[]): number | null {
  if (!finals.length) return null
  const last = finals[finals.length - 1].frame.end
  // Mid-way through the stop bit, where the line is surely at mark: back-to-back frames put the next
  // start edge exactly at the last frame's end, and a hair of rounding past it would miss that edge.
  if (cfg.protocol === "uart") return last - 0.5 / cfg.baud
  if (cfg.protocol === "spi") return last
  const protocol = cfg.protocol
  const marker = protocol === "i2c" ? "S" : "RESET"
  for (let i = finals.length - 1; i >= 0; i--) if (finals[i].frame.text === marker) return finals[i].frame.start
  return null
}

/**
 * The analyser's decoded history: every frame of the capture, grouped into packets, kept up to
 * date one sync at a time. A sync decodes only from the last safe resume point to the end of the
 * capture, so a long recording costs what is new, not what is held. Frames younger than the guard
 * are provisional: decoded again next sync (a paused bench still shows its last byte).
 */
export class FrameLog {
  private cfgKey = ""
  /** Frames that will not change, oldest first, since the last closed packet. */
  private finals: ChannelFrame[] = []
  private closed: Packet[] = []
  private open: Packet[] = []
  private nextId = 1
  private seenEnd = -1
  /** Bumped whenever the packets change: a cheap key for memos and effects. */
  version = 0

  get packets(): readonly Packet[] {
    return this.open.length ? [...this.closed, ...this.open] : this.closed
  }

  reset() {
    this.finals = []
    this.closed = []
    this.open = []
    this.seenEnd = -1
    this.version++
  }

  /** Bring the log up to the capture's end. Returns whether the packets changed. */
  sync(src: EdgeSource, cfg: DecoderConfig): boolean {
    const key = cfg.protocol === "none" ? "none" : JSON.stringify(cfg)
    // New settings, or a capture that started over: decode afresh.
    if (key !== this.cfgKey || src.end < this.seenEnd) {
      this.cfgKey = key
      this.reset()
    }
    if (cfg.protocol === "none" || src.end === this.seenEnd) return false
    this.seenEnd = src.end
    const lastClosed = this.closed.length ? this.closed[this.closed.length - 1].end : -Infinity
    const resume = resumePoint(cfg, this.finals) ?? (Number.isFinite(lastClosed) ? lastClosed : -Infinity)
    const from = Number.isFinite(resume) ? resume : 0
    const fresh = decodeRange(src, cfg, from, src.end)
    // Frames from the resume point on are decoded again: the kept ones stop just before it.
    const kept = this.finals.filter((f) => f.frame.start < from)
    const horizon = src.end - guardOf(cfg)
    const nowFinal = fresh.filter((f) => f.frame.end <= horizon && f.frame.start >= from)
    const provisional = fresh.filter((f) => f.frame.end > horizon && f.frame.start >= from)
    const finals = [...kept, ...nowFinal]
    const grouped = group(cfg.protocol, [...finals, ...provisional], cfg)
    // Every packet but the last made only of final frames is closed for good; its frames leave the working set.
    const finalCount = finals.length
    let used = 0
    const closing: Omit<Packet, "id">[] = []
    for (let i = 0; i < grouped.length - 1; i++) {
      const n = grouped[i].frames.length
      if (used + n > finalCount) break
      closing.push(grouped[i])
      used += n
    }
    // A row keeps the id it had while open (matched by its start), closed or not: a selection does not jump.
    const before = new Map(this.open.map((p) => [p.start, p.id]))
    const idOf = (p: Omit<Packet, "id">) => before.get(p.start) ?? this.nextId++
    for (const p of closing) this.closed.push({ ...p, id: idOf(p) })
    if (this.closed.length > MAX_PACKETS) this.closed.splice(0, this.closed.length - MAX_PACKETS)
    this.finals = finals.slice(used)
    this.open = grouped.slice(closing.length).map((p) => ({ ...p, id: idOf(p) }))
    this.version++
    return true
  }
}

const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, "0")

/** Group frames, oldest first, into packets as the protocol reads them. */
export function group(protocol: Exclude<Protocol, "none">, frames: readonly ChannelFrame[], cfg: DecoderConfig): Omit<Packet, "id">[] {
  if (protocol === "i2c") return groupI2c(frames)
  if (protocol === "onewire") return groupOneWire(frames)
  if (protocol === "spi") return groupRuns(frames, "spi", "Transfer", cfg)
  return groupRuns(frames, "uart", "Data", cfg)
}

const errorFlags = (frames: readonly ChannelFrame[]): Flag[] => frames.filter((f) => f.frame.kind === "error").map((f) => ({ text: f.frame.text.replace(/^0x[0-9A-F]+\??\s*/, "") || f.frame.text, tone: "error" as const }))

function groupI2c(frames: readonly ChannelFrame[]): Omit<Packet, "id">[] {
  const out: Omit<Packet, "id">[] = []
  let cur: Omit<Packet, "id"> | null = null
  const begin = (f: ChannelFrame, repeated: boolean) => {
    cur = { start: f.frame.start, end: f.frame.end, protocol: "i2c", type: "—", data: [], flags: repeated ? [{ text: "Sr", tone: "note" }] : [], frames: [f] }
    out.push(cur)
  }
  for (const f of frames) {
    const { text, kind } = f.frame
    if (text === "S" || text === "Sr") {
      begin(f, text === "Sr")
      continue
    }
    if (!cur) begin(f, false)
    const p: Omit<Packet, "id"> = cur!
    p.frames.push(f)
    p.end = Math.max(p.end, f.frame.end)
    if (text === "P") {
      cur = null
      continue
    }
    if (p.addr === undefined && f.frame.value !== undefined && / [RW] [AN]$/.test(text)) {
      p.addr = f.frame.value
      p.type = text.includes(" R ") ? "Read" : "Write"
      if (text.endsWith(" N")) p.flags.push({ text: "NACK addr", tone: "error" })
      continue
    }
    if (f.frame.value !== undefined) p.data.push(f.frame.value)
    if (text.endsWith(" N")) p.flags.push(kind === "error" ? { text: "NACK", tone: "error" } : { text: "NACK last", tone: "ok" })
  }
  out.forEach((p, i) => {
    // A START with no address before its STOP: a probe put on a live bus, or a bus-clear sequence.
    if (p.addr === undefined) p.type = "Empty"
    if (p.addr !== undefined && !p.flags.some((fl) => fl.tone === "error" || fl.text === "NACK last")) p.flags.unshift({ text: "ACK", tone: "ok" })
    // A transaction the next START cuts off without a STOP (a repeated START is the protocol's own way to chain them).
    const next = out[i + 1]
    if (next && !p.frames.some((f) => f.frame.text === "P") && !next.flags.some((fl) => fl.text === "Sr")) p.flags.push({ text: "no STOP", tone: "error" })
  })
  return out
}

function groupOneWire(frames: readonly ChannelFrame[]): Omit<Packet, "id">[] {
  const out: Omit<Packet, "id">[] = []
  let cur: Omit<Packet, "id"> | null = null
  for (const f of frames) {
    if (f.frame.text === "RESET" || !cur) {
      cur = { start: f.frame.start, end: f.frame.end, protocol: "onewire", type: "Reset", data: [], flags: [], frames: [] }
      out.push(cur)
    }
    const p: Omit<Packet, "id"> = cur
    p.frames.push(f)
    p.end = Math.max(p.end, f.frame.end)
    const { text, kind, value } = f.frame
    if (text === "PRESENCE") p.flags.push({ text: "presence", tone: "ok" })
    else if (kind === "control" && value !== undefined && p.type === "Reset") p.type = text.replace(/^0x[0-9A-F]+\s*/, "")
    else if (value !== undefined) p.data.push(value)
    else if (text.startsWith("ROM ")) p.flags.push({ text: text.endsWith("BAD") ? "CRC bad" : "CRC ok", tone: text.endsWith("BAD") ? "error" : "ok" })
  }
  for (const p of out) {
    p.flags.push(...errorFlags(p.frames).filter((fl) => fl.text !== "CRC BAD"))
    if (p.frames[0]?.frame.text === "RESET" && !p.frames.some((f) => f.frame.text === "PRESENCE")) p.flags.push({ text: "no presence", tone: "error" })
  }
  return out
}

/**
 * UART bytes and SPI words come one after another with nothing to say where a message ends: a
 * pause longer than two words ends a run, and so does a run of 16 (a row stays one line).
 */
function groupRuns(frames: readonly ChannelFrame[], protocol: "uart" | "spi", type: string, cfg: DecoderConfig): Omit<Packet, "id">[] {
  const out: Omit<Packet, "id">[] = []
  let cur: Omit<Packet, "id"> | null = null
  const misoId = protocol === "spi" ? cfg.roles.miso : undefined
  // SPI puts the MOSI and MISO words of one transfer at the same time: they are one word of the run.
  for (const f of frames) {
    const width = f.frame.end - f.frame.start
    const isMiso = misoId !== undefined && f.channel === misoId && cfg.roles.mosi !== undefined
    const sameWord = cur !== null && isMiso && cur.frames.length > 0 && cur.frames[cur.frames.length - 1].frame.start === f.frame.start
    const gap = cur ? f.frame.start - cur.end : Infinity
    if (!sameWord && (!cur || gap > 2 * width || cur.data.length >= 16)) {
      cur = { start: f.frame.start, end: f.frame.end, protocol, type, data: [], ...(misoId ? { dataIn: [] } : {}), flags: [], frames: [] }
      out.push(cur)
    }
    const p: Omit<Packet, "id"> = cur!
    p.frames.push(f)
    p.end = Math.max(p.end, f.frame.end)
    if (f.frame.value === undefined) continue
    if (isMiso || (misoId !== undefined && cfg.roles.mosi === undefined)) p.dataIn!.push(f.frame.value)
    else p.data.push(f.frame.value)
  }
  for (const p of out) p.flags.push(...errorFlags(p.frames))
  return out
}

/** The bytes as a table cell shows them: "00 AE", in hex or as text. */
export function dataText(bytes: readonly number[], radix: "hex" | "ascii"): string {
  if (radix === "hex") return bytes.map(hex2).join(" ")
  return bytes.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : `\\x${hex2(b)}`)).join("")
}

export const addrText = (p: Packet) => (p.addr === undefined ? "" : `0x${hex2(p.addr)}`)

/**
 * Rows a search finds: "0x81" or "81" (a hex byte) matches the address or any data byte; anything
 * else matches the row's words (type, flags) case-insensitively. Empty: nothing.
 */
export function searchPackets(packets: readonly Packet[], query: string): number[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hex = /^(?:0x)?([0-9a-f]{1,2})$/.exec(q)
  const byte = hex ? parseInt(hex[1], 16) : null
  const out: number[] = []
  packets.forEach((p, i) => {
    if (byte !== null && (p.addr === byte || p.data.includes(byte) || p.dataIn?.includes(byte))) out.push(i)
    else if (byte === null && [p.type, ...p.flags.map((f) => f.text), dataText(p.data, "ascii")].some((s) => s.toLowerCase().includes(q))) out.push(i)
  })
  return out
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** The table as CSV: times in seconds, bytes in hex, as Saleae's export has them. */
export function packetsCsv(packets: readonly Packet[]): string {
  const rows = [["start_s", "end_s", "decoder", "type", "address", "data", "data_in", "flags"]]
  for (const p of packets)
    rows.push([p.start.toFixed(9), p.end.toFixed(9), p.protocol, p.type, addrText(p), dataText(p.data, "hex"), p.dataIn ? dataText(p.dataIn, "hex") : "", p.flags.map((f) => f.text).join(" ")])
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n"
}
