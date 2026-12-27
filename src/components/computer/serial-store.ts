import type { SerialChunk, SerialDelta, SerialKind } from "@/sim/serial-log"
import { runLabel } from "@/lib/runs"
import { isContinuation, seqLen } from "./hex-cells"

/**
 * The page's side of the serial streams: every chunk each terminal and port has seen this run,
 * turned as it arrives into the rows the Computer tab draws, so a redraw never re-reads history.
 *
 * Text rows are lines: received text split at line feeds, what the PC sent on lines of its own,
 * line events (breaks, framing and parity errors) on theirs, a run of the same event folded into
 * one row with a count. Hex rows are the line's own (variant B of emul-kb protocols/research/
 * hex-both-view.md, as serial terminals break them, not as a file dump): a row ends after a line
 * feed, after the line went idle, when the direction turns, or at 16 bytes — never inside a
 * character, so the text beside the bytes reads whole; a row cut by width is a continuation.
 */

/** A line event, or "run": the bench restarted here (its time starts over), a separator. */
export type TextRow = { t: number; kind: "rx" | "tx" | "event"; text: string; event?: Exclude<SerialKind, "rx" | "tx"> | "run" | "garbled"; count?: number; garbled?: Garbled }
/** What came in while the sender was at another rate: one row, whatever the receiver made of it. */
export type Garbled = { baud: number; bytes: number; errors: number; sample: string }
/**
 * "run": a restart's separator; "mark": a note (the PC opened the port, the board reset), so the
 * bytes either side are read apart. `t` is the row's first byte; `wrap` a row that goes on from the
 * one before it (cut at 16 bytes), stamped "↳"; `faults` the framing and parity errors that came in it.
 */
export type HexRow = { t: number; kind: "rx" | "tx" | "run" | "mark"; bytes: number[]; label?: string; wrap?: boolean; faults?: number }

/** Rows kept per source: the oldest go first. A terminal app keeps about this much (Arduino's monitor: ~1 M characters). */
export const MAX_ROWS = 20_000
const HEX_WIDTH = 16
const SAMPLE = 16
/**
 * A pause that ends a hex row: 3.5 character times (Modbus RTU's inter-frame gap, the shortest any
 * protocol calls a break), never under the 1 ms the loop folds a burst's bytes into one chunk by.
 */
const IDLE_CHARS = 3.5
const IDLE_MIN_S = 1e-3

/** Seconds a character takes on the line: start bit, data, parity, stop bits ("8N1" at 9600: 1.04 ms). */
export function charSeconds(baud: number, frame: string): number {
  const m = /^([5-9])([NEOMS])(1|1\.5|2)$/i.exec(frame.trim())
  const bits = m ? 1 + Number(m[1]) + (m[2].toUpperCase() === "N" ? 0 : 1) + Number(m[3]) : 10
  return bits / (baud > 0 ? baud : 115200)
}

export class SourceLog {
  readonly text: TextRow[] = []
  readonly hex: HexRow[] = []
  rxBytes = 0
  txBytes = 0
  framing = 0
  parity = 0
  breaks = 0
  /** When the last byte came in (simulated seconds): how long a port has been silent. */
  lastRx: number | null = null
  /** Rows of received text and events ever added (not trimmed): what "unread" counts against. */
  rxRows = 0
  /** Line events ever added that are faults (framing, parity). */
  faults = 0
  version = 0
  /** Whether the last text row is a received line still open (no line feed yet). */
  private open = false
  private garbled: TextRow | null = null
  private rate = 115200
  /** Line faults explained by the sender's other rate: not counted with the line's own. */
  unreadable = 0
  private line: string | undefined
  private decoder: TextDecoder
  private charset: string
  /** A character time on this line, for the pauses that end hex rows. */
  private charS = charSeconds(115200, "8N1")
  /** UTF-8 continuation bytes the open hex row still waits for: it is not cut before they come. */
  private hexNeed = 0
  /** When the last byte in hex ended (estimated: a chunk's bytes back to back from its stamp). */
  private hexEnd = -Infinity
  /** Something (a fault) closed the hex row: the next byte starts a new one. */
  private hexBreak = false

  constructor(charset = "utf-8") {
    this.charset = charset
    this.decoder = decoderFor(charset)
  }

  /** The line's format: how long a character takes, so a pause is told from a burst. */
  setFormat(baud: number, frame: string) {
    const line = `${baud} ${frame}`
    if (this.line !== undefined && line !== this.line) {
      this.framing = 0
      this.parity = 0
      this.breaks = 0
      this.version++
    }
    this.line = line
    this.charS = charSeconds(baud, frame)
    this.rate = baud
  }

  setCharset(charset: string) {
    if (charset === this.charset) return
    this.charset = charset
    this.decoder = decoderFor(charset)
  }

