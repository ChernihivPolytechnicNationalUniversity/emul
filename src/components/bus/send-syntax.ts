/**
 * The Bus tab's Send… line (emul-kb protocols/research/analyser-adapter-boards.md §3): a transfer
 * for the PC's adapter as text, in the Bus Pirate's syntax power users know, and back — the form's
 * fields and the line say the same thing, either one edited.
 *
 * I²C: `[0xA0 0x00 0x10 [0xA1 r:8]` — `[` a START (a second one a repeated START), the byte after
 * it the address with its R/W bit (8-bit, as the Bus Pirate takes it), then the bytes written,
 * `r:N` N bytes read, `]` the STOP (left off: the bus is kept). SPI: `[0x9F r:3]` — `[` CS low,
 * bytes out, `r:N` N more clocked in, `]` CS high (left off: CS held).
 */
import { CH341_MAX_BYTES, type MasterOp } from "@/sim/ch341"

export type I2cOp = Extract<MasterOp, { kind: "i2c" }>
export type SpiOp = Extract<MasterOp, { kind: "spi" }>

const hex = (b: number) => `0x${b.toString(16).toUpperCase().padStart(2, "0")}`

/** The line for a transfer. */
export function formatOp(op: MasterOp): string {
  if (op.kind === "spi") {
    const parts = ["[", ...op.out.map(hex), ...(op.read ? [`r:${op.read}`] : [])]
    return parts.join(" ").replace("[ ", "[") + (op.hold ? "" : "]")
  }
  const w = (op.addr << 1) | 0
  const r = (op.addr << 1) | 1
  const parts: string[] = []
  if (op.write.length || !op.read) parts.push(`[${hex(w)}`, ...op.write.map(hex))
  if (op.read) parts.push(`[${hex(r)}`, `r:${op.read}`)
  return parts.join(" ") + (op.stop ? "]" : "")
}

/** How the transfer goes on the wire, for the form's preview: "S 0x50 W 00 10 · Sr 0x50 R ×8 · P". */
export function previewOp(op: MasterOp): string {
  const b = (v: number) => v.toString(16).toUpperCase().padStart(2, "0")
  if (op.kind === "spi") return `CS${op.cs}↓ ${[...op.out.map(b), ...(op.read ? [`×${op.read} in`] : [])].join(" ") || "(nothing)"}${op.hold ? " · CS held" : ` · CS${op.cs}↑`}`
  const a = `0x${b(op.addr)}`
  const out: string[] = []
  if (op.write.length || !op.read) out.push(`S ${a} W${op.write.length ? " " + op.write.map(b).join(" ") : ""}`)
  if (op.read) out.push(`${out.length ? "Sr" : "S"} ${a} R ×${op.read}`)
  if (op.stop) out.push("P")
  return out.join(" · ")
}

export type Parsed = { ok: true; op: MasterOp; warnings: string[] } | { ok: false; error: string }

/** A number as the Bus Pirate reads one: 0x1F, 0b1010, 31. */
function num(tok: string): number | null {
  const t = tok.toLowerCase()
  const v = t.startsWith("0x") ? parseInt(t.slice(2), 16) : t.startsWith("0b") ? parseInt(t.slice(2), 2) : /^\d+$/.test(t) ? parseInt(t, 10) : NaN
  return Number.isInteger(v) && /^(0x[0-9a-f]+|0b[01]+|\d+)$/.test(t) ? v : null
}

function tokens(text: string): string[] {
  return text.replace(/([[\]{}])/g, " $1 ").trim().split(/[\s,]+/).filter(Boolean)
}

/**
 * The line as a transfer for `protocol`, with what a CH341 would make of it (more than 26 bytes in
 * one message is two USB packets: a warning). `base` gives what the line does not say (the rate, the CS).
 */
