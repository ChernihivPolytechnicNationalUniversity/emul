/**
 * The Both view's text column (emul-kb protocols/research/hex-both-view.md, variant B): the bytes
 * of a hex row read as the charset reads them, one cell per character, each cell knowing the bytes
 * it came from. A Cyrillic letter is one cell over its two bytes (the hex underlines them as one), a
 * control character a tag ("CR", "LF", "ESC"), a byte the charset cannot read a red U+FFFD — one per
 * maximal subpart of a broken UTF-8 sequence, exactly where `TextDecoder` (the Text view) puts its
 * own, so the two views never disagree.
 *
 * Pure: no React, no DOM; the panel draws the cells, the serial log uses `seqLen` to keep a
 * character's bytes on one row.
 */

/** "ascii" printable ASCII, "ctrl" a C0 control or DEL (drawn as its tag), "char" any other character, "bad" bytes the charset cannot read. */
export type CellRole = "ascii" | "ctrl" | "char" | "bad"

export type Cell = {
  /** The cell's first byte, as an index into the row's bytes, and how many bytes it spans. */
  start: number
  len: number
  /** What it reads as: the character, the control's tag, or U+FFFD. */
  glyph: string
  role: CellRole
  /** The code point, for a character or a control. */
  cp?: number
  /** East Asian wide or an emoji: two columns in a monospace font. */
  wide?: boolean
}

/** The C0 controls' and DEL's names (ECMA-48 / ISO 646), as Docklight and our sent text write them. */
const CTRL = ["NUL", "SOH", "STX", "ETX", "EOT", "ENQ", "ACK", "BEL", "BS", "HT", "LF", "VT", "FF", "CR", "SO", "SI", "DLE", "DC1", "DC2", "DC3", "DC4", "NAK", "SYN", "ETB", "CAN", "EM", "SUB", "ESC", "FS", "GS", "RS", "US"]

/** A control character's tag ("CR"); null for anything else. */
export function ctrlTag(cp: number): string | null {
  if (cp < 0x20) return CTRL[cp]
  if (cp === 0x7f) return "DEL"
  return null
}

const isUtf8 = (charset: string) => /^utf-?8$/i.test(charset)

/**
 * How many bytes a UTF-8 sequence that starts with `b` takes (1 for ASCII and for a byte that
 * starts none: a continuation, C0/C1, F5–FF). Only for keeping a sequence on one row: whether it
 * is valid is the decoder's business.
 */
export function seqLen(b: number): number {
  if (b >= 0xc2 && b <= 0xdf) return 2
  if (b >= 0xe0 && b <= 0xef) return 3
  if (b >= 0xf0 && b <= 0xf4) return 4
  return 1
}

/** Whether `b` continues a UTF-8 sequence (10xxxxxx). */
export const isContinuation = (b: number) => (b & 0xc0) === 0x80

/** The bytes of a row as cells, read in `charset` (UTF-8, or a single-byte one: windows-1251, cp866, latin1…). */
export function hexCells(bytes: readonly number[], charset = "utf-8"): Cell[] {
  return isUtf8(charset) ? utf8Cells(bytes) : singleByteCells(bytes, charset)
}

/**
 * UTF-8 by the WHATWG decoder's state machine (Encoding Standard §9.1.1): the second byte's bounds
 * after E0, ED, F0 and F4 (no overlongs, no surrogates, nothing past U+10FFFF), and on an error
 * one U+FFFD for the bytes taken so far — the maximal subpart — the byte that broke it read afresh.
 */
