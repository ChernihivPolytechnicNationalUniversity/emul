import type { scopePalette } from "@/components/scope/screen"
import { inkColour } from "@/components/scope/phosphor"
import { headingOf, lastValue, logTicks, paneScale, roundText, ticks, trace, UNITS, valueAt, writer, type Range, type Unit } from "./curve-math"
import type { Axis, Curve } from "./graph-store"

export type Palette = ReturnType<typeof scopePalette>

/** A curve on the plot, of the channel of this id. `name` stands at its end. */
export type Line = { id: string; channel: string; name: string; unit: Unit; color: string; curve: Curve }

/** The curves of one unit, on one scale. */
export type Pane = { unit: Unit; lines: Line[]; top: number; bottom: number; scale: Range; ticks: { y: number; text: string }[] }

/**
 * Where all of the plot lies, in CSS pixels, and the places on the axis its sides stand for: instants
 * in a run. `between`: where a logarithmic axis has a line without a text.
 */
export type Layout = { width: number; height: number; left: number; right: number; from: number; to: number; panes: Pane[]; times: { x: number; text: string }[]; between: number[]; title: string; named: boolean }

export const FONT = "11px ui-monospace, monospace"
/** Above the panes the cursors' flags, below them the times, between them a gap, or room for a heading. */
const HEAD = 16
const FOOT = 20
const TITLE = 14
const GAP = 12
/** The least between two gridlines, and where that leaves one alone, the least two texts need. */
const ROW = 20
const TIGHT = 12
/** The least between two texts on the axis, where they are short as well. */
const COLUMN = 90
const LOG_COLUMN = 64
/** A decade no wider than this has no lines between its texts: they would run together. */
const DENSE = 80
/** A plot narrower than this has no room for more than the curves and their values. */
export const ROOMY = 560
/** A line's name stands at its end in a roomy plot with no more than so many lines in a pane. */
const NAMES = 4
const NAME_WIDTH = 132
const KEY = 14
const LINE = 13

export const xAt = (l: Layout, t: number) => l.left + ((t - l.from) / (l.to - l.from)) * (l.right - l.left)
export const timeAt = (l: Layout, x: number) => l.from + ((x - l.left) / (l.right - l.left)) * (l.to - l.from)
const yAt = ({ scale, top: above, bottom }: Pane, v: number) => bottom - ((v - scale.lo) / (scale.hi - scale.lo)) * (bottom - above)

/** A curve's colour on the panel: darker on a light one, where a bright line would be lost. */
export const lineInk = (color: string, paper: boolean) => `#${inkColour(color, paper).toString(16).padStart(6, "0")}`

/** Lay out the lines from `from` to `to` in a plot this big. `measure`: a text's width in FONT. The axis has its `unit`, and its `title` below it. */
export function layOut(measure: (text: string) => number, width: number, height: number, lines: readonly Line[], from: number, to: number, { unit, title, log }: Pick<Axis, "unit" | "log"> & { title: string } = { unit: "s", title: "" }): Layout {
  const units = UNITS.filter((u) => lines.some((l) => l.unit === u))
  const above = units.map((u, i): number => (!i || headingOf(u) ? HEAD : GAP))
  const each = Math.max(1, (height - FOOT - (title ? TITLE : 0) - above.reduce((a, b) => a + b, 0)) / Math.max(1, units.length))
  const panes = units.map((of, i): Pane => {
    const own = lines.filter((l) => l.unit === of)
    const top = above.slice(0, i + 1).reduce((a, b) => a + b) + i * each
    const pane: Pane = { unit: of, lines: own, top, bottom: top + each, scale: paneScale(own.map((l) => l.curve), from, to, of), ticks: [] }
    let { step, at } = ticks(pane.scale, Math.floor(each / ROW), of)
    if (at.length < 2) ({ step, at } = ticks(pane.scale, each / TIGHT, of))
    const write = writer(step, Math.max(step, ...at.map(Math.abs)), of)
    pane.ticks = at.map((v) => ({ y: yAt(pane, v), text: write(v) }))
    return pane
  })
  const left = Math.ceil(Math.max(0, ...panes.flatMap((p) => p.ticks.map((t) => measure(t.text))))) + 14
  const named = width >= ROOMY && lines.some((l) => l.channel !== lines[0].channel) && panes.every((p) => p.lines.length <= NAMES)
  const right = width - (named ? KEY + 14 + Math.ceil(Math.min(NAME_WIDTH, Math.max(...lines.map((l) => measure(l.name))))) : 10)
  const layout: Layout = { width, height, left, right: Math.max(left + 1, right), from, to, panes, times: [], between: [], title, named }
  return { ...layout, ...(log ? decades : instants)(measure, layout, unit) }
}

/** The texts along an axis, as many as have room. */
function instants(measure: (text: string) => number, layout: Layout, unit: string): Pick<Layout, "times"> {
  const { from, to } = layout
  const across = layout.right - layout.left
  let column = COLUMN
  let { step, at } = ticks({ lo: from, hi: to }, Math.floor(across / column))
  let write = writer(step, Math.max(Math.abs(from), Math.abs(to)), unit)
  // Far in, the times grow long: fewer of them.
  const need = measure(write(to)) + 20
  if (need > column) {
    column = need
    ;({ step, at } = ticks({ lo: from, hi: to }, Math.floor(across / column)))
    write = writer(step, Math.max(Math.abs(from), Math.abs(to)), unit)
  }
  return { times: at.map((t) => ({ x: xAt(layout, t), text: write(t) })) }
}

/** The same along a logarithmic one, and the lines between them. */
function decades(measure: (text: string) => number, layout: Layout, unit: string): Pick<Layout, "times" | "between"> {
  const { from, to } = layout
  const decade = (layout.right - layout.left) / (to - from)
  const placed = (column: number) => {
    const { at, between, step } = logTicks(from, to, column / decade)
    const write = step ? writer(step, 10 ** to, unit) : (v: number) => roundText(v, unit)
    return { times: at.map((v) => ({ x: xAt(layout, Math.log10(v)), text: write(v) })), between: decade > DENSE ? between.map((v) => xAt(layout, Math.log10(v))) : [] }
  }
  const short = placed(LOG_COLUMN)
  const need = Math.max(0, ...short.times.map((t) => measure(t.text))) + 20
  return need > LOG_COLUMN ? placed(need) : short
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
    ctx.globalAlpha = 0.5
    ctx.beginPath()
    for (const x of l.between) hairline(ctx, crisp(x), pane.top, crisp(x), pane.bottom)
    ctx.stroke()
    ctx.globalAlpha = 1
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
    ctx.textAlign = "left"
    ctx.textBaseline = "alphabetic"
    ctx.fillText(fitted(measure, headingOf(pane.unit), l.right - l.left), l.left, pane.top - 4)
  }
  ctx.textAlign = "center"
  ctx.textBaseline = "alphabetic"
  for (const { x, text } of l.times) {
    const half = measure(text) / 2
    ctx.fillText(text, Math.min(Math.max(x, half + 2), l.width - half - 2), l.height - 6 - (l.title ? TITLE : 0))
  }
  if (l.title) ctx.fillText(fitted(measure, l.title, l.right - l.left), (l.left + l.right) / 2, l.height - 5)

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
        started = !Number.isNaN(v)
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
      const v = line.curve.size ? lastValue(line.curve, l.to) : null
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
