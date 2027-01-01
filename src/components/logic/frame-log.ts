import { decodeI2c, decodeSpi, decodeUart, type EdgeSeries, type Frame } from "@/sim/protocols"
import { decodeOneWire } from "@/sim/onewire"
import { parseFormatName } from "@/sim/uart-frame"
import type { DecoderConfig, Protocol } from "./decoder-config"
import type { BusEventOn } from "./logic-store"

/** What the log reads the capture from: the analyser's store, or a test's fixture. */
export type EdgeSource = {
  edges(id: string): EdgeSeries | null
  readonly end: number
  /** The model's bus events on a channel over [from, to] (clock stretching), where the source has them. */
  eventsOn?(channel: string, from: number, to: number): readonly BusEventOn[]
  /** Counts the bus events taken in, and the earliest start among those since `since` of that count: late ones (a core in a worker) reach rows already logged. */
  readonly eventsTaken?: number
  eventsFromSince?(since: number): number
}

/**
 * A decoded frame and the channel (probe id) it is drawn on. `select`: for SPI with a chip select,
 * when the select went active before this word — the words of one transaction share it.
 */
export type ChannelFrame = { channel: string; frame: Frame; select?: number }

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
  /** The UART line the bytes came on. */
  line?: (typeof UART_LINES)[number]
  /** SPI with a chip select: when it went active for this transaction. */
  select?: number
  addr?: number
  /** MOSI, TX or the bus's data bytes; `dataIn` the MISO bytes of an SPI run. */
  data: number[]
  dataIn?: number[]
  flags: Flag[]
  frames: ChannelFrame[]
  /**
   * I²C: the transaction's address cycles, one per START or repeated START (a register read is
   * `W 00 │ R 56 34 12`). `addr`, `data` and `type` sum them up: the first address, every byte,
   * "Write", "Read" or "W→R".
   */
  segments?: I2cSegment[]
}

/** One address cycle of an I²C transaction: from its START (or repeated START) to the next one or the STOP. */
export type I2cSegment = {
  start: number
  end: number
  /** Opened by a repeated START. */
  repeated: boolean
  /** Missing when the STOP or the next START came before an address. */
  addr?: number
  rw?: "R" | "W"
  data: number[]
  /** The byte the receiver NACKed, as an index into `data`; -1 the address; null none. */
  nack: number | null
}

/**
 * Address cycles one row holds before it is closed as "no STOP": a master that never sends a STOP
 * makes every START after the first a repeated one, and its row would grow for ever.
 */
export const MAX_I2C_SEGMENTS = 16

/** Packets kept: the oldest go first. 20 000 rows is minutes of a busy I²C display. */
export const MAX_PACKETS = 20_000
/** Words of one SPI transaction kept in one row: a chip select tied low would otherwise make a row without end. */
export const MAX_SELECT_WORDS = 256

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

/** Whether the signals a decoder needs are there: UART reads either line (or both), the rest need theirs. */
function ready(cfg: DecoderConfig, has: (role: string) => boolean): boolean {
  if (cfg.protocol === "uart") return has("rx") || has("tx")
  if (cfg.protocol === "spi") return has("sck")
  if (cfg.protocol === "i2c") return has("sda") && has("scl")
  return has("dq")
}

/** The UART lines a decoder reads, in the order a tie goes: RX before TX. */
export const UART_LINES = ["rx", "tx"] as const

/** Where each channel's decode starts: one time for every channel, or one per channel. */
export type From = number | ((channel: string) => number)

/**
 * Run the configured decoder over [from, to]; frames carry the channel id they are drawn on. A
 * UART decodes each of its lines on its own (two wires that never wait for each other), so each
 * may start where it left off.
 */
