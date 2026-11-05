import type { FrameLog, Packet } from "./frame-log"

/** A run of bytes on one line of the terminal from one packet, as one span of text. */
export type TermSegment = {
  text: string
  /** The UART line it came on (RX, TX): its colour. */
  line: Packet["line"]
  packet: number
  /** A byte the decoder flagged (framing, parity, break): drawn as an error. */
  error: boolean
}

export type TermLine = { start: number; segments: TermSegment[] }

export type TermRadix = "ascii" | "hex"

/** Lines kept: the oldest go first. */
export const MAX_LINES = 50_000
/** A line longer than this wraps onto the next one: a run of binary with no line end stays readable. */
export const LINE_CHARS = 160
const HEX_PER_LINE = 16

const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, "0")

/** How a byte reads in a text terminal: printable ASCII as itself, the rest as ⟨1B⟩. */
export function byteGlyph(b: number): string {
  if (b >= 0x20 && b < 0x7f) return String.fromCharCode(b)
  if (b === 0x09) return "\t"
  return `⟨${hex2(b)}⟩`
}

/** A whole UTF-8 sequence as its character, or null for an overlong form, a surrogate or past U+10FFFF. */
function utf8Char(bytes: readonly number[]): string | null {
  const n = bytes.length
  let cp = bytes[0] & (n === 2 ? 0x1f : n === 3 ? 0x0f : 0x07)
  for (let i = 1; i < n; i++) cp = (cp << 6) | (bytes[i] & 0x3f)
  const min = n === 2 ? 0x80 : n === 3 ? 0x800 : 0x10000
  if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null
  return String.fromCodePoint(cp)
}

/** Continuation bytes a UTF-8 lead byte announces (0: not a lead byte of a valid sequence). */
function utf8Tail(b: number): number {
  if (b >= 0xc2 && b <= 0xdf) return 1
  if (b >= 0xe0 && b <= 0xef) return 2
  if (b >= 0xf0 && b <= 0xf4) return 3
  return 0
}

/** One UART line's text in progress: the line it is writing, and where its byte stream stands. */
type Pen = {
  cur: TermLine | null
  /** The last byte was a CR: an LF right after it belongs to the same line end. */
  afterCr: boolean
  width: number
  /** A UTF-8 sequence still being read: its bytes so far, how many it needs, where it began. */
  utf8: { bytes: number[]; need: number; at: number; error: boolean } | null
}

const newPen = (): Pen => ({ cur: null, afterCr: false, width: 0, utf8: null })
const copyPen = (p: Pen): Pen => ({
  cur: p.cur ? { start: p.cur.start, segments: p.cur.segments.map((s) => ({ ...s })) } : null,
  afterCr: p.afterCr,
  width: p.width,
  utf8: p.utf8 ? { ...p.utf8, bytes: [...p.utf8.bytes] } : null,
})

/**
 * Builds the terminal's lines from the analyser's rows in arrival order, the way a serial terminal
 * shows a conversation: a CR, an LF or CR LF ends a line, and so does a line growing past
 * LINE_CHARS. Each UART line writes its own lines (full duplex: the echo of what the host types
 * comes back while it is still typing, and the two must not cut each other into single bytes), so
 * a line of text is one side's; lines show in the order they end, the unfinished ones last. In hex,
 * sixteen bytes to a line, and an LF ends one too (a text protocol read in hex still breaks where
 * it would). Text is read as UTF-8, as a serial terminal does by default (firmware prints Cyrillic
 * that way); a sequence the wire breaks off shows its bytes one by one, flagged.
 */
class LineBuilder {
  lines: TermLine[] = []
  private pens = new Map<Packet["line"], Pen>()
  readonly radix: TermRadix
  constructor(radix: TermRadix) {
    this.radix = radix
  }

  clone(): LineBuilder {
    const b = new LineBuilder(this.radix)
    for (const [k, pen] of this.pens) b.pens.set(k, copyPen(pen))
    return b
  }

  private pen(line: Packet["line"]): Pen {
    let pen = this.pens.get(line)
    if (!pen) this.pens.set(line, (pen = newPen()))
    return pen
  }

  private end(pen: Pen) {
    if (pen.cur) this.lines.push(pen.cur)
    pen.cur = null
    pen.width = 0
  }

  private put(pen: Pen, text: string, p: Packet, start: number, error: boolean) {
    if (!pen.cur) pen.cur = { start, segments: [] }
    const segs = pen.cur.segments
    const last = segs[segs.length - 1]
    if (last && last.packet === p.id && last.error === error) last.text += text
    else segs.push({ text, line: p.line, packet: p.id, error })
    pen.width += text.length
    if (pen.width >= LINE_CHARS) this.end(pen)
  }

