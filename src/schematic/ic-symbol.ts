import { ledContent, type LedShape } from "./ic-content"
import type { Rect } from "./geometry"
import type { BodyShape, PartDef, PinDef, PinKind, Side } from "./types"

/** Grid cells. Used by the schematic, the palette, export and Storybook. */
export const IC_STYLE = {
  radius: 0.2, edgeGap: 1, title: 0.44, subtitle: 0.28, lineGap: 0.56, ref: 0.32,
  dot: { inset: 0.8, radius: 0.22 }, header: 3.4, number: 0.29,
} as const

type Frame = Extract<BodyShape, { type: "rect" }>
export type IcLayout = {
  frame: Frame
  /** Retain existing mechanical clearances when extending the artwork up to the contacts. */
  footprint?: Frame
  numbers: Readonly<Record<string, string>>
}

export type IcPin = { id: string; at?: number; number?: number | string } &
  Partial<Omit<PinDef, "id" | "x" | "y" | "side" | "labelAt">>
type Entry = string | IcPin
type Sides = Partial<Record<Side, readonly Entry[]>>
export type FixedIcPin = Omit<IcPin, "at"> & Pick<PinDef, "x" | "y" | "side">

export type IcContent = {
  width: number
  height: number
  captionInside?: boolean
  /** Coordinates in the same grid as the pins. Return ordinary SVG primitives and/or live parts. */
  draw: (area: Rect) => { body?: BodyShape[]; parts?: PartDef[] }
}
export type IcSpec = Sides & {
  title: string
  subtitle?: string
  orientationDot?: boolean
  content?: IcContent | LedShape
  /** Origin of an existing live surface, retained when migrating fixed layouts. */
  contentAt?: { x: number; y: number }
  /** For a pre-existing layout or a package with fixed grid positions. */
  width?: number
  height?: number
  pins?: readonly FixedIcPin[]
  footprint?: Rect
  fields?: readonly ("ref" | "value")[]
}
export type IcSymbol = {
  width: number
  height: number
  body: BodyShape[]
  pins: PinDef[]
  parts: PartDef[]
  ic: IcLayout
}

const inward: Record<Side, Side> = { left: "right", right: "left", top: "bottom", bottom: "top" }
const sides: Side[] = ["left", "right", "top", "bottom"]
const kindOf = (id: string): PinKind => id === "GND" || id === "VSS" ? "gnd" : id === "VCC" || id === "VDD" ? "power" : "digital"
const asPin = (pin: Entry): IcPin => typeof pin === "string" ? { id: pin } : pin
const board = (box: Rect): Frame => ({ type: "rect", ...box, rx: IC_STYLE.radius, fill: "board" })
const even = (n: number) => Math.ceil(n / 2) * 2

function arrange(spec: IcSpec, width: number, height: number): FixedIcPin[] {
  return sides.flatMap((side) => {
    const row = side === "top" || side === "bottom"
    const list = spec[side] ?? []
    // A top or bottom strip uses every other grid point while there is space, then every point.
    const pitch = row && width >= 2 * list.length ? 2 : 1
    const first = Math.floor(((row ? width : height) - pitch * (list.length - 1)) / 2)
    return list.map((item, i) => {
      const { at, ...pin } = asPin(item)
      const slot = at ?? first + i * pitch
      const x = row ? slot : side === "left" ? Math.floor(spec.footprint?.x ?? 1) : width - 1
      const y = row ? (side === "top" ? 0 : height) : slot
      return { ...pin, x, y, side }
    })
  })
}

const text = (x: number, y: number, value: string, size: number, muted = false): BodyShape =>
  ({ type: "text", x, y, text: value, size, muted })

function caption(title: string, subtitle: string | undefined, x: number, y: number, room: number): BodyShape[] {
  const fit = (value: string, size: number) => Math.min(size, room / Math.max(1, value.replace(/\{\w+\}/g, "000000").length * 0.62))
  const gap = title && subtitle ? IC_STYLE.lineGap / 2 : 0
  const lines: BodyShape[] = []
  if (title) lines.push(text(x, y - gap, title, fit(title, IC_STYLE.title)))
  if (subtitle) lines.push(text(x, y + gap, subtitle, fit(subtitle, IC_STYLE.subtitle), true))
  return lines
}

