import { HEADER_TEXT_CELLS, headerLabelSize, headerTableSections } from "@/components/field/header-legend"
import { boundsOf, LABEL_LINE_HEIGHT, labelKnockout, labelOrigin, MONO_ADVANCE_EM, PIN_LABEL_CELLS, pinLabelPlacement, SECONDARY_LABEL_SCALE, type LabelAnchor } from "@/components/field/pin-label"
import { assemblyHeader, headerNames, seenTurn } from "@/schematic/boards/headers"
import { inFrame, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { boardMarks } from "@/schematic/boards/printing"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { ribbonOn } from "@/schematic/boards/temporary-ribbon"
import { framePoint, objectRect, orientationOf, orientSide, type Direction, type Orientation, type Point, type Rect, type RoutedWire } from "@/schematic/geometry"
import { channelPrint } from "@/schematic/instrument-case"
import { POST_NAME_MM, postLegends } from "@/schematic/jumper"
import { readable } from "@/schematic/part-label"
import { HEADER_FONT_CELLS, HEADER_SHROUD, seenPinName, validateHeader, type HeaderRotation } from "@/schematic/pin-header"
import { getDef } from "@/schematic/registry"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import { turnedBy } from "@/schematic/oriented-box"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { segmentMeetsBox } from "@/components/field/printed-names"

type Line = { text: string; size: number; at: Point; angle: number; anchor: LabelAnchor }
type Name = { text: string; size: number; corners: readonly Point[]; levelAt?: { pin: Point; side: Direction } }
type BoardName = { text: string; size: number; box: Rect }
type NameGroup = { box: Rect; names: readonly BoardName[] }

const plus = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y })
const cornersOf = ({ x, y, w, h }: Rect): Point[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]

const TWO_LINE_FONT_CELLS = 0.38

function nameOf({ text, size, at, angle, anchor }: Line): Name {
  const turn = turnedBy(angle)
  return { text, size, corners: cornersOf(labelKnockout(text, anchor, size, MONO_ADVANCE_EM).solid).map((p) => plus(at, turn(p))) }
}

function levelName(text: string, side: Direction): Name {
  const label = pinLabelPlacement(side)
  return nameOf({ text, size: PIN_LABEL_CELLS, angle: 0, anchor: label.anchor, at: labelOrigin(label, PIN_LABEL_CELLS) })
}

function pinName(def: ComponentDef, part: Extract<Placement, { kind: "Pin" }>): Name {
  const pin = def.pins.find(({ id }) => id === part.bind)!
  const side = part.labelSide === "Left" ? "left" : part.labelSide === "Right" ? "right" : pin.labelAt
  return { ...levelName(pin.label || part.bind, side), levelAt: { pin: { x: pin.x, y: pin.y }, side } }
}

function cornersAt(def: ComponentDef, { text, corners, levelAt }: Name, orientation: Orientation): Point[] {
  if (!levelAt) return corners.map((p) => framePoint(def, orientation, p))
  const pin = framePoint(def, orientation, levelAt.pin)
  return levelName(text, orientSide(levelAt.side, orientation)).corners.map((p) => plus(p, pin))
}

const joined = (names: readonly Name[]): Name => ({ text: names.map(({ text }) => text).join(" "), size: names[0].size, corners: cornersOf(boundsOf(names.flatMap(({ corners }) => corners))) })

function besideNames(def: ComponentDef, part: Extract<Placement, { kind: "PinHeader" }>, printed: ReadonlySet<string>, { rotation, mirror }: Orientation): Name[] {
  const turn = seenTurn(assemblyHeader(def, part), rotation as HeaderRotation, mirror)
  const seconds = new Map(def.pins.map((pin) => [pin.id, pin.secondaryLabel]))
  const branches = new Map<string, Name[]>()
  const names = headerNames(def, { ...part, x: 0, y: 0 }).filter((name) => !printed.has(name.pin)).flatMap(({ pin, text: printedText, size: mm, box }) => {
    const text = seenPinName(printedText, turn, mirror)
    const at = { x: box.x / MM_PER_CELL, y: box.y / MM_PER_CELL }
    const second = seconds.get(pin)
    if (second) return [twoLineName(text, second, turnedBy(-box.angle)(at), box.width / MM_PER_CELL, turnedBy(box.angle))]
    const name = nameOf({ text, size: mm / MM_PER_CELL, angle: box.angle, anchor: "middle", at })
    const fork = branches.get(pin)
    fork?.push(name)
    if (!fork) branches.set(pin, [])
    return fork ? [] : [name]
  })
  return [...names, ...[...branches.values()].filter((fork) => fork.length).map(joined)]
}

