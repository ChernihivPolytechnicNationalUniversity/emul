import { HEADER_LANE_CELLS, type HeaderRange, type validateHeader } from "@/schematic/pin-header"
import { MONO_ADVANCE_EM } from "./pin-label"

type Table = NonNullable<ReturnType<typeof validateHeader>>

const inset = 0.19
export const HEADER_TEXT_CELLS = HEADER_LANE_CELLS - 2 * inset

export function headerLabelSize(label: string, font: number, room = HEADER_TEXT_CELLS) {
  const width = label.length * MONO_ADVANCE_EM
  if (width * font <= room) return font
  const limit = room / width
  return Math.floor(limit * 100) / 100 || limit
}

export function headerTableLayout(table: Table, rows: number, count: number, width: number, font: number, lane = HEADER_LANE_CELLS) {
  const { cells, frame = "Outline" } = table
  function fit(cell: Table["cells"][number]) {
    const room = lane * cell.w - 2 * Math.min(inset, lane * 0.12)
    const lines = cell.lines.length + (cell.secondary ? 1 : 0)
    const size = Math.min(font, (cell.lines.length > 1 ? .76 : .88) * cell.h / lines)
    const primary = Math.min(...cell.lines.map(line => headerLabelSize(line,size,room)))
    const secondaryFont = headerLabelSize(cell.secondary ?? "",size * 0.85,room)
    return { ...cell, font: primary, secondaryFont, lineHeight: size * 1.05 }
  }
  const w = lane * rows
  const before = table.side === "Left"
  const gap = 0.18
  const x = before ? -w-gap : width+gap
  const borders: string[] = []
  const above = new Map(cells.map(c => [c.i + rows*(c.j+c.h), c]))
  for (const c of cells) {
    if (c.i) borders.push(`M${lane*c.i} ${c.j}v${c.h}`)
    const previous = above.get(c.i + rows*c.j)
    if (c.j && (frame === "Grid" || previous?.w !== c.w || previous.h !== c.h))
      borders.push(`M${lane*c.i} ${c.j}h${lane*c.w}`)
  }
  return {
    x, w, count, lane, frame, borders: borders.join(""),
    cells: cells.map(fit),
    partitions: table.dividers.map(({ i,j }) => `M${i*lane} ${j}h${lane}`).join(""),
  }
}

export function headerTableSections(table: Table, rows: number, count: number, width: number, font: number) {
  const { depths } = table
  if (!depths) return [{ start:0, ...headerTableLayout(table,rows,count,width,font) }]
  const sections = []
  for (let start = 0; start < count;) {
    const depth = depths[start]
    let end = start+1
    while (end < count && depths[end] === depth) end++
    const cells = table.cells.filter(c => c.j >= start && c.j < end).map(c => ({ ...c,j:c.j-start }))
    const dividers = table.dividers.filter(d => d.j > start && d.j < end).map(d => ({ ...d,j:d.j-start }))
    sections.push({ start, ...headerTableLayout({ ...table,cells,dividers },rows,end-start,width,font,depth) })
    start = end
  }
  return sections
}

export function rangeLayout(range: HeaderRange, font: number) {
  const [a,b] = range.span
  const lines = range.name.split("\n")
  const size = Math.min(font, (b-a+0.8) / (MONO_ADVANCE_EM * Math.max(...lines.map(s => s.length))))
  return { ...range, lines, size, depth: size*lines.length*1.15+0.5 }
}
