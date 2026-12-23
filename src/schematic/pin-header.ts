import type { PinDef } from "./types"

export const HEADER_LANE_CELLS = 1.8
export const HEADER_FONT_CELLS = .59

export type HeaderPin = Pick<PinDef, "id" | "label" | "secondaryLabel" | "connectorPin" | "signal" | "mcu" | "fn"> & {
  kind: PinDef["kind"] | "key"
}
export type HeaderRotation = 0 | 90 | 180 | 270
export const headerPlacements = ["Bracket","Side","Start","End"] as const
export type HeaderPlacement = typeof headerPlacements[number]

export function orientPlacement(placement: HeaderPlacement, rotation: HeaderRotation): HeaderPlacement {
  if (rotation !== 90 && rotation !== 180) return placement
  return placement === "Start" ? "End" : placement === "End" ? "Start" : placement
}

export type Numbering = "Interleaved" | "Row by row" | "Serpentine"
export type HeaderSide = "Left" | "Right"
export type HeaderTable = {
  side: HeaderSide
  frame?: "Outline" | "Grid" | "Open"
  labels?: Readonly<Record<string, string | null>>
  depths?: readonly number[]
  merge?: readonly (readonly string[])[]
  dividers?: readonly (readonly [string,string])[]
}
type Span = readonly [first: number, last: number]
export type HeaderRange = { name: string; span: Span; side: HeaderSide }

export function contactNumber(order: Numbering, rows: number, length: number, row: number, position: number) {
  if (order === "Interleaved") return position * rows + row + 1
  const reversed = order === "Serpentine" && row % 2 === 1
  return row * length + (reversed ? length - position : position + 1)
}
export type Header = {
  name: string
  caption?: string
  captionOffset?: number
  placement?: HeaderPlacement
  rows: readonly (readonly HeaderPin[])[]
  rowNames?: readonly string[]
  rowNamesAt?: "Start" | "End" | "Both"
  rowNamesAcross?: boolean
  stagger?: boolean
  staggerFirst?: boolean
  labelSide?: HeaderSide
  table?: HeaderTable
  ranges?: readonly HeaderRange[]
  orientation: "Horizontal" | "Vertical"
  layout: "individual" | "shared" | "strips" | "matrix"
  positions?: readonly string[]
  rowPitch?: number
  span?: Span
  separate?: boolean
  shroud?: HeaderSide
  unnamed?: readonly string[]
  pitchMm?: number
}

const sameLegend = (a: HeaderPin, b: HeaderPin) =>
  a.label === b.label && a.secondaryLabel === b.secondaryLabel && a.kind === b.kind

function namedAxis(names: readonly string[] | undefined, count: number) {
  return names?.length === count && names.every(name => name.trim()) && new Set(names.map(name => name.trim())).size === count
}

export function validHeaderSpan([start, end]: NonNullable<Header["span"]>, length: number) {
  return Number.isInteger(start) && Number.isInteger(end) && start >= 1 && start <= end && end <= length
}

function printCells(rows: Header["rows"], table: HeaderTable) {
  const { depths } = table
  if (depths && (rows.length !== 1 || depths.length !== rows[0].length ||
    !Array.from(depths).every(d => Number.isFinite(d) && d > 0))) throw new Error("Expected one positive depth per position on a single strip")
  const pins = rows.flatMap((row,i) => row.map((pin,j) => ({ pin, i, j })))
  const byId = new Map(pins.map(entry => [entry.pin.id,entry]))
  const lookup = (id: string) => {
    const item = byId.get(id)
    if (!item) throw new Error("Unknown table contact " + id)
    return item
  }
  for (const [id,text] of Object.entries(table.labels ?? {})) {
    lookup(id)
    if (text !== null && text.split("\n").some(line => !line.trim())) throw new Error("Empty table label")
  }
  const text = (pin: HeaderPin) => table.labels && Object.hasOwn(table.labels,pin.id) ? table.labels[pin.id] : pin.label
  const used = new Set<string>()
  const cell = (ids: readonly string[]) => {
    const group = ids.map(lookup)
    const first = group[0].pin
    const xs = group.map(p => p.i)
    const ys = group.map(p => p.j)
    const i = Math.min(...xs)
    const j = Math.min(...ys)
    const w = Math.max(...xs) - i + 1
    const h = Math.max(...ys) - j + 1
    if (w*h !== ids.length) throw new Error("A table cell must cover a rectangle")
    for (const { pin } of group) {
      if (used.has(pin.id)) throw new Error("Overlapping table cells")
      if (text(pin) !== text(first) || pin.kind !== first.kind || pin.secondaryLabel !== first.secondaryLabel)
        throw new Error("Conflicting table labels")
      used.add(pin.id)
    }
    if (depths && ys.some(y => depths[y] !== depths[j])) throw new Error("A merged cell cannot cross a step")
    return { i,j,w,h,ids,lines: (text(first) ?? "").split("\n"), secondary: first.secondaryLabel }
  }
  const cells = (table.merge ?? []).map(ids => {
    if (ids.length < 2) throw new Error("A merge needs at least two contacts")
    return cell(ids)
  })
  for (const { pin } of pins) if (!used.has(pin.id)) cells.push(cell([pin.id]))
  const dividers = (table.dividers ?? []).map(pair => {
    const [a,b] = pair.map(lookup)
    if (a.i !== b.i || Math.abs(a.j-b.j) !== 1 || cells.some(c => pair.every(id => c.ids.includes(id))))
      throw new Error("A divider must separate adjacent cells along a row")
    return { i: a.i, j: Math.max(a.j,b.j) }
  })
  return { ...table, cells, dividers }
}