function twoLineName(first: string, second: string, at: Point, singleLine: number, turn: (p: Point) => Point): Name {
  const size = headerLabelSize(first, headerLabelSize(second, TWO_LINE_FONT_CELLS, HEADER_TEXT_CELLS / SECONDARY_LABEL_SCALE))
  const length = Math.max(first.length, second.length * SECONDARY_LABEL_SCALE)
  const { solid } = labelKnockout("0", "middle", size, length * MONO_ADVANCE_EM)
  const h = solid.h + LABEL_LINE_HEIGHT * size
  const middle = Math.sign(at.x) * (Math.abs(at.x) - singleLine / 2 + (length * MONO_ADVANCE_EM * size) / 2)
  return { text: `${first} ${second}`, size, corners: cornersOf({ x: middle + solid.x, y: at.y - h / 2, w: solid.w, h }).map(turn) }
}

function tableCellNames(def: ComponentDef, part: Extract<Placement, { kind: "PinHeader" }>, printed: ReadonlySet<string>): Name[] {
  const header = assemblyHeader(def, part)
  const table = validateHeader(header)
  if (!table) return []
  const { rows, rowPitch = 1, orientation, shroud } = header
  const [width, count] = [1 + (rows.length - 1) * rowPitch, rows[0].length]
  const wall = shroud ? HEADER_SHROUD.side : 0
  const upright = turnedBy(orientation === "Horizontal" ? -90 : 0)
  return headerTableSections(table, rows.length, count, width, HEADER_FONT_CELLS).flatMap(({ start, x, lane, cells }) =>
    cells.flatMap((cell) => {
      const lines = (cell.secondary ? [...cell.lines, cell.secondary] : cell.lines).filter(Boolean)
      if (!lines.length || cell.ids.some((id) => printed.has(id))) return []
      const longest = lines.reduce((a, b) => (b.length > a.length ? b : a))
      const { solid } = labelKnockout(longest, "middle", cell.font, MONO_ADVANCE_EM)
      const h = solid.h + (lines.length - 1) * cell.lineHeight
      const centre = { x: x + (x < 0 ? -wall : wall) + (cell.i + cell.w / 2) * lane - width / 2, y: start + cell.j + cell.h / 2 - count / 2 }
      return [{ text: lines.join(" "), size: cell.font, corners: cornersOf({ x: centre.x + solid.x, y: centre.y - h / 2, w: solid.w, h }).map(upright) }]
    }))
}

function linesOf(def: ComponentDef, part: Placement, orientation: Orientation): Line[] {
  switch (part.kind) {
    case "Jumper": {
      const turn = turnedBy(part.angle ?? 0)
      return postLegends(part.pattern, part.postLabels ?? [], 1, (part.postLabelSize ?? POST_NAME_MM) / MM_PER_CELL, part.mirror, part.angle)
        .map(({ text, size, angle, anchor, x, y }) => ({ text, size, anchor, angle: angle + (part.angle ?? 0), at: turn({ x, y }) }))
    }
    case "TemporaryRibbon":
      return ribbonNames(def)
    case "InstrumentCase":
      return channelNames(part, orientation)
    default:
      return []
  }
}

function ribbonNames(def: ComponentDef): Line[] {
  const pins = def.pins.filter((pin) => pin.connector === "P15")
  const ribbon = ribbonOn(pins)
  return pins.toSorted((a, b) => a.connectorPin! - b.connectorPin!).map((pin, i) => {
    const { x, y, size = PIN_LABEL_CELLS } = ribbon.lines[i]
    return { text: pin.label, size, angle: 0, anchor: "middle", at: { x: x - ribbon.x, y: y - ribbon.y } }
  })
}

function channelNames({ width, height, channels = [], mirror }: Extract<Placement, { kind: "InstrumentCase" }>, { rotation }: Orientation): Line[] {
  const { size, names } = channelPrint(width, height, channels)
  return names.map(({ text, x, y }) => ({ text, size: size / MM_PER_CELL, angle: readable(rotation), anchor: "middle", at: { x: (mirror ? -x : x) / MM_PER_CELL, y: y / MM_PER_CELL } }))
}