export function decodeRange(src: EdgeSource, cfg: DecoderConfig, from: From, to: number): ChannelFrame[] {
  if (cfg.protocol === "none") return []
  const series = (role: string): EdgeSeries | null => {
    const id = cfg.roles[role]
    return id ? src.edges(id) : null
  }
  if (!ready(cfg, (r) => series(r) !== null)) return []
  const at = (channel: string) => (typeof from === "number" ? from : from(channel))
  const out: ChannelFrame[] = []
  if (cfg.protocol === "uart") {
    const frame = parseFormatName(cfg.frame ?? "8N1") ?? {}
    for (const role of UART_LINES) {
      const s = series(role)
      if (!s) continue
      const channel = cfg.roles[role]
      // A frame whose stop bit has not been sampled yet is not there: its last bits would be read
      // from beyond the capture's end (as idle), a byte the wire never carried.
      const half = 0.5 / cfg.baud
      for (const f of decodeUart(s, { baud: cfg.baud, ...frame, invert: cfg.invert }, at(channel), to)) if (f.end - half <= to) out.push({ channel, frame: f })
    }
    // Both lines in time order; a tie keeps RX first (the sort is stable).
    out.sort((a, b) => a.frame.start - b.frame.start)
    return out
  }
  const t = at("")
  if (cfg.protocol === "spi") {
    const opts = {
      cpol: cfg.cpol,
      cpha: cfg.cpha,
      bits: cfg.spiBits ?? 8,
      lsbFirst: cfg.lsbFirst ?? false,
      csActiveHigh: cfg.csActiveHigh ?? false,
    }
    const cs = series("cs")
    for (const f of decodeSpi(series("sck")!, series("mosi"), series("miso"), cs, opts, t, to)) {
      const channel = f.channel === 1 ? cfg.roles.miso : (cfg.roles.mosi ?? cfg.roles.sck)
      out.push(cs ? { channel, frame: f, select: selectedAt(cs, f.start, opts.csActiveHigh) } : { channel, frame: f })
    }
  } else if (cfg.protocol === "i2c") {
    for (const f of decodeI2c(series("sda")!, series("scl")!, t, to)) out.push({ channel: cfg.roles.sda, frame: f })
  } else {
    for (const f of decodeOneWire(series("dq")!, t, to)) out.push({ channel: cfg.roles.dq, frame: f })
  }
  return out
}

/** When chip select last went active at or before `t` (0: active since the capture began). */
function selectedAt(cs: EdgeSeries, t: number, activeHigh: boolean): number {
  // The last edge at or before t, by binary search; walk back to the one into the active level.
  let lo = 0
  let hi = cs.count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cs.times[mid] <= t) lo = mid + 1
    else hi = mid
  }
  for (let i = lo - 1; i >= 0; i--) if ((cs.levels[i] === 1) === activeHigh) return cs.times[i]
  return 0
}

/**
 * Where a decode may start again without losing its place: on each UART line mid-way through the
 * stop bit of its last final frame, right after the last whole SPI word (each stands alone), at the
 * START that opened the last I²C transaction (the framer needs it to tell an address from data), at
 * the last 1-Wire RESET (the ROM phase counts bytes from it).
 */
function resumePoint(cfg: DecoderConfig, finals: readonly ChannelFrame[], lastEnd: ReadonlyMap<string, number>, floor: number): From {
  if (cfg.protocol === "uart") {
    // Mid-way through the stop bit the line is surely at mark: back-to-back frames put the next start
    // edge exactly at the last frame's end, and a hair of rounding past it would miss that edge. A line
    // with no final frame yet is read from the start (a silent line has no edges to walk).
    const half = 0.5 / cfg.baud
    return (channel) => {
      const end = lastEnd.get(channel)
      return end === undefined ? 0 : end - half
    }
  }
  if (cfg.protocol === "spi") return lastEnd.size ? Math.max(...lastEnd.values()) : floor
  const marker = cfg.protocol === "i2c" ? "S" : "RESET"
  for (let i = finals.length - 1; i >= 0; i--) if (finals[i].frame.text === marker) return finals[i].frame.start
  // 1-Wire slots with no reset among them have no ROM phase to keep: each stands alone, as SPI's
  // words do. Read on after the last one, or a line that never resets is read again in full each sync.
  if (cfg.protocol === "onewire" && lastEnd.size) return Math.max(floor, ...lastEnd.values())
  return floor
}