  /** A sequence cut short: its bytes as they are, flagged. */
  private flushUtf8(pen: Pen, p: Packet) {
    const u = pen.utf8
    if (!u) return
    pen.utf8 = null
    for (const b of u.bytes) this.put(pen, byteGlyph(b), p, u.at, true)
  }

  add(p: Packet) {
    const pen = this.pen(p.line)
    for (const f of p.frames) {
      const b = f.frame.value
      if (b === undefined) continue
      const error = f.frame.kind === "error"
      const at = f.frame.start
      if (this.radix === "hex") {
        this.put(pen, (pen.width ? " " : "") + hex2(b), p, at, error)
        if (b === 0x0a || pen.width >= HEX_PER_LINE * 3 - 1) this.end(pen)
        continue
      }
      if (pen.utf8) {
        if ((b & 0xc0) === 0x80) {
          const u = pen.utf8
          u.bytes.push(b)
          u.error ||= error
          if (u.bytes.length === u.need + 1) {
            pen.utf8 = null
            const ch = utf8Char(u.bytes)
            this.put(pen, ch ?? u.bytes.map(byteGlyph).join(""), p, u.at, u.error || ch === null)
          }
          continue
        }
        this.flushUtf8(pen, p)
      }
      const tail = utf8Tail(b)
      if (tail) {
        pen.afterCr = false
        pen.utf8 = { bytes: [b], need: tail, at, error }
        continue
      }
      const wasCr = pen.afterCr
      pen.afterCr = b === 0x0d
      if (b === 0x0a && wasCr) continue
      if (b === 0x0d || b === 0x0a) {
        // An empty line still shows: a bare line end makes one.
        if (!pen.cur) pen.cur = { start: at, segments: [] }
        this.end(pen)
        continue
      }
      this.put(pen, byteGlyph(b), p, at, error)
    }
  }

  /** The lines still open, oldest first. */
  snapshot(): TermLine[] {
    return [...this.pens.values()].flatMap((pen) => (pen.cur ? [pen.cur] : [])).sort((a, b) => a.start - b.start)
  }
}

/** What the terminal draws: the settled lines, then the few still growing. Index across both. */
export type TermView = {
  readonly length: number
  at(i: number): TermLine
  /** The first line holding a byte of the packet, or -1. */
  lineOf(packet: number): number
}

/**
 * The analyser's terminal over a frame log, rebuilt only for what is new: rows that closed since
 * the last build go into the settled lines once; the open rows are laid out again on every build
 * on a copy of the builder (they may still change). A log that started over, or a new radix,
 * builds afresh.
 */
export class TerminalLog {
  private builder: LineBuilder | null = null
  private generation = -1
  private consumed = 0

  view(log: FrameLog, radix: TermRadix): TermView {
    if (!this.builder || this.builder.radix !== radix || this.generation !== log.generation || log.closedTotal < this.consumed) {
      this.builder = new LineBuilder(radix)
      this.generation = log.generation
      this.consumed = 0
    }
    const b = this.builder
    const closed = log.closedPackets
    const fresh = log.closedTotal - this.consumed
    for (const p of closed.slice(Math.max(0, closed.length - fresh))) b.add(p)
    this.consumed = log.closedTotal
    // The oldest lines go in a batch, not one by one (a splice per line would cost the whole array each time).
    if (b.lines.length > MAX_LINES * 1.1) b.lines.splice(0, b.lines.length - MAX_LINES)
    const tail = b.clone()
    for (const p of log.openPackets) tail.add(p)
    const settled = b.lines
    const rest = [...tail.lines, ...tail.snapshot()]
    const length = settled.length + rest.length
    const at = (i: number) => (i < settled.length ? settled[i] : rest[i - settled.length])
    return {
      length,
      at,
      lineOf(packet) {
        // From the end, where the lit row usually is; the first line of the packet is the one wanted.
        let found = -1
        for (let i = length - 1; i >= 0; i--) {
          if (at(i).segments.some((s) => s.packet === packet)) found = i
          else if (found >= 0) break
        }
        return found
      },
    }
  }
}

/** A line's text as drawn. */
export const lineText = (l: TermLine) => l.segments.map((s) => s.text).join("")

/**
 * Lines a search finds, in order: case-insensitive text, as the terminal shows it (so a word the
 * wire split over two rows is still one hit). In hex, "0x81" or "81" is a byte of the line.
 */
export function searchLines(view: TermView, query: string, radix: TermRadix): number[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hex = radix === "hex" ? /^(?:0x)?([0-9a-f]{1,2})$/.exec(q) : null
  const byte = hex ? hex[1].padStart(2, "0") : null
  const out: number[] = []
  for (let i = 0; i < view.length; i++) {
    const text = lineText(view.at(i)).toLowerCase()
    if (byte !== null ? text.split(" ").includes(byte) : text.includes(q)) out.push(i)
  }
  return out
}