export const HEADER_SHROUD = { side: .77, end: 1.51, key: 1.77 } as const

export function headerFootprint({ rows, rowPitch = 1, shroud }: Pick<Header, "rows" | "rowPitch" | "shroud">) {
  const { side, end } = shroud ? HEADER_SHROUD : { side: 0, end: 0 }
  return { across: 1 + (rows.length - 1) * rowPitch + 2 * side, along: rows[0].length + 2 * end }
}

export function validateHeader({ name, rows, rowNames, layout, positions, rowPitch = 1, span, pitchMm, table, ranges, captionOffset, placement, shroud }: Header) {
  if (shroud && rows.length !== 2) throw new Error("A box header has two rows")
  if (captionOffset !== undefined && !Number.isFinite(captionOffset)) throw new Error("Invalid header caption offset")
  if (placement !== undefined && !headerPlacements.includes(placement)) throw new Error("Invalid header placement")
  if (!name.trim()) throw new Error("A header needs a visible name")
  const length = rows[0]?.length
  if (!length || rows.some(row => row.length !== length)) throw new Error(name + " needs a rectangular pin grid")
  if (!Number.isFinite(rowPitch) || rowPitch < 1) throw new Error(name + " has overlapping rows")
  if (pitchMm !== undefined && (!Number.isFinite(pitchMm) || pitchMm <= 0)) throw new Error("Invalid physical pitch")
  if (span && !validHeaderSpan(span, length)) throw new Error(name + " has an invalid label span")
  const occupied = new Set<string>()
  for (const range of ranges ?? []) {
    if (!range.name.trim() || !validHeaderSpan(range.span,length)) throw new Error("Invalid header range")
    for (let j = range.span[0]; j <= range.span[1]; j++) {
      const key = range.side + j
      if (occupied.has(key)) throw new Error("Overlapping header ranges")
      occupied.add(key)
    }
  }
  const ids = new Set<string>()
  for (const row of rows) for (const p of row) {
    if (!p.id.trim() || !p.label.trim() || ids.has(p.id)) throw new Error(name + " needs a distinct ID and a label on every pin")
    ids.add(p.id)
  }
  if ((layout !== "individual" || rowNames) && !namedAxis(rowNames, rows.length))
    throw new Error(name + " needs a distinct name for every row")
  if (!table && layout === "individual" && rows.length > 2) throw new Error(name + " needs labels for its inner rows")
  if (layout === "shared" && rows.some(row => row.some((pin,i) => !sameLegend(pin, rows[0][i]))))
    throw new Error(name + " has different signals at the same position")
  if (layout === "strips" && rows.some(row => row.some(pin => !sameLegend(pin, row[0]))))
    throw new Error(name + " needs a consistent label along each strip")
  if (layout === "matrix" && !namedAxis(positions, length)) throw new Error(name + " needs a distinct name for every position")
  if (positions && layout !== "matrix") throw new Error(name + " needs a matrix for position labels")
  if (table) return printCells(rows, table)
}

export function orientHeader(h: Header, rotation: HeaderRotation, mirror = false): Header {
  const horizontal = rotation === 90 || rotation === 270
  const reverseRows = (rotation === 90 || rotation === 180) !== mirror
  const reversePins = rotation === 90 || rotation === 180
  const last = h.rows[0].length + 1
  const span = ([a,b]: Span): Span => reversePins ? [last-b,last-a] : [a,b]
  const side = (s: HeaderSide) => reverseRows ? s === "Left" ? "Right" : "Left" : s
  const rowNamesAt = h.rowNamesAt ?? "End"
  return {
    ...h,
    placement: h.placement && orientPlacement(h.placement,rotation),
    captionOffset: reversePins && h.captionOffset ? -h.captionOffset : h.captionOffset,
    orientation: horizontal ? "Horizontal" : "Vertical",
    rows: (reverseRows ? h.rows.toReversed() : h.rows).map(row => reversePins ? row.toReversed() : row),
    rowNames: reverseRows ? h.rowNames?.toReversed() : h.rowNames,
    labelSide: h.labelSide && side(h.labelSide),
    shroud: h.shroud && side(h.shroud),
    staggerFirst: !!h.staggerFirst !== (reversePins && last % 2 === 1),
    positions: reversePins ? h.positions?.toReversed() : h.positions,
    span: h.span && span(h.span),
    rowNamesAt: !reversePins || rowNamesAt === "Both" ? rowNamesAt : rowNamesAt === "End" ? "Start" : "End",
    ranges: h.ranges?.map(r => ({ ...r, side: side(r.side), span: span(r.span) })),
    table: h.table && { ...h.table, side: side(h.table.side), depths: reversePins ? h.table.depths?.toReversed() : h.table.depths },
  }
}

export function headerGrid(pins: readonly PinDef[]) {
  const xs = [...new Set(pins.map(p => p.x))].sort((a,b) => a-b)
  const ys = [...new Set(pins.map(p => p.y))].sort((a,b) => a-b)
  const vertical = xs.length < ys.length
  const across = vertical ? xs : ys.toReversed()
  const along = vertical ? ys : xs
  const rows = across.map(value => pins.filter(p => (vertical ? p.x : p.y) === value)
    .sort((a,b) => vertical ? a.y - b.y : a.x - b.x))
  if (!pins.length || rows.some(row => row.length !== along.length || row.some((p,i) => (vertical ? p.y : p.x) !== along[i])))
    throw new Error("Header pins must occupy distinct grid positions")
  return {
    orientation: vertical ? "Vertical" as const : "Horizontal" as const,
    rowPitch: across.length > 1 ? Math.abs(across[1]-across[0]) : 1,
    rows,
  }
}