/**
 * The analyser's decoded history: every frame of the capture, grouped into packets, kept up to
 * date one sync at a time. A sync decodes only from the last safe resume point to the end of the
 * capture, so a long recording costs what is new, not what is held. Frames younger than the guard
 * are provisional: decoded again next sync (a paused bench still shows its last byte).
 */
export class FrameLog {
  private cfgKey = ""
  /** Frames that will not change, oldest first, not yet in a closed packet. */
  private finals: ChannelFrame[] = []
  /** Per channel, the end of its newest final frame: where a UART line picks up again. */
  private lastFinalEnd = new Map<string, number>()
  private closed: Packet[] = []
  private open: Packet[] = []
  private nextId = 1
  private seenEnd = -1
  /** Bumped whenever the packets change: a cheap key for memos and effects. */
  version = 0
  /** Bumped when the log starts over: whatever was built from its packets is void. */
  generation = 0
  /** Packets ever closed, the ones dropped off the front included: a view built from the closed rows reads on from here. */
  closedTotal = 0

  get packets(): readonly Packet[] {
    return this.open.length ? [...this.closed, ...this.open] : this.closed
  }

  /** Rows that will not change again, oldest first (the oldest may have been dropped). */
  get closedPackets(): readonly Packet[] {
    return this.closed
  }

  /** Rows still growing or still provisional, after the closed ones. */
  get openPackets(): readonly Packet[] {
    return this.open
  }