function groupsOf(def: ComponentDef, layout: BoardLayout, orientation: Orientation): Name[][] {
  const frame = { x: layout.frame?.x ?? 0, y: layout.frame?.y ?? 0 }
  const marks = boardMarks(layout.print).filter((mark) => mark.role === "contact")
  const printed = new Set(marks.flatMap((mark) => mark.pins))
  const inCells = (x: number, y: number): Point => ({ x: x / MM_PER_CELL, y: y / MM_PER_CELL })
  const beside = inFrame(layout).map((part) => {
    if (part.kind === "Pin") return [pinName(def, part)]
    const names = [...linesOf(def, part, orientation).map(nameOf), ...(part.kind === "PinHeader" ? [...besideNames(def, part, printed, orientation), ...tableCellNames(def, part, printed)] : [])]
    return names.map((name) => ({ ...name, corners: name.corners.map((p) => plus(p, inCells(part.x, part.y))) }))
  })
  const onSilk = marks.map(({ x, y, angle = 0, scale = 1, texts }) => texts.map(({ text, size, anchor = "middle", ...at }) => nameOf({
    text, size: (size * scale) / MM_PER_CELL, angle, anchor,
    at: plus(inCells(x - frame.x, y - frame.y), turnedBy(angle)(inCells(at.x * scale, at.y * scale))),
  })))
  return [...beside, ...onSilk].filter((names) => names.length)
}

const placed = new WeakMap<ComponentDef, Map<string, readonly NameGroup[]>>()

export function boardNames(def: ComponentDef, orientation: Orientation): readonly NameGroup[] {
  const byOrientation = placed.get(def) ?? new Map<string, readonly NameGroup[]>()
  placed.set(def, byOrientation)
  const key = `${orientation.rotation}|${orientation.mirror}`
  const cached = byOrientation.get(key)
  if (cached) return cached
  const layout = boardLayoutOf(def)
  const groups = (layout ? groupsOf(def, layout, orientation) : []).map((group) => {
    const names = group.map((name) => ({ text: name.text, size: name.size, box: boundsOf(cornersAt(def, name, orientation)) }))
    return { names, box: boundsOf(names.flatMap(({ box }) => cornersOf(box))) }
  })
  byOrientation.set(key, groups)
  return groups
}

export type NameVeil = { axis: "x" | "y"; box: Rect; fade: number }
export type NameVeils = ReadonlyMap<string, readonly NameVeil[]>

const FADE_EM = 0.5
const NO_VEILS: NameVeils = new Map()

const onField = (object: PlacedObject, box: Rect, grid: number): Rect => ({ x: object.x + box.x * grid, y: object.y + box.y * grid, w: box.w * grid, h: box.h * grid })
const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const veilOver = (box: Rect, axis: "x" | "y", fade: number): NameVeil =>
  ({ axis, fade, box: axis === "x" ? { ...box, x: box.x - fade, w: box.w + 2 * fade } : { ...box, y: box.y - fade, h: box.h + 2 * fade } })

export function veilsOverNames(objects: readonly PlacedObject[], routes: readonly RoutedWire[], grid: number): NameVeils {
  const boards = objects.flatMap((object) => {
    const def = getDef(object.def)
    const groups = def ? boardNames(def, orientationOf(object)) : []
    return groups.length ? [{ object, groups: groups.map((group) => ({ names: group.names, box: onField(object, group.box, grid) })) }] : []
  })
  if (!boards.length || !routes.length) return NO_VEILS
  const rects = new Map(objects.map((object) => [object, objectRect(object, grid)]))
  const hidden = (object: PlacedObject, box: Rect) => objects.some((other) => other !== object && meet(rects.get(other)!, box))
  const veils = new Map<string, NameVeil[]>()
  for (const { id, pts } of routes) {
    const found = new Map<string, NameVeil>()
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]]
      const axis = Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? "x" : "y"
      for (const { object, groups } of boards)
        for (const group of groups) {
          if (!segmentMeetsBox(p, q, group.box)) continue
          for (const name of group.names) {
            const box = onField(object, name.box, grid)
            if (segmentMeetsBox(p, q, box) && !hidden(object, box)) found.set(`${axis}|${box.x}|${box.y}`, veilOver(box, axis, FADE_EM * name.size * grid))
          }
        }
    }
    if (found.size) veils.set(id, [...found.values()])
  }
  return veils
}

export const UNDER_NAME = 0.2

export function veilStops({ axis, box, fade }: NameVeil): readonly (readonly [offset: number, kept: number])[] {
  const edge = fade / (axis === "x" ? box.w : box.h)
  return [[0, 1], [edge, UNDER_NAME], [1 - edge, UNDER_NAME], [1, 1]]
}
