/**
 * The Computer tab's Both view, variant B of emul-kb protocols/research/hex-both-view.md: hex rows
 * are the line's own (a line feed, a pause, the direction turning, or 16 bytes end one, never
 * inside a character), and the text beside the bytes reads them as the charset does — a Cyrillic
 * letter is one cell over its two bytes, a control is its tag, a broken UTF-8 sequence one U+FFFD
 * per maximal subpart, exactly where the Text view's TextDecoder puts its own.
 */
import { describe, expect, it } from "vitest"
import { cellTitle, hexCells, isWide, seqLen } from "@/components/computer/hex-cells"
import { SourceLog, charSeconds } from "@/components/computer/serial-store"

const utf8 = (s: string) => [...new TextEncoder().encode(s)]
const glyphs = (bytes: number[], charset?: string) => hexCells(bytes, charset).map((c) => c.glyph)

describe("cells", () => {
  it("a Cyrillic letter is one cell over its two bytes; CR and LF are tags", () => {
    const cells = hexCells(utf8("Привет, мир!\r\n"))
    expect(cells.map((c) => c.glyph).join("|")).toBe("П|р|и|в|е|т|,| |м|и|р|!|CR|LF")
    expect(cells[0]).toEqual({ start: 0, len: 2, glyph: "П", role: "char", cp: 0x41f })
    expect(cells.at(-1)).toMatchObject({ role: "ctrl", glyph: "LF", cp: 10 })
    expect(cellTitle(cells[0], utf8("П"))).toBe("U+041F П · d0 9f")
  })

  it("broken UTF-8: one U+FFFD per maximal subpart, as TextDecoder reads it", () => {
    expect(hexCells([0xe2, 0x82, 0x41]).map((c) => [c.role, c.len, c.glyph])).toEqual([
      ["bad", 2, "�"],
      ["ascii", 1, "A"],
    ])
    expect(glyphs([0xff])).toEqual(["�"])
    // An overlong (C0 AF) and a surrogate (ED A0 80): every byte its own fault.
    expect(glyphs([0xc0, 0xaf])).toEqual(["�", "�"])
    expect(glyphs([0xed, 0xa0, 0x80])).toEqual(["�", "�", "�"])
    expect(glyphs([0xf4, 0x90, 0x80, 0x80])).toEqual(["�", "�", "�", "�"])
  })

  it("agrees with TextDecoder on any bytes", () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) & 0xff
    for (let n = 0; n < 2000; n++) {
      const bytes = Array.from({ length: 1 + (rnd() % 12) }, () => (rnd() & 1 ? rnd() : 0x80 | (rnd() & 0x7f)))
      const ours = hexCells(bytes)
        .filter((c) => c.role !== "ctrl")
        .map((c) => c.glyph)
        .join("")
      // oxlint-disable-next-line no-control-regex -- the controls are tags in the cells
      const theirs = new TextDecoder().decode(new Uint8Array(bytes)).replace(/[\x00-\x1f\x7f\u0080-\u009f]/g, "")
      expect(ours, bytes.map((b) => b.toString(16)).join(" ")).toBe(theirs)
    }
  })

  it("emoji and CJK are wide; a single-byte charset reads byte by byte", () => {
    expect(hexCells([0xf0, 0x9f, 0x94, 0xa5])).toEqual([{ start: 0, len: 4, glyph: "🔥", role: "char", cp: 0x1f525, wide: true }])
    expect(hexCells([0xe6, 0xb8, 0xa9])[0]).toMatchObject({ glyph: "温", len: 3, wide: true })
    expect(isWide(0x41f)).toBe(false)
    expect(glyphs([0xcf, 0xf0, 0xe8], "windows-1251")).toEqual(["П", "р", "и"])
    expect(seqLen(0xd0)).toBe(2)
    expect(seqLen(0x9f)).toBe(1)
  })
})