  push(chunk: SerialChunk) {
    this.version++
    if (chunk.note !== undefined && (chunk.kind === "rx" || chunk.kind === "framing" || chunk.kind === "parity")) return this.pushGarbled(chunk)
    this.garbled = null
    switch (chunk.kind) {
      case "rx":
        this.rxBytes += chunk.bytes.length
        this.lastRx = chunk.t
        this.addText(chunk.t, this.decoder.decode(new Uint8Array(chunk.bytes), { stream: true }))
        this.addHex(chunk.t, "rx", chunk.bytes)
        break
      case "tx":
        this.txBytes += chunk.bytes.length
        this.open = false
        this.text.push({ t: chunk.t, kind: "tx", text: decodeOnce(chunk.bytes, this.charset) })
        this.addHex(chunk.t, "tx", chunk.bytes)
        break
      default:
        if (chunk.kind === "framing") this.framing++
        if (chunk.kind === "parity") this.parity++
        if (chunk.kind === "break") this.breaks++
        if (chunk.kind === "framing" || chunk.kind === "parity") {
          this.faults++
          // The bytes with it are suspect: their row says so, and what comes after starts its own.
          const last = this.hex.at(-1)
          if (last && last.kind === "rx") {
            last.faults = (last.faults ?? 0) + 1
            this.hexBreak = true
          }
        }
        if (chunk.kind === "break") this.hexBreak = true
        this.addEvent(chunk.t, chunk.kind, chunk.note)
    }
    trim(this.text)
    trim(this.hex)
  }

  private pushGarbled(chunk: SerialChunk) {
    const baud = Number(chunk.note)
    let row = this.garbled
    if (!row || row.garbled!.baud !== baud) {
      row = { t: chunk.t, kind: "event", event: "garbled", text: "", garbled: { baud, bytes: 0, errors: 0, sample: "" } }
      this.garbled = row
      this.open = false
      this.text.push(row)
      this.rxRows++
      trim(this.text)
    }
    const g = row.garbled!
    if (chunk.kind === "rx") {
      this.rxBytes += chunk.bytes.length
      this.lastRx = chunk.t
      g.bytes += chunk.bytes.length
      if (g.sample.length < SAMPLE) g.sample = (g.sample + decodeOnce(chunk.bytes, this.charset).replace(/[^\x20-\x7e]/g, "·")).slice(0, SAMPLE)
      this.addHex(chunk.t, "rx", chunk.bytes)
      trim(this.hex)
    } else {
      g.errors++
      this.unreadable++
    }
    row.text = `sent at ${baud} baud, read at ${this.rate}: ${g.bytes} ${g.bytes === 1 ? "byte" : "bytes"} unreadable${g.sample ? ` (${g.sample}${g.bytes > SAMPLE ? "…" : ""})` : ""}`
  }

  private addText(t: number, s: string) {
    if (!s) return
    const parts = s.split("\n")
    parts.forEach((part, i) => {
      // A carriage return before the line feed (or a stray one) is not drawn.
      const piece = part.replace(/\r/g, "")
      if (i === 0 && this.open) {
        const last = this.text.at(-1)!
        last.text += piece
      } else {
        this.text.push({ t, kind: "rx", text: piece })
        this.rxRows++
      }
      this.open = true
      // Every part but the last ended at a line feed.
      if (i < parts.length - 1) this.open = false
    })
    // A line feed at the very end leaves an empty row open; drop it until text arrives.
    const last = this.text.at(-1)
    if (last && last.kind === "rx" && last.text === "" && parts.length > 1) {
      this.text.pop()
      this.rxRows--
      this.open = false
    }
  }

  private addEvent(t: number, event: Exclude<SerialKind, "rx" | "tx">, note?: string) {
    this.open = false
    const last = this.text.at(-1)
    // What the PC did (opened the port, DTR on) is its own row every time, and never unread.
    if (event === "note") {
      this.text.push({ t, kind: "event", event, text: note ?? "" })
      // In hex too: the next bytes start a row of their own, after what happened.
      this.hex.push({ t, kind: "mark", bytes: [], label: note ?? "" })
      return
    }
    if (last?.kind === "event" && last.event === event) {
      last.count = (last.count ?? 1) + 1
      return
    }
    this.text.push({ t, kind: "event", event, text: EVENT_TEXT[event], count: 1 })
    if (event !== "txbreak") this.rxRows++
  }

  /**
   * The bench started over (B4: logs keep their runs, captures start afresh): what came before
   * stays, under a separator; what the next run is read against starts clean (a line left open,
   * a decoder mid-character, the fault counts the status shows). What is unread is not touched.
   */
  restart(label: string) {
    this.version++
    this.open = false
    this.decoder = decoderFor(this.charset)
    this.framing = 0
    this.parity = 0
    this.breaks = 0
    this.lastRx = null
    this.unreadable = 0
    this.garbled = null
    this.hexNeed = 0
    this.hexEnd = -Infinity
    this.hexBreak = false
    this.text.push({ t: 0, kind: "event", event: "run", text: label })
    this.hex.push({ t: 0, kind: "run", bytes: [], label })
    trim(this.text)
    trim(this.hex)
  }

