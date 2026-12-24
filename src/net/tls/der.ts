import { joined } from "../crypto"

export function der(tag: number, ...parts: ArrayLike<number>[]): Uint8Array {
  const body = joined(...parts)
  const n = body.length
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255]
  return joined([tag, ...size], body)
}
export type DerItem = { tag: number; body: Uint8Array; whole: Uint8Array }
export function derItems(bytes: Uint8Array): DerItem[] {
  const out: DerItem[] = []
  for (let at = 0; at < bytes.length; ) {
    let size = bytes[at + 1]
    let head = 2
    if (size & 0x80) {
      const n = size & 0x7f
      if (!n || n > 3) throw new Error("broken certificate")
      size = 0
      for (let i = 0; i < n; i++) size = size * 256 + bytes[at + 2 + i]
      head += n
    }
    if (at + head + size > bytes.length || Number.isNaN(size)) throw new Error("broken certificate")
    out.push({ tag: bytes[at], body: bytes.subarray(at + head, at + head + size), whole: bytes.subarray(at, at + head + size) })
    at += head + size
  }
  return out
}