describe("hex rows", () => {
  const rows = (log: SourceLog) => log.hex.map((r) => ({ hex: r.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" "), t: Number(r.t.toFixed(4)), ...(r.wrap ? { wrap: true } : {}) }))

  it("a line per line: \"Привет, мир!\\r\\n\" once a second at 9600 is one row a second, stamped 1, 2, 3", () => {
    const log = new SourceLog()
    log.setFormat(9600, "8N1")
    const ch = charSeconds(9600, "8N1")
    for (let s = 1; s <= 3; s++) utf8("Привет, мир!\r\n").forEach((b, i) => log.push({ t: s + i * ch, kind: "rx", bytes: [b] }))
    const got = rows(log)
    // 23 bytes: "Привет, м" is 16 exactly, the rest goes on under ↳ and ends at the line feed.
    expect(got.map((r) => r.t)).toEqual([1, expect.any(Number), 2, expect.any(Number), 3, expect.any(Number)])
    expect(got[0].hex).toBe("d0 9f d1 80 d0 b8 d0 b2 d0 b5 d1 82 2c 20 d0 bc")
    expect(got[1]).toMatchObject({ hex: "d0 b8 d1 80 21 0d 0a", wrap: true })
    expect(got[2].wrap).toBeUndefined()
  })

  it("CR LF ends a row; the next line has its own stamp", () => {
    const log = new SourceLog()
    log.push({ t: 1, kind: "rx", bytes: utf8("a\r\n") })
    log.push({ t: 1.0005, kind: "rx", bytes: utf8("b\r\n") })
    expect(rows(log)).toEqual([
      { hex: "61 0d 0a", t: 1 },
      { hex: "62 0d 0a", t: 1.0005 },
    ])
  })

  it("a pause ends a row: 10 ms at 9600 does, 0.5 ms at 115200 does not", () => {
    const slow = new SourceLog()
    slow.setFormat(9600, "8N1")
    slow.push({ t: 0, kind: "rx", bytes: [1, 2, 3, 4] })
    slow.push({ t: 0.0142, kind: "rx", bytes: [5, 6, 7, 8] })
    expect(slow.hex.length).toBe(2)
    const fast = new SourceLog()
    fast.setFormat(115200, "8N1")
    fast.push({ t: 0, kind: "rx", bytes: [1, 2, 3, 4] })
    fast.push({ t: 0.0008, kind: "rx", bytes: [5, 6, 7, 8] })
    expect(fast.hex.length).toBe(1)
  })

  it("a character's bytes stay together across chunks and across the row's width", () => {
    const log = new SourceLog()
    log.setFormat(9600, "8N1")
    // A lead byte in one chunk, its continuation 2 ms later: still one row, still "П".
    log.push({ t: 0, kind: "rx", bytes: [0xd0] })
    log.push({ t: 0.002, kind: "rx", bytes: [0x9f] })
    expect(log.hex.map((r) => r.bytes)).toEqual([[0xd0, 0x9f]])
    // 15 ASCII and a "П": the letter opens the next row, which goes on from this one.
    const wide = new SourceLog()
    wide.push({ t: 0, kind: "rx", bytes: [...utf8("x".repeat(15)), 0xd0, 0x9f] })
    expect(wide.hex.map((r) => [r.bytes.length, !!r.wrap])).toEqual([
      [15, false],
      [2, true],
    ])
    // 🔥 at byte 13: four bytes do not fit in three.
    const fire = new SourceLog()
    fire.push({ t: 0, kind: "rx", bytes: [...utf8("x".repeat(13)), ...utf8("🔥")] })
    expect(fire.hex.map((r) => r.bytes.length)).toEqual([13, 4])
  })

  it("the direction turning ends a row; a framing error marks its row and closes it", () => {
    const log = new SourceLog()
    log.push({ t: 0, kind: "rx", bytes: [0x41] })
    log.push({ t: 0.0001, kind: "tx", bytes: [0x42] })
    log.push({ t: 0.0002, kind: "rx", bytes: [0x43, 0xff] })
    log.push({ t: 0.0003, kind: "framing", bytes: [] })
    log.push({ t: 0.0004, kind: "rx", bytes: [0x44] })
    expect(log.hex.map((r) => [r.kind, r.bytes.length, r.faults ?? 0])).toEqual([
      ["rx", 1, 0],
      ["tx", 1, 0],
      ["rx", 2, 1],
      ["rx", 1, 0],
    ])
  })

  it("the wrong baud: bytes all shown, the rows few, the fault counted on them", () => {
    // "Привет, мир!\r\n" sent at 9600 read by a port at 19200: what a receiver sampling twice as fast makes of it.
    const sent = utf8("Привет, мир!\r\n")
    const bits: boolean[] = []
    for (const b of sent) bits.push(false, ...Array.from({ length: 8 }, (_, k) => ((b >> k) & 1) === 1), true)
    const half: number[] = []
    let framing = 0
    // Each 9600 bit is two 19200 bits; a frame starts at a falling edge after idle.
    const line = bits.flatMap((v) => [v, v])
    for (let i = 0; i + 10 <= line.length; ) {
      if (line[i]) {
        i++
        continue
      }
      let byte = 0
      for (let k = 0; k < 8; k++) if (line[i + 1 + k]) byte |= 1 << k
      half.push(byte)
      if (!line[i + 9]) framing++
      i += 10
    }
    const log = new SourceLog()
    log.setFormat(19200, "8N1")
    half.forEach((b, i) => log.push({ t: i * charSeconds(19200, "8N1"), kind: "rx", bytes: [b] }))
    for (let i = 0; i < framing; i++) log.push({ t: 1, kind: "framing", bytes: [] })
    const shown = log.hex.reduce((n, r) => n + r.bytes.length, 0)
    expect(shown).toBe(half.length)
    expect(log.hex.length).toBeLessThanOrEqual(Math.ceil(half.length / 8))
    expect(framing).toBeGreaterThan(0)
    expect(log.hex.at(-1)!.faults).toBe(framing)
  })

  it("a character time from the frame: 8N1 at 9600 is 1.04 ms, 7E2 at 300 is 36.7 ms", () => {
    expect(charSeconds(9600, "8N1")).toBeCloseTo(10 / 9600, 12)
    expect(charSeconds(300, "7E2")).toBeCloseTo(11 / 300, 12)
  })
})