  reset() {
    this.generation++
    this.closedTotal = 0
    this.finals = []
    this.lastFinalEnd.clear()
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
    const floor = this.closed.length ? this.closed[this.closed.length - 1].end : 0
    const from = resumePoint(cfg, this.finals, this.lastFinalEnd, floor)
    const fromOf = typeof from === "number" ? () => from : from
    const fresh = decodeRange(src, cfg, from, src.end).filter((f) => f.frame.start >= fromOf(f.channel))
    // Frames from the resume point on are decoded again: the kept ones stop just before it.
    const kept = this.finals.filter((f) => f.frame.start < fromOf(f.channel))
    const horizon = src.end - guardOf(cfg)
    const nowFinal = fresh.filter((f) => f.frame.end <= horizon)
    const provisional = fresh.filter((f) => f.frame.end > horizon)
    for (const f of nowFinal) this.lastFinalEnd.set(f.channel, Math.max(this.lastFinalEnd.get(f.channel) ?? -Infinity, f.frame.end))
    const finals = [...kept, ...nowFinal]
    const isFinal = new Set(finals)
    // Two UART lines interleave: the packets read their frames in time order (a stable sort keeps
    // ties). The other decoders give one stream already in its own order, which a sort would break:
    // an I²C address byte is dated from its first clock, a hair before the START that opened it.
    const frames = [...finals, ...provisional]
    if (cfg.protocol === "uart") frames.sort((a, b) => a.frame.start - b.frame.start)
    const grouped = group(cfg.protocol, frames, cfg)
    // Every packet but the last made only of final frames is closed for good; its frames leave the working set.
    const closing: Omit<Packet, "id">[] = []
    for (let i = 0; i < grouped.length - 1; i++) {
      if (!grouped[i].frames.every((f) => isFinal.has(f))) break
      closing.push(grouped[i])
    }
    const gone = new Set(closing.flatMap((p) => p.frames))
    // A row keeps the id it had while open (matched by its start), closed or not: a selection does not jump.
    const before = new Map(this.open.map((p) => [p.start, p.id]))
    const idOf = (p: Omit<Packet, "id">) => before.get(p.start) ?? this.nextId++
    for (const p of closing) this.closed.push({ ...p, id: idOf(p) })
    this.closedTotal += closing.length
    if (this.closed.length > MAX_PACKETS) this.closed.splice(0, this.closed.length - MAX_PACKETS)
    this.finals = finals.filter((f) => !gone.has(f))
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
  return groupRuns(frames, "uart", "", cfg)
}

const errorFlags = (frames: readonly ChannelFrame[]): Flag[] =>
  frames
    .filter((f) => f.frame.kind === "error")
    .map((f) => ({
      text: f.frame.text.replace(/^0x[0-9A-F]+\??\s*/, "") || f.frame.text,
      tone: "error" as const,
    }))

const RW_SHORT = { W: "W", R: "R" } as const

/**
 * I²C rows: a START opens one, a repeated START adds an address cycle to it (a register read, a
 * write then a read, is one transaction), the STOP closes it. A START with no STOP before it, or a
 * row past MAX_I2C_SEGMENTS cycles or MAX_SELECT_WORDS bytes, is a transaction cut off: "no STOP".
 */
function groupI2c(frames: readonly ChannelFrame[]): Omit<Packet, "id">[] {
  const out: Omit<Packet, "id">[] = []
  let cur: (Omit<Packet, "id"> & { segments: I2cSegment[] }) | null = null
  let seg: I2cSegment | null = null
  /** Rows closed by the cap: no STOP, said once. */
  const capped = new Set<Omit<Packet, "id">>()
  const begin = (f: ChannelFrame, repeated: boolean) => {
    cur = { start: f.frame.start, end: f.frame.end, protocol: "i2c", type: "—", data: [], flags: [], frames: [f], segments: [] }
    out.push(cur)
    segment(f, repeated)
  }
  const segment = (f: ChannelFrame, repeated: boolean) => {
    seg = { start: f.frame.start, end: f.frame.end, repeated, data: [], nack: null }
    cur!.segments.push(seg)
  }
  for (const f of frames) {
    const { text, kind } = f.frame
    if (text === "S" || (text === "Sr" && !cur)) {
      begin(f, text === "Sr")
      continue
    }
    if (text === "Sr") {
      const p = cur!
      if (p.segments.length >= MAX_I2C_SEGMENTS || p.data.length >= MAX_SELECT_WORDS) {
        capped.add(p)
        begin(f, true)
      } else {
        p.frames.push(f)
        p.end = Math.max(p.end, f.frame.end)
        segment(f, true)
      }
      continue
    }
    if (!cur) begin(f, false)
    const p = cur!
    const s = seg!
    p.frames.push(f)
    p.end = Math.max(p.end, f.frame.end)
    s.end = Math.max(s.end, f.frame.end)
    if (text === "P") {
      cur = null
      seg = null
      continue
    }
    if (s.addr === undefined && f.frame.value !== undefined && / [RW] [AN]$/.test(text)) {
      s.addr = f.frame.value
      s.rw = text.includes(" R ") ? "R" : "W"
      if (text.endsWith(" N")) s.nack = -1
      continue
    }
    if (f.frame.value !== undefined) s.data.push(f.frame.value)
    if (text.endsWith(" N")) {
      if (s.nack === null) s.nack = s.data.length - 1
      // A NACK on a byte the master sends is the slave's refusal; on the last byte it reads, the normal end.
      p.flags.push(kind === "error" ? { text: "NACK", tone: "error" } : { text: "NACK last", tone: "ok" })
    }
  }
  out.forEach((p, i) => {
    const segs = p.segments!
    const first = segs.find((s) => s.addr !== undefined)
    p.addr = first?.addr
    p.data = segs.flatMap((s) => s.data)
    const cycles = segs.filter((s) => s.rw)
    // A START with no address before its STOP: a probe put on a live bus, or a bus-clear sequence.
    p.type = !cycles.length ? "Empty" : cycles.length === 1 ? (cycles[0].rw === "R" ? "Read" : "Write") : cycles.map((s) => RW_SHORT[s.rw!]).join("→")
    // Not "ok": nothing was addressed (legal as a bus clear, and what SDA and SCL swapped look like).
    // Only once it ended (a STOP, or the next START): a transaction still open may yet get its address.
    if (!cycles.length && (out[i + 1] || p.frames.some((f) => f.frame.text === "P"))) p.flags.push({ text: "no address", tone: "note" })
    const refused = segs.findIndex((s) => s.nack === -1)
    if (refused >= 0) p.flags.unshift({ text: refused === 0 ? "NACK addr" : `NACK addr (Sr ${refused + 1})`, tone: "error" })
    // A repeated START to another slave: legal (the combined format), and the first thing to look at.
    for (const s of segs) if (first && s.addr !== undefined && s.addr !== first.addr && !p.flags.some((fl) => fl.text === `Sr → 0x${hex2(s.addr!)}`)) p.flags.push({ text: `Sr → 0x${hex2(s.addr)}`, tone: "note" })
    if (p.addr !== undefined && !p.flags.some((fl) => fl.tone === "error" || fl.text === "NACK last")) p.flags.unshift({ text: "ACK", tone: "ok" })
    // A transaction the next START cuts off without a STOP, or one the cap closed.
    const next = out[i + 1]
    if (capped.has(p) || (next && !p.frames.some((f) => f.frame.text === "P"))) p.flags.push({ text: "no STOP", tone: "error" })
  })
  return out
}

function groupOneWire(frames: readonly ChannelFrame[]): Omit<Packet, "id">[] {
  const out: Omit<Packet, "id">[] = []
  let cur: Omit<Packet, "id"> | null = null
  for (const f of frames) {
    // A reset opens a row; so does the cap, which bounds a line that never resets (another
    // protocol's clock read as slots): one row of it grew without end and blew the stack.
    if (f.frame.text === "RESET" || !cur || cur.data.length >= MAX_SELECT_WORDS) {
      cur = {
        start: f.frame.start,
        end: f.frame.end,
        protocol: "onewire",
        type: "Reset",
        data: [],
        flags: [],
        frames: [],
      }
      out.push(cur)
    }
    const p: Omit<Packet, "id"> = cur
    p.frames.push(f)
    p.end = Math.max(p.end, f.frame.end)
    const { text, kind, value } = f.frame
    if (text === "PRESENCE") p.flags.push({ text: "presence", tone: "ok" })
    else if (kind === "control" && value !== undefined && p.type === "Reset") p.type = text.replace(/^0x[0-9A-F]+\s*/, "")
    else if (value !== undefined) p.data.push(value)
    else if (text.startsWith("ROM "))
      p.flags.push({
        text: text.endsWith("BAD") ? "CRC bad" : "CRC ok",
        tone: text.endsWith("BAD") ? "error" : "ok",
      })
  }
  for (const p of out) {
    // Each fault once: a row of noise has a slot error per bit.
    const said = new Set(p.flags.map((fl) => fl.text))
    for (const fl of errorFlags(p.frames)) {
      if (fl.text === "CRC BAD" || said.has(fl.text)) continue
      said.add(fl.text)
      p.flags.push(fl)
    }
    if (p.frames[0]?.frame.text !== "RESET") p.flags.push({ text: "no reset", tone: "error" })
    else if (!p.frames.some((f) => f.frame.text === "PRESENCE")) p.flags.push({ text: "no presence", tone: "error" })
  }
  return out
}

/**
 * UART bytes and SPI words come one after another with nothing to say where a message ends: a
 * pause longer than two words ends a run, and so does a run of 16 (a row stays one line). Each UART
 * line runs on its own (full duplex: an echo comes back while the host is still typing, and the
 * two must not chop each other into single bytes); its rows are named for it (RX, TX), and an LF
 * ends one, so a line of text is a row. SPI with a chip select is framed by it instead: a row is
 * one transaction, select to deselect, as the device reads it (up to MAX_SELECT_WORDS, which
 * bounds a select tied low for good).
 */
function groupRuns(frames: readonly ChannelFrame[], protocol: "uart" | "spi", type: string, cfg: DecoderConfig): Omit<Packet, "id">[] {
  const out: Omit<Packet, "id">[] = []
  /** The run each line is in; SPI has one (key undefined). */
  const runs = new Map<Packet["line"], Omit<Packet, "id">>()
  const misoId = protocol === "spi" ? cfg.roles.miso : undefined
  const lineOf = (channel: string) => (protocol === "uart" ? UART_LINES.find((l) => cfg.roles[l] === channel) : undefined)
  // SPI puts the MOSI and MISO words of one transfer at the same time: they are one word of the run.
  for (const f of frames) {
    const line = lineOf(f.channel)
    const cur = runs.get(line)
    const width = f.frame.end - f.frame.start
    const isMiso = misoId !== undefined && f.channel === misoId && cfg.roles.mosi !== undefined
    const sameWord = cur !== undefined && isMiso && cur.frames.length > 0 && cur.frames[cur.frames.length - 1].frame.start === f.frame.start
    const gap = cur ? f.frame.start - cur.end : Infinity
    const lineEnded = protocol === "uart" && cur !== undefined && cur.data[cur.data.length - 1] === 0x0a
    const framed = f.select !== undefined
    const words = cur ? Math.max(cur.data.length, cur.dataIn?.length ?? 0) : 0
    const split = framed ? !cur || cur.select !== f.select || words >= MAX_SELECT_WORDS : !cur || gap > 2 * width || words >= 16 || lineEnded
    let p = cur
    if (!sameWord && split) {
      p = {
        start: f.frame.start,
        end: f.frame.end,
        protocol,
        type: line ? line.toUpperCase() : type,
        ...(line ? { line } : {}),
        ...(framed ? { select: f.select } : {}),
        data: [],
        ...(misoId ? { dataIn: [] } : {}),
        flags: [],
        frames: [],
      }
      runs.set(line, p)
      out.push(p)
    }
    p!.frames.push(f)
    p!.end = Math.max(p!.end, f.frame.end)
    if (f.frame.value === undefined) continue
    if (isMiso || (misoId !== undefined && cfg.roles.mosi === undefined)) p!.dataIn!.push(f.frame.value)
    else p!.data.push(f.frame.value)
  }
  for (const p of out) p.flags.push(...errorFlags(p.frames))
  return out
}

/**
 * A row's flags as the tables show them: the bus's, except that an address nobody acknowledged is
 * no fault when the device decoder explains it (an EEPROM busy with its write cycle, polled until
 * it answers: Microchip AN1028), only a note.
 */
export function vouchedFlags(flags: readonly Flag[], meaning: { tone?: string } | null | undefined): Flag[] {
  const vouched = !!meaning && meaning.tone !== "error"
  return flags.map((f) => (vouched && f.text.startsWith("NACK addr") ? { text: "busy", tone: "note" as const } : f))
}

/** The bytes as a table cell shows them: "00 AE", in hex or as text. */
export function dataText(bytes: readonly number[], radix: "hex" | "ascii"): string {
  if (radix === "hex") return bytes.map(hex2).join(" ")
  return bytes.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : `\\x${hex2(b)}`)).join("")
}

