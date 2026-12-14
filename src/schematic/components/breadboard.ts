import { DOCS } from "../datasheets/docs"
import { BreadboardIcon } from "../icons"
import { Artwork } from "../pcb-art"
import type { BareBoardCard, BodyShape, ComponentDef, ModelElement, NoDatasheet, PinDef, PropField } from "../types"

/**
 * Solderless breadboards, drawn at their real pitch: one cell of the field is 0.1" (2.54 mm), one
 * hole to the next. Ten rows of `columns` columns, A–E over the channel and F–J under it: the five
 * holes of a column on one side of the channel are one strip, one conductor, and the channel is
 * 0.3" wide, so that a DIP straddles it with its rows on E and F. With power rails, a pair runs
 * along each long side, + towards the strips and − outside, as the MB-102 of most kits has them:
 * holes in groups of five with a column's gap between groups, from the second column on, and each
 * rail one conductor end to end. That spacing gives the sizes the palette offers their usual
 * counts: 63 columns with rails are 830 tie points, 30 are 400, and 17 without rails 170.
 *
 * Parts stand on a breadboard (`underlay`): a pin that lands on a hole is in it, and the strips
 * and rails join what is in them (SHORT elements: no resistance, no capacity of their own). Any
 * length from MIN_COLUMNS to MAX_COLUMNS is a part of its own, made the first time a document
 * wants it: "breadboard-40" has 40 columns and rails, "breadboard-40-no-rails" none. The inspector's
 * size settings swap one for another, hole A1 kept where it is.
 */

export type BreadboardSize = { columns: number; rails: boolean }

export const MIN_COLUMNS = 6
export const MAX_COLUMNS = 100

/** The sizes the palette offers, as kits sell them: what the size setting names. */
export const BREADBOARD_PRESETS = {
  half: { columns: 30, rails: true },
  full: { columns: 63, rails: true },
  mini: { columns: 17, rails: false },
} as const satisfies Record<string, BreadboardSize>

type Preset = keyof typeof BREADBOARD_PRESETS

const PRESET_NAMES: Record<Preset, string> = { half: "Half", full: "Full", mini: "Mini" }

/** The parts the boxes go by, for search. */
const PRESET_KEYWORDS: Record<Preset, string[]> = {
  half: ["half size", "half+", "BB400", "400 tie points"],
  full: ["full size", "MB-102", "MB102", "BB830", "830 tie points"],
  mini: ["mini", "SYB-170", "170 tie points"],
}

const ROWS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] as const

/** Holes in one group of a rail, and the gap after it, in columns. */
const RAIL_GROUP = 5
const RAIL_STEP = RAIL_GROUP + 1
/** The first column a rail has a hole over. */
const RAIL_FROM = 2

const presetOf = ({ columns, rails }: BreadboardSize): Preset | undefined =>
  (Object.keys(BREADBOARD_PRESETS) as Preset[]).find((p) => BREADBOARD_PRESETS[p].columns === columns && BREADBOARD_PRESETS[p].rails === rails)

export const breadboardId = ({ columns, rails }: BreadboardSize) => `breadboard-${columns}${rails ? "" : "-no-rails"}`

const ID = /^breadboard-([1-9]\d*)(-no-rails)?$/

/** The size an id names, or nothing for an id that is no breadboard (or one too short or too long). */
export function breadboardSize(id: string): BreadboardSize | undefined {
  const m = ID.exec(id)
  if (!m) return undefined
  const columns = Number(m[1])
  return columns >= MIN_COLUMNS && columns <= MAX_COLUMNS ? { columns, rails: !m[2] } : undefined
}

/** The columns a rail has holes over: whole groups of five, a column's gap after each, from RAIL_FROM. */
export function railColumns(columns: number): number[] {
  const out: number[] = []
  for (let first = RAIL_FROM; first + RAIL_GROUP - 1 <= columns; first += RAIL_STEP) for (let c = first; c < first + RAIL_GROUP; c++) out.push(c)
  return out
}

export const tiePoints = ({ columns, rails }: BreadboardSize) => columns * ROWS.length + (rails ? 4 * railColumns(columns).length : 0)

// --- geometry, in cells: a cell is one 0.1" pitch -------------------------------

/** Column 1's holes stand two cells in from the left edge, the row letters between. */
const columnX = (column: number) => column + 1
/** Row A two cells down from the top edge, or five with rails (two rail rows and the numbers between). */
const rowA = (rails: boolean) => (rails ? 5 : 2)
/** Rows A–E, then the channel (two rows of the grid without holes: E to F is 0.3"), then F–J. */
const rowY = (row: number, rails: boolean) => rowA(rails) + row + (row >= 5 ? 2 : 0)
const widthOf = (columns: number) => columns + 3
const heightOf = (rails: boolean) => rowY(9, rails) + rowA(rails)