  /**
   * Bytes onto hex rows, one at a time: each byte is stamped as the chunk's bytes come back to back
   * from its start. A row goes on with the next byte unless the direction turned, a fault or a note
   * closed it, its last byte was a line feed, the line was idle in between, or the byte's character
   * would not fit — a character's bytes always share a row (a lead byte that does not fit with its
   * sequence opens the next one, which is a continuation), and while one is incomplete nothing cuts it.
   */
  private addHex(t: number, kind: "rx" | "tx", bytes: readonly number[]) {
    const utf8 = /^utf-?8$/i.test(this.charset)
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      const at = t + i * this.charS
      let last = this.hex.at(-1)
      const same = !!last && last.kind === kind && !this.hexBreak
      const inSeq = same && this.hexNeed > 0 && utf8 && isContinuation(b)
      let wrap = false
      let fresh = !same
      if (same && !inSeq) {
        const width = utf8 ? seqLen(b) : 1
        if (last!.bytes.at(-1) === 0x0a || at - this.hexEnd > Math.max(IDLE_CHARS * this.charS, IDLE_MIN_S)) fresh = true
        else if (last!.bytes.length + width > HEX_WIDTH) fresh = wrap = true
      }
      // A sequence longer than a row (broken bytes that never end): the row's width still holds.
      if (!fresh && last!.bytes.length >= HEX_WIDTH) fresh = wrap = true
      if (fresh) {
        last = wrap ? { t: at, kind, bytes: [], wrap: true } : { t: at, kind, bytes: [] }
        this.hex.push(last)
        this.hexBreak = false
      }
      last!.bytes.push(b)
      if (utf8) this.hexNeed = inSeq ? this.hexNeed - 1 : seqLen(b) - 1
      this.hexEnd = at + this.charS
    }
  }
}

export const EVENT_TEXT: Record<Exclude<SerialKind, "rx" | "tx">, string> = {
  note: "",
  break: "break received",
  txbreak: "break sent",
  framing: "framing error",
  parity: "parity error",
}

/** Every source's log, filled from the snapshots' serial deltas; what is unread per source. */
export class SerialStore {
  private logs = new Map<string, SourceLog>()
  /** Per source, the received rows and faults counted when the user last looked at it. */
  private seen = new Map<string, { rows: number; faults: number }>()
  version = 0
  /** Ports the user closed this run: the Computer tab does not open them again by itself. */
  readonly closedByUser = new Set<string>()

  push(delta: SerialDelta) {
    for (const [id, chunks] of Object.entries(delta)) {
      const log = this.log(id)
      for (const c of chunks) log.push(c)
    }
    this.version++
  }

  log(id: string): SourceLog {
    let log = this.logs.get(id)
    if (!log) {
      log = new SourceLog()
      this.logs.set(id, log)
    }
    return log
  }

  peek(id: string): SourceLog | undefined {
    return this.logs.get(id)
  }

  setCharset(id: string, charset: string) {
    this.log(id).setCharset(charset)
  }

  /** A source's line format, for the pauses that end its hex rows. */
  setFormat(id: string, baud: number, frame: string) {
    this.log(id).setFormat(baud, frame)
  }

  /**
   * A new run of the same bench: every log keeps what it has under a separator ("Run 2 ·
   * restarted 14:07:31"), and the ports are the bench's own again (the Computer tab may open them).
   */
  restart(run: number, at = new Date()) {
    const label = runLabel(run, at)
    for (const log of this.logs.values()) log.restart(label)
    this.closedByUser.clear()
    this.version++
  }

  /** Empty one source's log (the Clear button), or all of them (another bench). */
  clear(id?: string) {
    if (id === undefined) {
      this.logs.clear()
      this.seen.clear()
      this.closedByUser.clear()
    } else {
      this.logs.delete(id)
      this.seen.delete(id)
    }
    this.version++
  }

  /** The user is looking at this source: nothing in it is unread any more. */
  markSeen(id: string) {
    const log = this.logs.get(id)
    const now = { rows: log?.rxRows ?? 0, faults: log?.faults ?? 0 }
    const was = this.seen.get(id)
    if (was && was.rows === now.rows && was.faults === now.faults) return
    this.seen.set(id, now)
  }

  /** Received rows and faults since the user last looked, for one source or all. */
  unread(id?: string): { rows: number; faults: number } {
    const ids = id === undefined ? [...this.logs.keys()] : [id]
    let rows = 0
    let faults = 0
    for (const k of ids) {
      const log = this.logs.get(k)
      if (!log) continue
      const s = this.seen.get(k) ?? { rows: 0, faults: 0 }
      rows += Math.max(0, log.rxRows - s.rows)
      faults += Math.max(0, log.faults - s.faults)
    }
    return { rows, faults }
  }
}

function trim<T>(rows: T[]) {
  if (rows.length > MAX_ROWS) rows.splice(0, rows.length - MAX_ROWS)
}

function decoderFor(charset: string): TextDecoder {
  try {
    return new TextDecoder(charset)
  } catch {
    return new TextDecoder("utf-8")
  }
}

function decodeOnce(bytes: readonly number[], charset: string): string {
  return decoderFor(charset).decode(new Uint8Array(bytes))
}