export function parseOp(text: string, protocol: "i2c" | "spi", base: { khz: number; cs: 0 | 1 | 2; lsbFirst: boolean }): Parsed {
  const toks = tokens(text)
  if (!toks.length) return { ok: false, error: "Nothing to send" }
  if (toks[0] !== "[") return { ok: false, error: protocol === "i2c" ? "Start with [ (a START), then the address byte: [0xA0 …" : "Start with [ (CS low): [0x9F r:3]" }
  const warnings: string[] = []
  let i = 1
  const readCount = (t: string): number | null => {
    const m = /^r(?::(\d+))?$/i.exec(t)
    return m ? Number(m[1] ?? 1) : null
  }
  if (protocol === "spi") {
    const out: number[] = []
    let read = 0
    let closed = false
    for (; i < toks.length; i++) {
      const t = toks[i]
      if (t === "]") {
        closed = true
        if (i !== toks.length - 1) return { ok: false, error: "Nothing may follow ] (CS high)" }
        break
      }
      const r = readCount(t)
      if (r !== null) {
        read += r
        continue
      }
      const v = num(t)
      if (v === null || v > 0xff) return { ok: false, error: `"${t}" is not a byte (0x00–0xFF) or r:N` }
      if (read) return { ok: false, error: "Bytes out come before r:N" }
      out.push(v)
    }
    if (out.length + read > CH341_MAX_BYTES) warnings.push(`${out.length + read} bytes: the CH341 sends them in more than one USB packet`)
    return { ok: true, op: { kind: "spi", cs: base.cs, out, read, hold: !closed, lsbFirst: base.lsbFirst }, warnings }
  }
  // I²C
  const first = num(toks[i++] ?? "")
  if (first === null || first > 0xff) return { ok: false, error: "After [ comes the address byte with its R/W bit: 0xA0 writes to 0x50, 0xA1 reads it" }
  const addr = first >> 1
  const write: number[] = []
  let read = 0
  let stop = false
  let restarted = false
  if (first & 1) {
    // A read straight away: [0xA1 r:8]
    const r = readCount(toks[i] ?? "")
    if (r === null) return { ok: false, error: "A read address (odd byte) wants r:N after it" }
    read = r
    i++
  } else {
    for (; i < toks.length; i++) {
      const t = toks[i]
      if (t === "[" || t === "]") break
      const v = num(t)
      if (v === null || v > 0xff) return { ok: false, error: `"${t}" is not a byte (0x00–0xFF)` }
      write.push(v)
    }
    if (toks[i] === "[") {
      restarted = true
      const again = num(toks[i + 1] ?? "")
      if (again === null || again >> 1 !== addr || !(again & 1)) return { ok: false, error: `After the repeated START comes the read address ${hex((addr << 1) | 1)}` }
      const r = readCount(toks[i + 2] ?? "")
      if (r === null) return { ok: false, error: "The read wants r:N" }
      read = r
      i += 3
    }
  }
  if (toks[i] === "]") {
    stop = true
    i++
  }
  if (i < toks.length) return { ok: false, error: `"${toks[i]}" is not expected there` }
  if (restarted && !write.length) return { ok: false, error: "A repeated START needs something written before it" }
  if (addr > 0x77 || addr < 0x08) warnings.push(`0x${addr.toString(16).toUpperCase()} is a reserved I²C address`)
  if (write.length + 1 > CH341_MAX_BYTES || read > CH341_MAX_BYTES) warnings.push(`more than ${CH341_MAX_BYTES} bytes: the CH341 sends it in more than one USB packet`)
  return { ok: true, op: { kind: "i2c", addr, write, read, stop, khz: base.khz }, warnings }
}

/** Bytes as the form's field takes them: "00 10 ca fe", "0x00,0x10", "0010CAFE". */
export function parseBytes(text: string): number[] | null {
  const t = text.trim()
  if (!t) return []
  const parts = /^[0-9a-f]+$/i.test(t) && t.length % 2 === 0 && t.length > 2 ? t.match(/../g)! : t.split(/[\s,]+/)
  const out: number[] = []
  for (const p of parts) {
    const v = num(/^[0-9a-f]{1,2}$/i.test(p) ? `0x${p}` : p)
    if (v === null || v > 0xff) return null
    out.push(v)
  }
  return out
}