/** The rails top to bottom: the outer row is −, the inner + (towards the strips), on both sides. */
type Rail = { id: "T-" | "T+" | "B+" | "B-"; sign: "+" | "−"; y: (rails: boolean) => number; name: string }
const RAILS: readonly Rail[] = [
  { id: "T-", sign: "−", y: () => 1, name: "top − rail" },
  { id: "T+", sign: "+", y: () => 2, name: "top + rail" },
  { id: "B+", sign: "+", y: (rails) => heightOf(rails) - 2, name: "bottom + rail" },
  { id: "B-", sign: "−", y: (rails) => heightOf(rails) - 1, name: "bottom − rail" },
]

/** Half the width of a strip's outline around its holes. */
const STRIP = 0.42
const LETTER = { size: 0.5, muted: true }
const NUMBER = { size: 0.42, muted: true }
const SIGN = { size: 0.6, muted: true }

function pinsOf({ columns, rails }: BreadboardSize): PinDef[] {
  const pins: PinDef[] = []
  for (let c = 1; c <= columns; c++) {
    ROWS.forEach((row, r) => {
      const upper = r < 5
      pins.push({
        id: `${row}${c}`,
        label: `${row}${c}`,
        x: columnX(c),
        y: rowY(r, rails),
        side: upper ? "top" : "bottom",
        labelAt: upper ? "top" : "bottom",
        kind: "digital",
        note: `Strip ${upper ? "A–E" : "F–J"} of column ${c}`,
        printed: true,
      })
    })
  }
  if (rails)
    for (const rail of RAILS)
      for (const c of railColumns(columns))
        pins.push({
          id: `${rail.id}${c}`,
          label: `${rail.id[0]}${rail.sign}${c}`,
          x: columnX(c),
          y: rail.y(rails),
          side: rail.id[0] === "T" ? "top" : "bottom",
          labelAt: rail.id[0] === "T" ? "top" : "bottom",
          kind: rail.sign === "+" ? "power" : "gnd",
          note: `The ${rail.name}, one conductor end to end`,
          printed: true,
        })
  return pins
}

function modelOf({ columns, rails }: BreadboardSize): ModelElement[] {
  const model: ModelElement[] = []
  for (let c = 1; c <= columns; c++) {
    model.push({ kind: "SHORT", nodes: ROWS.slice(0, 5).map((row) => `${row}${c}`), label: `Strip A–E ${c}` })
    model.push({ kind: "SHORT", nodes: ROWS.slice(5).map((row) => `${row}${c}`), label: `Strip F–J ${c}` })
  }
  if (rails) {
    const holes = railColumns(columns)
    for (const rail of RAILS) if (holes.length) model.push({ kind: "SHORT", nodes: holes.map((c) => `${rail.id}${c}`), label: rail.name[0].toUpperCase() + rail.name.slice(1) })
  }
  return model
}

/** Which column numbers are printed: the first, every fifth, and the last. */
const numbered = (columns: number) => [...new Set([1, ...Array.from({ length: Math.floor(columns / 5) }, (_, i) => (i + 1) * 5), columns])]

function drawing({ columns, rails }: BreadboardSize): BodyShape[] {
  const width = widthOf(columns)
  const height = heightOf(rails)
  const art = new Artwork({ originX: 0, originY: 0, cellsPerMm: 1 })
  // Each strip outlined around its five holes, so that what is joined shows.
  for (let c = 1; c <= columns; c++)
    for (const first of [0, 5]) art.rect("zone", columnX(c) - STRIP, rowY(first, rails) - STRIP, columnX(c) + STRIP, rowY(first + 4, rails) + STRIP, STRIP)
  // The channel, a groove the length of the board.
  const channel = (rowY(4, rails) + rowY(5, rails)) / 2
  art.rect("zone", 0.6, channel - 0.35, width - 0.6, channel + 0.35, 0.2)
  if (rails) {
    const holes = railColumns(columns)
    for (const rail of RAILS) {
      const y = rail.y(rails)
      if (holes.length) art.rect("zone", columnX(holes[0]) - STRIP, y - STRIP, columnX(holes[holes.length - 1]) + STRIP, y + STRIP, STRIP)
      art.text(rail.sign, 1, y, SIGN).text(rail.sign, width - 1, y, SIGN)
    }
  }
  const names = art.grouped()
  ROWS.forEach((row, r) => names.text(row, 1, rowY(r, rails), LETTER).text(row, width - 1, rowY(r, rails), LETTER))
  const above = rowY(0, rails) - (rails ? 1.5 : 1)
  const below = rowY(9, rails) + (rails ? 1.5 : 1)
  const numbers = art.grouped()
  for (const c of numbered(columns)) numbers.text(String(c), columnX(c), above, NUMBER).text(String(c), columnX(c), below, NUMBER)
  const plate: BodyShape = { type: "rect", x: 0, y: 0, w: width, h: height, rx: 0.4, fill: "board" }
  return [plate, ...art.shapes()]
}

const RAIL_OPTIONS = [
  { value: "both", label: "Both sides" },
  { value: "none", label: "None" },
]