/** A transaction's clock: the median rate over its bytes, the slowest byte's, how many were timed. */
export type Clock = { khz: number; min: number; bytes: number }

/**
 * The clock a transaction ran at, from its byte frames: an I²C byte spans nine SCL periods (the
 * framer dates it half a period before the first rise and half after the ninth), an SPI word its
 * bits. The median over the bytes, not the mean over the row (Corelis's): a slave's stretch or the
 * master's pause between bytes would pull a mean down, and the student checking Wire.setClock
 * wants the rate that was set. Two bytes at least; UART and 1-Wire have no clock to time.
 */
export function clockOf(p: Packet, spiBits = 8): Clock | null {
  const bits = p.protocol === "i2c" ? 9 : p.protocol === "spi" ? spiBits : 0
  if (!bits) return null
  const periods: number[] = []
  const seen = new Set<number>()
  for (const f of p.frames) {
    if (f.frame.value === undefined || f.frame.kind === "error") continue
    // SPI's MOSI and MISO frames of one word share its times: timed once.
    if (seen.has(f.frame.start)) continue
    seen.add(f.frame.start)
    const d = f.frame.end - f.frame.start
    if (d > 0) periods.push(d / bits)
  }
  if (periods.length < 2) return null
  periods.sort((x, y) => x - y)
  const mid = periods.length >> 1
  const median = periods.length % 2 ? periods[mid] : (periods[mid - 1] + periods[mid]) / 2
  return { khz: 1 / median / 1e3, min: 1 / periods[periods.length - 1] / 1e3, bytes: periods.length }
}

