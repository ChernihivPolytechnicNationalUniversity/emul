import type { scopePalette } from "@/components/scope/screen"
import { inkColour } from "@/components/scope/phosphor"
import { paneScale, ticks, trace, UNITS, valueAt, writer, type Range, type Unit } from "./curve-math"
import type { Curve } from "./graph-store"

export type Palette = ReturnType<typeof scopePalette>

/** A curve on the plot. `name` stands at its end. */
export type Line = { id: string; name: string; unit: Unit; color: string; curve: Curve }

/** The curves of one unit, on one scale. */
export type Pane = { unit: Unit; lines: Line[]; top: number; bottom: number; scale: Range; ticks: { y: number; text: string }[] }

/** Where all of the plot lies, in CSS pixels, and the instants its sides stand for. */
export type Layout = { width: number; height: number; left: number; right: number; from: number; to: number; panes: Pane[]; times: { x: number; text: string }[]; named: boolean }

export const FONT = "11px ui-monospace, monospace"
/** Above the panes the cursors' flags, below them the times, between them a gap. */
const HEAD = 16
const FOOT = 20
const GAP = 12
/** The least between two gridlines. */
const ROW = 20
const COLUMN = 90
/** A line's name stands at its end in a plot at least this wide, with no more than so many lines in a pane. */
const NAMES_FROM = 560
const NAMES = 4
const NAME_WIDTH = 132
const KEY = 14
const LINE = 13

export const xAt = (l: Layout, t: number) => l.left + ((t - l.from) / (l.to - l.from)) * (l.right - l.left)
export const timeAt = (l: Layout, x: number) => l.from + ((x - l.left) / (l.right - l.left)) * (l.to - l.from)
const yAt = ({ scale, top: above, bottom }: Pane, v: number) => bottom - ((v - scale.lo) / (scale.hi - scale.lo)) * (bottom - above)

/** A curve's colour on the panel: darker on a light one, where a bright line would be lost. */
export const lineInk = (color: string, paper: boolean) => `#${inkColour(color, paper).toString(16).padStart(6, "0")}`

/** Lay out the lines from `from` to `to` in a plot this big. `measure`: a text's width in FONT. */
export function layOut(measure: (text: string) => number, width: number, height: number, lines: readonly Line[], from: number, to: number): Layout {
  const units = UNITS.filter((u) => lines.some((l) => l.unit === u))
  const each = Math.max(1, (height - HEAD - FOOT - GAP * (units.length - 1)) / Math.max(1, units.length))
  const panes = units.map((unit, i): Pane => {
    const own = lines.filter((l) => l.unit === unit)
    const pane: Pane = {
      unit,
      lines: own,
      top: HEAD + i * (each + GAP),
      bottom: HEAD + i * (each + GAP) + each,
      scale: paneScale(own.map((l) => l.curve), from, to, unit),
      ticks: [],
    }
    const { step, at } = ticks(pane.scale, Math.floor(each / ROW))
    const write = writer(step, Math.max(step, ...at.map(Math.abs)), unit)
    pane.ticks = at.map((v) => ({ y: yAt(pane, v), text: write(v) }))
    return pane
  })
  const left = Math.ceil(Math.max(0, ...panes.flatMap((p) => p.ticks.map((t) => measure(t.text))))) + 14
  const named = width >= NAMES_FROM && lines.length > 1 && panes.every((p) => p.lines.length <= NAMES)
  const right = width - (named ? KEY + 14 + Math.ceil(Math.min(NAME_WIDTH, Math.max(...lines.map((l) => measure(l.name))))) : 10)
  const layout: Layout = { width, height, left, right: Math.max(left + 1, right), from, to, panes, times: [], named }
  const across = layout.right - left
  let column = COLUMN
  let { step, at } = ticks({ lo: from, hi: to }, Math.floor(across / column))
  let write = writer(step, Math.max(Math.abs(from), Math.abs(to)), "s")
  // Far in, the times grow long: fewer of them.
  const need = measure(write(to)) + 20
  if (need > column) {
    column = need
    ;({ step, at } = ticks({ lo: from, hi: to }, Math.floor(across / column)))
    write = writer(step, Math.max(Math.abs(from), Math.abs(to)), "s")
  }
  layout.times = at.map((t) => ({ x: xAt(layout, t), text: write(t) }))
  return layout
}

const hairline = (ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) => {
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
}
/** A hairline's middle, so that it fills one row of pixels. */
const crisp = (at: number) => Math.round(at) + 0.5

/** The text with its end cut off to fit. */
function fitted(measure: (text: string) => number, text: string, room: number): string {
  if (measure(text) <= room) return text
  let n = text.length
  while (n > 1 && measure(text.slice(0, n) + "…") > room) n--
  return text.slice(0, n) + "…"
}