function fieldsOf(size: BreadboardSize, preset: Preset | undefined): PropField[] {
  const sizes = (Object.keys(BREADBOARD_PRESETS) as Preset[]).map((p) => ({ value: p, label: `${PRESET_NAMES[p]} · ${tiePoints(BREADBOARD_PRESETS[p])} tie points` }))
  return [
    { key: "size", label: "Size", type: "select", options: preset ? sizes : [...sizes, { value: "custom", label: `Custom · ${tiePoints(size)} tie points` }] },
    { key: "columns", label: "Columns", type: "range", min: MIN_COLUMNS, max: MAX_COLUMNS, step: 1, entry: true, marks: [17, 30, 63] },
    { key: "rails", label: "Power rails", type: "select", options: RAIL_OPTIONS },
  ]
}

const clampColumns = (n: number, fallback: number) => (Number.isFinite(n) ? Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.round(n))) : fallback)

/** The breadboard a change to the size settings makes of `size`: a size by name, or the columns and rails as set. */
function resizedTo(size: BreadboardSize, change: Record<string, string>): string {
  const named = change.size !== undefined && Object.hasOwn(BREADBOARD_PRESETS, change.size) ? BREADBOARD_PRESETS[change.size as Preset] : undefined
  if (named) return breadboardId(named)
  const columns = change.columns !== undefined ? clampColumns(Number(change.columns), size.columns) : size.columns
  const rails = change.rails !== undefined ? change.rails !== "none" : size.rails
  return breadboardId({ columns, rails })
}

const PITCH = '2.54 mm (0.1")'

function cardOf(size: BreadboardSize): BareBoardCard {
  const holes = railColumns(size.columns).length
  return {
    photo: "breadboard.webp",
    summary: `${tiePoints(size)} tie points`,
    tags: size.rails ? ["rails"] : ["no rails"],
    facts: [
      ["Tie points", String(tiePoints(size))],
      ["Strips", `${size.columns * 2} of 5 holes`],
      ["Rails", size.rails ? `4 of ${holes} holes` : "none"],
      ["Pitch", PITCH],
      ["Channel", '0.3", for a DIP'],
    ],
  }
}

const RECORD: NoDatasheet = {
  basis: "generic",
  none: "A generic part: many makers build this layout. Its strips and rails follow BusBoard's BB830: 63 columns of two five-hole strips, four rails of 50 holes.",
  sources: [DOCS["busboard-bb830"]],
  modelled: [
    { what: "Five holes per strip joined", test: "tests/sim/breadboard.test.ts" },
    { what: "Rails joined end to end", test: "tests/sim/breadboard.test.ts" },
    { what: "Parts plug in by pin", test: "tests/sim/breadboard.test.ts" },
    { what: "Any length, rails or none", test: "tests/sim/breadboard.test.ts" },
    { what: "Jumpers join only their ends", test: "tests/sim/breadboard.test.ts" },
  ],
  notModelled: [{ what: "No contact resistance" }, { what: "No capacitance between strips" }, { what: "No current limit of strips" }, { what: "No split rails" }],
}

/** The breadboard of a size: its holes, strips and rails, drawn to scale. */
export function breadboardDef(size: BreadboardSize): ComponentDef {
  const preset = presetOf(size)
  const tie = tiePoints(size)
  return {
    id: breadboardId(size),
    name: preset ? `${PRESET_NAMES[preset]} breadboard` : `${size.columns}-column breadboard`,
    description: `Solderless, ${tie} tie points`,
    keywords: ["breadboard", "solderless", "protoboard", "prototyping board", "tie points", String(tie), ...(preset ? PRESET_KEYWORDS[preset] : [])],
    category: "boards",
    icon: BreadboardIcon,
    prefix: "BB",
    width: widthOf(size.columns),
    height: heightOf(size.rails),
    body: drawing(size),
    pins: pinsOf(size),
    parts: [],
    model: modelOf(size),
    hideIdle: true,
    pinsAreSockets: true,
    underlay: true,
    jumpers: true,
    defaults: { size: preset ?? "custom", columns: String(size.columns), rails: size.rails ? "both" : "none" },
    fields: fieldsOf(size, preset),
    resize: { keys: ["size", "columns", "rails"], to: (change) => resizedTo(size, change) },
    board: cardOf(size),
    info: {
      Pitch: PITCH,
      Strips: "Five holes, one conductor",
      Channel: '0.3", a DIP straddles it',
      Rails: size.rails ? "Groups of five, one conductor" : "None",
    },
    datasheet: RECORD,
  }
}

/** This file's parts, in palette order: the catalogue loads them from here. The half size first: a click on the palette's row places it. */
export const defs: ComponentDef[] = (["half", "full", "mini"] as const).map((p) => breadboardDef(BREADBOARD_PRESETS[p]))

/** A breadboard of any other length, by its id (MADE_TO_MEASURE). */
export function made(id: string): ComponentDef | undefined {
  const size = breadboardSize(id)
  return size && breadboardId(size) === id ? breadboardDef(size) : undefined
}
