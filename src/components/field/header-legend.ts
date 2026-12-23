import { fitHeaderCell, HEADER_LANE_CELLS, HEADER_TABLE_GAP, type HeaderRange, type validateHeader } from "@/schematic/pin-header"
import { MONO_ADVANCE_EM } from "./pin-label"

type Table = NonNullable<ReturnType<typeof validateHeader>>

export { HEADER_TEXT_CELLS, headerLabelSize } from "@/schematic/pin-header"

export function headerTableLayout(table: Table, rows: number, count: number, width: number, font: number, lane = HEADER_LANE_CELLS) {
  const { cells, frame = "Outline" } = table
  const w = lane * rows
  const before = table.side === "Left"
  const x = before ? -w-HEADER_TABLE_GAP : width+HEADER_TABLE_GAP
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
    cells: cells.map(cell => fitHeaderCell(cell,font,lane)),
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