function mark(frame: Rect, pins: readonly PinDef[]): BodyShape {
  const { inset, radius } = IC_STYLE.dot
  // A compact package can already have a name in its top-left corner.
  const clear = (x: number, y: number) => pins.every((p) => {
    const row = p.side === "top" || p.side === "bottom"
    const cx = row ? p.x : p.x + (p.side === "left" ? 1 : -1) * (0.45 + p.label.length * 0.12)
    const cy = row ? p.y + (p.side === "top" ? 0.5 : -0.5) : p.y
    return Math.abs(cx - x) > p.label.length * 0.12 + radius + 0.1 || Math.abs(cy - y) > radius + 0.32
  })
  const choices = [[inset, inset], [inset, 0.4], [0.4, inset], [inset, 1.25], [0.4, 1.25], [1.5, 0.4]]
  const [dx, dy] = choices.find(([x, y]) => clear(frame.x + x, frame.y + y)) ?? choices[0]
  return { type: "circle", cx: frame.x + dx, cy: frame.y + dy, r: radius, fill: "foreground" }
}

/** Terminals fix the edge they sit on. Adjacent free edges expand to leave one
 * grid cell to each corner. A single horizontal strip also centres its housing. */
function packageFrame(pins: readonly PinDef[], base: Rect): Frame {
  const gap = IC_STYLE.edgeGap
  const rows = pins.filter(p => p.side === "top" || p.side === "bottom")
  const columns = pins.filter(p => p.side === "left" || p.side === "right")
  const edge = (side: Side, fallback: number) => {
    const p = pins.find(pin => pin.side === side)
    return p ? (side === "left" || side === "right" ? p.x : p.y) : fallback
  }
  const xs = rows.map(p => p.x)
  const ys = columns.map(p => p.y)
  const first = Math.min(...xs), last = Math.max(...xs)
  let left = edge("left", Math.min(base.x, first - gap))
  let right = edge("right", Math.max(base.x + base.w, last + gap))
  const top = edge("top", Math.min(base.y, Math.min(...ys) - gap))
  const bottom = edge("bottom", Math.max(base.y + base.h, Math.max(...ys) + gap))
  if (rows.length && !columns.length && rows.every(p => p.side === rows[0].side)) {
    const width = Math.max(base.w, last - first + 2 * gap)
    left = (first + last - width) / 2
    right = left + width
  }
  const misplaced = pins.find(p => p.side === "left" || p.side === "right"
    ? p.x !== (p.side === "left" ? left : right) || p.y < top + gap || p.y > bottom - gap
    : p.y !== (p.side === "top" ? top : bottom) || p.x < left + gap || p.x > right - gap)
  if (misplaced) throw new Error("IC pin outside its edge or too close to a corner: " + misplaced.id)
  if (right <= left || bottom <= top) throw new Error("Invalid IC frame dimensions")
  return board({ x: left, y: top, w: right - left, h: bottom - top })
}

/** Start with a name and lists of pins. Fixed pins preserve the order, IDs and coordinates of existing circuits. */
export function icSymbol(spec: IcSpec): IcSymbol {
  const { title, subtitle, footprint } = spec
  const content = spec.content && ("kind" in spec.content ? ledContent(spec.content) : spec.content)
  const columns = Math.max(spec.top?.length ?? 0, spec.bottom?.length ?? 0)
  const rows = Math.max(spec.left?.length ?? 0, spec.right?.length ?? 0)
  const names = (side: Side) => Math.max(0, ...(spec[side] ?? []).map(asPin).map((p) => (p.label ?? p.id).length * 0.24 + 0.8))
  const room = Math.max(title.length * 0.3, (subtitle?.length ?? 0) * 0.19, content?.width ?? 0)
  const width = spec.width ?? even(Math.max(8, (rows ? 4 : 0) + 2 * columns, 2 + 2 * Math.max(names("left"), names("right")) + room))
  const height = spec.height ?? Math.max(6, rows + 3, Math.ceil((content?.height ?? 0) + 3 + (subtitle ? 1 : 0)))
  if (spec.pins && sides.some((side) => spec[side])) throw new Error("Use either fixed pins or lists by side")
  const raw = spec.pins ?? arrange(spec, width, height)
  const ids = new Set<string>(), locations = new Set<string>()
  const numbers: Record<string, string> = Object.create(null)
  const pins: PinDef[] = raw.map(({ number, ...p }) => {
    const loc = p.x + "," + p.y
    if (!p.id || ids.has(p.id) || locations.has(loc)) throw new Error("Duplicate or empty pin " + p.id + " at " + loc)
    if (!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.x > width || p.y < 0 || p.y > height) throw new Error("Invalid pin coordinates for " + p.id)
    ids.add(p.id)
    locations.add(loc)
    const printed = number ?? p.connectorPin
    if (printed !== undefined && printed !== "") numbers[p.id] = String(printed)
    return { ...p, label: p.label ?? p.id, kind: p.kind ?? kindOf(p.id), labelAt: inward[p.side] }
  })
  const frame = packageFrame(pins, footprint ?? chipFootprint(width, height))
  const { y, w, h } = frame
  const body: BodyShape[] = [frame]
  const cx = frame.x + w / 2, cy = y + h / 2
  if (spec.orientationDot) body.push(mark(frame, pins))
  const lines = Number(!!title) + Number(!!subtitle)
  const area = content && {
    x: spec.contentAt?.x ?? cx - content.width / 2,
    y: spec.contentAt?.y ?? cy - (content.height + (content.captionInside ? 0 : lines * 0.65)) / 2,
    w: content.width, h: content.height,
  }
  const drawn = content && area ? content.draw(area) : undefined
  if (drawn?.body) body.push(...drawn.body)
  const titleY = area && !content?.captionInside ? area.y + area.h + 0.48 + (lines - 1) * IC_STYLE.lineGap / 2 : cy
  const margins = pins.reduce((max, p) => Math.abs(p.y - titleY) < (subtitle ? 0.75 : 0.55) && (p.side === "left" || p.side === "right") ? Math.max(max, 0.55 + p.label.length * 0.24) : max, 0.15)
  const available = content?.captionInside ? content.width - 2.6 : w - 2 * margins
  body.push(...caption(title, subtitle, cx, titleY, Math.max(1, available)))
  for (const field of spec.fields ?? ["ref"]) body.push(text(cx, y - 0.3, "{" + field + "}", IC_STYLE.ref, true))
  return { width, height, pins, body, parts: drawn?.parts ?? [], ic: { frame, numbers, ...(footprint && { footprint: board(footprint) }) } }
}