/** The grid, the scales and the curves. */
export function paintCurves(ctx: CanvasRenderingContext2D, l: Layout, palette: Palette) {
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, l.width, l.height)
  ctx.font = FONT
  ctx.lineWidth = 1
  const measure = (text: string) => ctx.measureText(text).width
  for (const pane of l.panes) {
    ctx.strokeStyle = palette.grid
    ctx.beginPath()
    for (const { y } of pane.ticks) hairline(ctx, l.left, crisp(y), l.right, crisp(y))
    for (const { x } of l.times) hairline(ctx, crisp(x), pane.top, crisp(x), pane.bottom)
    ctx.stroke()
    if (pane.scale.lo < 0 && pane.scale.hi > 0) {
      ctx.strokeStyle = palette.axis
      ctx.globalAlpha = 0.6
      ctx.beginPath()
      hairline(ctx, l.left, crisp(yAt(pane, 0)), l.right, crisp(yAt(pane, 0)))
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = palette.axis
    ctx.textAlign = "right"
    ctx.textBaseline = "middle"
    for (const { y, text } of pane.ticks) ctx.fillText(text, l.left - 6, y)
  }
  ctx.textAlign = "center"
  ctx.textBaseline = "alphabetic"
  for (const { x, text } of l.times) {
    const half = measure(text) / 2
    ctx.fillText(text, Math.min(Math.max(x, half + 2), l.width - half - 2), l.height - 6)
  }

  const columns = Math.max(1, Math.round((l.right - l.left) * ctx.getTransform().a))
  const pixel = (l.right - l.left) / columns
  ctx.lineWidth = 2
  ctx.lineJoin = "round"
  for (const pane of l.panes) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(l.left, pane.top - 1, l.right - l.left, pane.bottom - pane.top + 2)
    ctx.clip()
    for (const line of pane.lines) {
      ctx.strokeStyle = lineInk(line.color, palette.paper)
      ctx.beginPath()
      let started = false
      trace(line.curve, l.from, l.to, columns, (x, v) => {
        if (started) ctx.lineTo(l.left + x * pixel, yAt(pane, v))
        else ctx.moveTo(l.left + x * pixel, yAt(pane, v))
        started = true
      })
      ctx.stroke()
    }
    ctx.restore()
    if (l.named) paintNames(ctx, l, pane, palette, measure)
  }
}

/** Each line's name where it ends, moved up or down as far as they would lie over each other. */
function paintNames(ctx: CanvasRenderingContext2D, l: Layout, pane: Pane, palette: Palette, measure: (text: string) => number) {
  const names = pane.lines
    .flatMap((line) => {
      const { t, size } = line.curve
      const v = size ? valueAt(line.curve, Math.min(l.to, t[size - 1])) : null
      return v === null ? [] : [{ line, y: yAt(pane, v) }]
    })
    .sort((a, b) => a.y - b.y)
  const lowest = pane.bottom - LINE / 2 + 2
  for (let i = 0; i < names.length; i++) names[i].y = Math.max(names[i].y, i ? names[i - 1].y + LINE : pane.top + LINE / 2 - 2)
  for (let i = names.length - 1; i >= 0; i--) names[i].y = Math.min(names[i].y, i === names.length - 1 ? lowest : names[i + 1].y - LINE)
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  for (const { line, y } of names) {
    ctx.strokeStyle = lineInk(line.color, palette.paper)
    ctx.beginPath()
    hairline(ctx, l.right + 4, y, l.right + KEY, y)
    ctx.stroke()
    ctx.fillStyle = palette.fg
    ctx.fillText(fitted(measure, line.name, l.width - l.right - KEY - 10), l.right + KEY + 4, y)
  }
}

/** The instant under the pointer and the two cursors, over the curves. */
export function paintMarks(ctx: CanvasRenderingContext2D, l: Layout, palette: Palette, { hover, cursors }: { hover: number | null; cursors: readonly [number, number] | null }) {
  ctx.clearRect(0, 0, l.width, l.height)
  if (!l.panes.length) return
  const bottom = l.panes[l.panes.length - 1].bottom
  const within = (t: number) => t >= l.from && t <= l.to
  const at = (t: number, strength: number) => {
    ctx.globalAlpha = strength
    ctx.strokeStyle = palette.fg
    ctx.lineWidth = 1
    ctx.beginPath()
    hairline(ctx, crisp(xAt(l, t)), HEAD - 2, crisp(xAt(l, t)), bottom)
    ctx.stroke()
    ctx.globalAlpha = 1
    for (const pane of l.panes)
      for (const line of pane.lines) {
        const v = valueAt(line.curve, t)
        if (v === null) continue
        ctx.beginPath()
        ctx.arc(xAt(l, t), yAt(pane, v), 4, 0, Math.PI * 2)
        ctx.fillStyle = lineInk(line.color, palette.paper)
        ctx.strokeStyle = palette.bg
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.fill()
      }
  }
  if (hover !== null && within(hover)) at(hover, 0.4)
  cursors?.forEach((t, i) => {
    if (!within(t)) return
    at(t, 0.8)
    const x = xAt(l, t)
    ctx.fillStyle = palette.fg
    ctx.beginPath()
    ctx.roundRect(x - 7, 1, 14, 13, 3)
    ctx.fill()
    ctx.fillStyle = palette.bg
    ctx.font = `bold ${FONT}`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText("AB"[i], x, 8)
  })
}