function utf8Cells(bytes: readonly number[]): Cell[] {
  const out: Cell[] = []
  let i = 0
  while (i < bytes.length) {
    const b = bytes[i]
    if (b < 0x80) {
      out.push(asciiCell(i, b))
      i++
      continue
    }
    const need = seqLen(b) - 1
    if (need === 0) {
      out.push({ start: i, len: 1, glyph: "�", role: "bad" })
      i++
      continue
    }
    let lower = 0x80
    let upper = 0xbf
    if (b === 0xe0) lower = 0xa0
    else if (b === 0xed) upper = 0x9f
    else if (b === 0xf0) lower = 0x90
    else if (b === 0xf4) upper = 0x8f
    let cp = b & (0xff >> (need + 2))
    let j = i + 1
    let ok = true
    for (let k = 0; k < need; k++, j++) {
      const c = bytes[j]
      // The row ends mid-sequence (the log keeps a sequence on one row, so only a cut stream does this): what came is a fault.
      if (c === undefined || c < lower || c > upper) {
        ok = false
        break
      }
      lower = 0x80
      upper = 0xbf
      cp = (cp << 6) | (c & 0x3f)
    }
    if (!ok) {
      out.push({ start: i, len: j - i, glyph: "�", role: "bad" })
      i = j
      continue
    }
    out.push(charCell(i, j - i, cp))
    i = j
  }
  return out
}

const tables = new Map<string, string[]>()

/** A single-byte charset: each byte its own character, from the platform's decoder, a table per charset. */
function singleByteCells(bytes: readonly number[], charset: string): Cell[] {
  let table = tables.get(charset)
  if (!table) {
    let decoder: TextDecoder
    try {
      decoder = new TextDecoder(charset)
    } catch {
      decoder = new TextDecoder("latin1")
    }
    table = Array.from({ length: 256 }, (_, b) => decoder.decode(new Uint8Array([b])))
    tables.set(charset, table)
  }
  return bytes.map((b, i) => {
    if (b < 0x80) return asciiCell(i, b)
    const s = table[b]
    if (s === "�") return { start: i, len: 1, glyph: s, role: "bad" }
    return charCell(i, 1, s.codePointAt(0)!)
  })
}

function asciiCell(i: number, b: number): Cell {
  const tag = ctrlTag(b)
  return tag ? { start: i, len: 1, glyph: tag, role: "ctrl", cp: b } : { start: i, len: 1, glyph: String.fromCharCode(b), role: "ascii", cp: b }
}

function charCell(start: number, len: number, cp: number): Cell {
  // C1 controls (U+0080–U+009F) are no more drawable than C0: their code as a tag.
  if (cp >= 0x80 && cp < 0xa0) return { start, len, glyph: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, role: "ctrl", cp }
  const glyph = String.fromCodePoint(cp)
  return isWide(cp) ? { start, len, glyph, role: "char", cp, wide: true } : { start, len, glyph, role: "char", cp }
}

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u

/**
 * Two columns wide in a terminal: UAX #11's W and F ranges (Hangul Jamo, CJK, Hangul syllables,
 * compatibility forms, fullwidth forms, the supplementary ideographic planes) and emoji, which
 * every wide character sits past U+1100 — three bytes or more, never wider than its bytes.
 */
export function isWide(cp: number): boolean {
  if (cp < 0x1100) return false
  if (cp <= 0x115f) return true
  if (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) return true
  if (cp >= 0xac00 && cp <= 0xd7a3) return true
  if (cp >= 0xf900 && cp <= 0xfaff) return true
  if (cp >= 0xfe30 && cp <= 0xfe4f) return true
  if (cp >= 0xff00 && cp <= 0xff60) return true
  if (cp >= 0xffe0 && cp <= 0xffe6) return true
  if (cp >= 0x20000 && cp <= 0x3fffd) return true
  // Emoji drawn as emoji (most of the pictographs past U+1F000); the older symbols (☺ ✈) stay narrow text.
  return cp >= 0x1f000 && PICTOGRAPHIC.test(String.fromCodePoint(cp))
}

/** What a cell's tooltip says: "U+041F П · d0 9f", or the bytes a fault was made of. */
export function cellTitle(c: Cell, bytes: readonly number[]): string {
  const hex = bytes
    .slice(c.start, c.start + c.len)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ")
  if (c.role === "bad") return `${hex} · no character in this charset (a cut sequence, or the wrong baud)`
  return `U+${c.cp!.toString(16).toUpperCase().padStart(4, "0")} ${c.glyph} · ${hex}`
}
