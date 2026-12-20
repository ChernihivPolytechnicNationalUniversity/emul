import type { HeaderRange, validateHeader } from "@/schematic/pin-header"
import { MONO_ADVANCE_EM } from "./pin-label"

type Table = NonNullable<ReturnType<typeof validateHeader>>

export function headerTableLayout(table: Table, rows: number, count: number, width: number, font: number) {
  const { cells, frame = "Outline" } = table
  const size = (cell: Table["cells"][number]) =>
    Math.min(font, 0.88 * cell.h / (cell.lines.length + (cell.secondary ? 1 : 0)))
  const lane = Math.max(1, ...cells.map(c => {
    const chars = Math.max(...c.lines.map(s => s.length), c.secondary?.length ?? 0)
    return (chars * MONO_ADVANCE_EM * size(c) + 0.5) / c.w
  }))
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
    cells: cells.map(cell => ({ ...cell, font: size(cell) })),
    partitions: table.dividers.map(({ i,j }) => `M${i*lane} ${j}h${lane}`).join(""),
  }
}

export function rangeLayout(range: HeaderRange, font: number) {
  const [a,b] = range.span
  const lines = range.name.split("\n")
  const size = Math.min(font, (b-a+0.8) / (MONO_ADVANCE_EM * Math.max(...lines.map(s => s.length))))
  return { ...range, lines, size, depth: size*lines.length*1.15+0.5 }
}
