import { readingFlip, type BoardView } from "./part-label.ts"
import type { PinDef } from "./types"

export const HEADER_LANE_CELLS = 1.8
export const HEADER_FONT_CELLS = .59
export const HEADER_PIN_GAP = .27
export const HEADER_TABLE_GAP = .18
const textInset = .19
export const HEADER_TEXT_CELLS = HEADER_LANE_CELLS - 2 * textInset
const monoAdvanceEm = .6

export type HeaderPin = Pick<PinDef, "id" | "label" | "secondaryLabel" | "connectorPin" | "signal" | "mcu" | "fn"> & {
  branches?: readonly [string, string]
  kind: PinDef["kind"] | "key"
}
export type HeaderRotation = 0 | 90 | 180 | 270
export const headerPlacements = ["Bracket","Side","Start","End"] as const
export type HeaderPlacement = typeof headerPlacements[number]

export function orientPlacement(placement: HeaderPlacement, rotation: HeaderRotation): HeaderPlacement {
  if (rotation !== 90 && rotation !== 180) return placement
  return placement === "Start" ? "End" : placement === "End" ? "Start" : placement
}

export function headerNameAngle(placement: HeaderPlacement | "Printed", orientation: Header["orientation"], view: BoardView = {}) {
  const across = orientation === "Horizontal" ? 90 : 0
  const beside = placement === "Bracket" || placement === "Side"
  const printed = placement === "Side" && !across ? -90 : (beside ? 90 : 0) - across
  return printed + readingFlip(printed, view)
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
  nameSize?: number
  parallelNames?: true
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

function printCells(rows: Header["rows"], table: HeaderTable, nameSize?: number) {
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
  if (nameSize && (table.frame !== "Open" || table.depths || rows.length !== 1 || rows[0].some(pin => pin.secondaryLabel || text(pin)?.includes("\n"))))
    throw new Error("Fixed table names need one open strip with single lines and automatic depths")
  const depths = nameSize ? rows[0].map(pin => printedLength(text(pin) ?? " ",nameSize)) : table.depths
  if (depths && (rows.length !== 1 || depths.length !== rows[0].length ||
    !Array.from(depths).every(d => Number.isFinite(d) && d > 0))) throw new Error("Expected one positive depth per position on a single strip")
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
    return { i,j,w,h,ids,lines: (text(first) ?? "").split("\n"), secondary: first.secondaryLabel,nameSize }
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
  return { ...table, depths, cells, dividers }
}

export const HEADER_SHROUD = { side: .77, end: 1.51, key: 1.77 } as const

export function headerFootprint({ rows, rowPitch = 1, shroud }: Pick<Header, "rows" | "rowPitch" | "shroud">) {
  const { side, end } = shroud ? HEADER_SHROUD : { side: 0, end: 0 }
  return { across: 1 + (rows.length - 1) * rowPitch + 2 * side, along: rows[0].length + 2 * end }
}

type PrintedCell = ReturnType<typeof printCells>["cells"][number]

export function headerLabelSize(label: string, font: number, room = HEADER_TEXT_CELLS) {
  const width = label.length * monoAdvanceEm
  if (width * font <= room) return font
  const limit = room / width
  return Math.floor(limit * 100) / 100 || limit
}

export const headerPinGap = (header: Header) => header.parallelNames ? HEADER_TABLE_GAP : HEADER_PIN_GAP

export const headerNameFont = ({ nameSize }: Pick<Header,"nameSize">, name: string) => nameSize ?? headerLabelSize(name,HEADER_FONT_CELLS)

export function fitHeaderCell(cell: PrintedCell, font: number, lane: number) {
  if (cell.nameSize) return { ...cell, font: cell.nameSize, secondaryFont: cell.nameSize, lineHeight: cell.nameSize * 1.05 }
  const room = lane * cell.w - 2 * Math.min(textInset, lane * 0.12)
  const lines = cell.lines.length + (cell.secondary ? 1 : 0)
  const size = Math.min(font, (cell.lines.length > 1 ? .76 : .88) * cell.h / lines)
  const primary = Math.min(...cell.lines.map(line => headerLabelSize(line,size,room)))
  const secondaryFont = headerLabelSize(cell.secondary ?? "",size * 0.85,room)
  return { ...cell, font: primary, secondaryFont, lineHeight: size * 1.05 }
}

const printedLength = (text: string, font: number) => text.length * monoAdvanceEm * font

function tableReach(table: ReturnType<typeof printCells>, rows: number) {
  const before = table.side === "Left"
  return Math.max(...table.cells.map(cell => {
    const lane = table.depths?.[cell.j] ?? HEADER_LANE_CELLS
    const fitted = fitHeaderCell(cell,HEADER_FONT_CELLS,lane)
    const text = Math.max(printedLength(cell.secondary ?? "",fitted.secondaryFont),...cell.lines.map(line => printedLength(line,fitted.font)))
    const centre = lane * (before ? rows - cell.i - cell.w/2 : cell.i + cell.w/2)
    return HEADER_TABLE_GAP + (table.frame === "Open" ? centre + text/2 : lane*rows)
  }))
}

const FORK = { gap: .08, arm: .14, root: .12, spread: .27, font: .413 }

export function branchedNames(header: Header, pin: HeaderPin) {
  if (!pin.branches) return
  const from = printedLength(pin.label ?? "",headerNameFont(header,pin.label ?? "")) + FORK.gap
  const start = from + FORK.arm + FORK.gap
  const names = pin.branches.map((text,i) => ({ text, start, across: i ? FORK.spread : -FORK.spread }))
  return { fork: { from, to: from + FORK.arm, root: FORK.root, spread: FORK.spread }, names, font: FORK.font,
    reach: start + Math.max(...pin.branches.map(text => printedLength(text,FORK.font))) }
}

export function headerNameReach(header: Header, side: HeaderSide): number | null {
  const table = validateHeader(header)
  const edge = .5 + (header.shroud ? HEADER_SHROUD.side : 0)
  if (table) return table.side === side ? edge + tableReach(table,header.rows.length) : null
  if (header.layout === "strips") return null
  const last = header.rows.length - 1
  const bothSides = header.layout === "individual" && last > 0
  if (!bothSides && side !== (header.labelSide ?? "Right")) return null
  const row = header.rows[side === "Left" ? 0 : last]
  const names = row.flatMap((pin,j) => header.unnamed?.includes(pin.id) ? [] : header.positions?.[j] ?? pin.label)
  const branches = row.flatMap(pin => branchedNames(header,pin)?.reach ?? [])
  if (!names.length && !branches.length) return null
  if (header.parallelNames) return edge + headerPinGap(header) + Math.max(...names.map(name => headerNameFont(header,name)))
  return edge + HEADER_PIN_GAP + Math.max(...names.map(name => printedLength(name,headerNameFont(header,name))),...branches)
}

export function validateHeader({ name, rows, rowNames, layout, positions, rowPitch = 1, span, pitchMm, table, ranges, captionOffset, placement, shroud, nameSize, parallelNames }: Header) {
  if (parallelNames && (table || rows.length !== 1 || layout !== "individual" || rows[0].some(pin => pin.branches || pin.secondaryLabel))) throw Error("Parallel names need one strip with single labels")
  if (nameSize !== undefined && (!Number.isFinite(nameSize) || nameSize <= 0 || nameSize > .6)) throw new Error("Invalid header name size")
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
  const branched = rows.flat().filter(pin => pin.branches)
  if (branched.length && (table || layout !== "individual")) throw new Error(name + " needs separate names to branch from")
  if (branched.some(pin => pin.branches!.length !== 2 || pin.branches!.some(text => !text.trim()))) throw new Error(name + " needs two names on every branch")
  if (!table && layout === "individual" && rows.length > 2) throw new Error(name + " needs labels for its inner rows")
  if (layout === "shared" && rows.some(row => row.some((pin,i) => !sameLegend(pin, rows[0][i]))))
    throw new Error(name + " has different signals at the same position")
  if (layout === "strips" && rows.some(row => row.some(pin => !sameLegend(pin, row[0]))))
    throw new Error(name + " needs a consistent label along each strip")
  if (layout === "matrix" && !namedAxis(positions, length)) throw new Error(name + " needs a distinct name for every position")
  if (positions && layout !== "matrix") throw new Error(name + " needs a matrix for position labels")
  if (table) return printCells(rows, table, nameSize)
}

const opposite: Record<string,string> = { "←": "→", "→": "←" }
const namesCrossPads = (rotation: HeaderRotation, mirror: boolean) => (rotation === 90 || rotation === 180) !== mirror

export function seenPinName(name: string, rotation: HeaderRotation, mirror: boolean) {
  if (!namesCrossPads(rotation,mirror)) return name
  const [,first,words,last] = /^([←→]?)(.*?)([←→]?)$/su.exec(name)!
  return (opposite[last] ?? "")+words+(opposite[first] ?? "")
}

export function orientHeader(h: Header, rotation: HeaderRotation, mirror = false): Header {
  const horizontal = rotation === 90 || rotation === 270
  const reverseRows = namesCrossPads(rotation,mirror)
  const reversePins = rotation === 90 || rotation === 180
  const last = h.rows[0].length + 1
  const span = ([a,b]: Span): Span => reversePins ? [last-b,last-a] : [a,b]
  const side = (s: HeaderSide) => reverseRows ? s === "Left" ? "Right" : "Left" : s
  const seen = (pin: HeaderPin) => {
    const label = seenPinName(pin.label,rotation,mirror)
    return label === pin.label ? pin : { ...pin, label }
  }
  const rowNamesAt = h.rowNamesAt ?? "End"
  return {
    ...h,
    placement: h.placement && orientPlacement(h.placement,rotation),
    captionOffset: reversePins && h.captionOffset ? -h.captionOffset : h.captionOffset,
    orientation: horizontal ? "Horizontal" : "Vertical",
    rows: (reverseRows ? h.rows.toReversed() : h.rows).map(row => (reversePins ? row.toReversed() : row).map(seen)),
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