/** Classic half-cell border used for collision geometry in existing documents. */
export function chipFootprint(width: number, height: number): Rect {
  return { x: 1, y: 0.5, w: width - 2, h: height - 1 }
}

type Group = { names: string[]; kind?: PinKind }

/** Package-specific code supplies the groups and the pin metadata, never the drawing. */
export function mcuSymbol(spec: {
  title: string; subtitle: string; width: number
  left: Group[]; right: Group[]
  pin: (name: string, kind?: PinKind) => IcPin
}): IcSymbol {
  const { width, title, subtitle } = spec
  const rules: BodyShape[] = [{ type: "path", d: `M0.6 ${IC_STYLE.header} H${width - 0.6}`, muted: true }]
  const column = (side: "left" | "right") => {
    const x = side === "left" ? 0 : width
    let y = 4
    const pins: FixedIcPin[] = []
    for (const [i, group] of spec[side].entries()) {
      if (i) rules.push({ type: "path", d: `M${x} ${y - 0.5} h${x ? -1.5 : 1.5}`, muted: true })
      for (const name of group.names) {
        const { label = name, kind = "digital", ...meta } = spec.pin(name, group.kind)
        pins.push({ ...meta, label, kind, x, y: y++, side })
      }
      y++
    }
    return pins
  }
  const pins = [...column("left"), ...column("right")]
  const height = Math.max(...pins.map(p => p.y)) + 1
  const symbol = icSymbol({ width, height, pins, title: "", orientationDot: true, footprint: { x: 0, y: 0, w: width, h: height } })
  symbol.body.push(...caption(title, subtitle, width / 2, IC_STYLE.header / 2, width - 2.6), ...rules)
  return symbol
}

/** The LCD/OLED model still owns GLASS and BL. The frame, bezel and legend share a centre. */
export function displaySymbol(width: number, height: number, header: Pick<Sides, "top" | "left">, glassHeight: number, legend: string, lcd = false): IcSymbol {
  const edgeX = lcd ? 0.5 : 0.6, edgeY = lcd ? 1.4 : 0.3
  const bottom = height - (lcd ? 0.5 : edgeY)
  const inset = lcd ? 0.4 : 0.2
  const glassY = lcd ? 3 : 1.7
  const glassWidth = width - (lcd ? 4 : 3.2)
  const symbol = icSymbol({
    width, height, ...header, title: "",
    footprint: { x: edgeX, y: edgeY, w: width - 2 * edgeX, h: bottom - edgeY },
    content: {
      width: glassWidth, height: glassHeight,
      draw({ x, w, h }) {
        const glass = { x, y: glassY, w, h }
        const bezel: BodyShape = { type: "rect", x: x - inset, y: glass.y - inset, w: w + 2 * inset, h: h + 2 * inset, rx: 0.15, fill: "chip" }
        const label = text(x + w / 2, (bottom + glass.y + h + inset) / 2, legend, IC_STYLE.ref, true)
        return { body: [bezel, label], parts: [{ type: "screen", id: "GLASS", label: "Display", ...glass, ...(lcd && { backlight: "BL" }) }] }
      },
    },
  })
  return symbol
}