/** The I²C rates of UM10204: Standard, Fast, Fast-mode Plus. */
export const I2C_RATES_KHZ = [100, 400, 1000] as const

/**
 * How a measured I²C rate reads against the standard ones: "ok" within 10 % of one, "slow" below
 * Standard mode (legal: UM10204 sets no lower limit), "odd" anywhere else (Fm+ exceeded, or a rate
 * between modes: the clock is not what was meant).
 */
export function rateTone(khz: number): "ok" | "slow" | "odd" {
  if (I2C_RATES_KHZ.some((r) => Math.abs(khz - r) / r <= 0.1)) return "ok"
  return khz < I2C_RATES_KHZ[0] ? "slow" : "odd"
}

/** A rate as the table prints it: three figures, "99.8", "400", "1.00k". */
export const khzText = (khz: number) => (khz >= 999.5 ? `${(khz / 1000).toPrecision(3)}k` : khz.toPrecision(3).replace(/\.0+$/, ""))

/**
 * An I²C row's bytes with its address cycles marked: "00 │ 56 34 12*" (a "│" at each repeated
 * START, the NACKed byte starred). Any other row: its bytes as `dataText` gives them.
 */
export function cyclesText(p: Packet, radix: "hex" | "ascii"): string {
  const segs = p.segments
  if (!segs || (segs.length < 2 && !segs.some((s) => s.nack !== null && s.nack >= 0))) return dataText(p.data, radix)
  const sep = radix === "hex" ? " " : ""
  return segs
    .map((s) => s.data.map((b, i) => dataText([b], radix) + (s.nack === i ? "*" : "")).join(sep))
    .filter((t, i) => t || i > 0)
    .join(" │ ")
}

