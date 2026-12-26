const SHT_NULL = 0
const SHT_NOBITS = 8
const SHF_ALLOC = 2
const PT_LOAD = 1
const HEADER = 52
const SECTION = 40

type Section = { at: number; type: number; flags: number; offset: number; size: number; debug: boolean }

function sectionsOf(elf: Uint8Array): { view: DataView; sections: Section[]; table: number } | null {
  if (elf.length < HEADER) return null
  const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength)
  if (view.getUint32(0, false) !== 0x7f454c46 || elf[4] !== 1 || elf[5] !== 1) return null
  const table = view.getUint32(32, true)
  const count = view.getUint16(48, true)
  const names = view.getUint16(50, true)
  if (!table || view.getUint16(46, true) !== SECTION || names >= count || table + count * SECTION > elf.length) return null
  const strings = view.getUint32(table + names * SECTION + 16, true)
  const starts = (from: number, prefix: string) => {
    for (let i = 0; i < prefix.length; i++) if (elf[from + i] !== prefix.charCodeAt(i)) return false
    return true
  }
  const sections: Section[] = []
  for (let i = 0; i < count; i++) {
    const at = table + i * SECTION
    const type = view.getUint32(at + 4, true)
    const flags = view.getUint32(at + 8, true)
    const offset = view.getUint32(at + 16, true)
    const size = view.getUint32(at + 20, true)
    if (type !== SHT_NOBITS && type !== SHT_NULL && offset + size > elf.length) return null
    sections.push({ at, type, flags, offset, size, debug: !(flags & SHF_ALLOC) && starts(strings + view.getUint32(at, true), ".debug_") })
  }
  return { view, sections, table }
}

export function withoutDebug(elf: Uint8Array): Uint8Array | null {
  const parsed = sectionsOf(elf)
  if (!parsed) return null
  const { view, sections, table } = parsed
  const debug = sections.filter((s) => s.debug)
  if (!debug.length) return null
  const cut = Math.min(...debug.map((s) => s.offset))
  const stored = (s: Section) => s.type !== SHT_NULL && s.type !== SHT_NOBITS
  if (table < cut || sections.some((s) => stored(s) && !s.debug && s.offset < cut && s.offset + s.size > cut)) return null
  const programs = view.getUint32(28, true)
  for (let i = 0; i < view.getUint16(44, true); i++) {
    const p = programs + i * view.getUint16(42, true)
    if (p + 32 > cut) return null
    if (view.getUint32(p, true) === PT_LOAD && view.getUint32(p + 4, true) + view.getUint32(p + 16, true) > cut) return null
  }

  const aligned = (n: number) => (n + 3) & ~3
  const moved = sections.filter((s) => stored(s) && !s.debug && s.offset >= cut)
  let end = aligned(cut)
  const places = new Map<Section, number>()
  for (const s of moved) {
    places.set(s, end)
    end = aligned(end + s.size)
  }
  const out = new Uint8Array(end + sections.length * SECTION)
  const to = new DataView(out.buffer)
  out.set(elf.subarray(0, cut))
  for (const [s, at] of places) out.set(elf.subarray(s.offset, s.offset + s.size), at)
  sections.forEach((s, i) => {
    if (s.debug) return
    const at = end + i * SECTION
    out.set(elf.subarray(s.at, s.at + SECTION), at)
    const place = places.get(s)
    if (place !== undefined) to.setUint32(at + 16, place, true)
  })
  to.setUint32(32, end, true)
  return out
}

export function isWithoutDebug(slim: Uint8Array, full: Uint8Array): boolean {
  if (slim.length >= full.length) return false
  const bare = withoutDebug(full)
  return !!bare && bare.length === slim.length && bare.every((b, i) => b === slim[i])
}