export const addrText = (p: Packet) => (p.addr === undefined ? "" : `0x${hex2(p.addr)}`)

/** A search's terms: words, or "a phrase" in quotes; every term must match (lower case). */
export function searchTerms(query: string): string[] {
  const out: string[] = []
  for (const m of query.matchAll(/"([^"]*)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).trim().toLowerCase()
    if (t) out.push(t)
  }
  return out
}

/**
 * Whether a row has a term: "0x81" or "81" (a hex byte) is its address or any data byte; anything
 * else is in the row's words (type, flags, data as text, its meaning), case-insensitively.
 */
export function packetHas(p: Packet, term: string, meaning?: (p: Packet) => { text: string } | null): boolean {
  const hex = /^(?:0x)?([0-9a-f]{1,2})$/.exec(term)
  if (hex) {
    const byte = parseInt(hex[1], 16)
    return p.addr === byte || p.data.includes(byte) || (p.dataIn?.includes(byte) ?? false)
  }
  return [p.type, ...p.flags.map((f) => f.text), dataText(p.data, "ascii"), meaning?.(p)?.text ?? ""].some((s) => s.toLowerCase().includes(term))
}

/** Rows a search finds: every term of it in the row ("0x3C nack": that address, NACKed). Empty: nothing. */
export function searchPackets(packets: readonly Packet[], query: string, meaning?: (p: Packet) => { text: string } | null): number[] {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const out: number[] = []
  packets.forEach((p, i) => {
    if (terms.every((t) => packetHas(p, t, meaning))) out.push(i)
  })
  return out
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** The table as CSV: times in seconds, bytes in hex, as Saleae's export has them. */
export function packetsCsv(packets: readonly Packet[], meaning?: (p: Packet) => { text: string } | null): string {
  const rows = [["start_s", "end_s", "decoder", "type", "address", "data", "data_in", "flags", ...(meaning ? ["meaning"] : [])]]
  for (const p of packets)
    rows.push([p.start.toFixed(9), p.end.toFixed(9), p.protocol, p.type, addrText(p), dataText(p.data, "hex"), p.dataIn ? dataText(p.dataIn, "hex") : "", p.flags.map((f) => f.text).join(" "), ...(meaning ? [meaning(p)?.text ?? ""] : [])])
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n"
}
