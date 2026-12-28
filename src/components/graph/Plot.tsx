import * as React from "react"
import { useThemeName } from "@/components/field/field-palette"
import { onWheel, panBy, pinch, zoomAt, type Spans, type View } from "@/components/logic/view-gesture"
import { scopePalette } from "@/components/scope/screen"
import { useElementSize } from "@/hooks/use-element-size"
import { useEvent } from "@/hooks/use-event"
import { cn } from "@/lib/utils"
import { axisWriter, plainText, readingText, valueAt } from "./curve-math"
import type { GraphStore } from "./graph-store"
import { FONT, layOut, lineInk, paintCurves, paintMarks, ROOMY, timeAt, xAt, type Line, type Palette } from "./paint"

/** A press this near a cursor takes it, in pixels: under a mouse, under a finger. */
const REACH = { mouse: 6, touch: 18 }
/** A press moved no further than this is a click. */
const STILL = 3

let ruler: CanvasRenderingContext2D | null = null
/** A text's width as the plot writes it. */
function textWidth(text: string): number {
  ruler ??= document.createElement("canvas").getContext("2d")
  if (!ruler) return text.length * 7
  ruler.font = FONT
  return ruler.measureText(text).width
}

/** A canvas of this many CSS pixels, sharp on this screen. */
function contextOf(el: HTMLCanvasElement | null, width: number, height: number) {
  const ctx = el?.getContext("2d")
  if (!el || !ctx) return null
  const dpr = window.devicePixelRatio || 1
  if (el.width !== Math.round(width * dpr)) el.width = Math.round(width * dpr)
  if (el.height !== Math.round(height * dpr)) el.height = Math.round(height * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return ctx
}

/** What each channel reads at a place on the axis: a value, or a gain, as a plain number as well, and a phase. */
function readingsAt(lines: readonly Line[], place: number) {
  const channels = new Map<string, { line: Line; values: { text: string; plain: string }[] }>()
  for (const line of lines) {
    const v = valueAt(line.curve, place)
    if (v === null) continue
    const own = channels.get(line.channel) ?? { line, values: [] }
    own.values.push({ text: readingText(v, line.unit), plain: plainText(v, line.unit) })
    channels.set(line.channel, own)
  }
  return [...channels.values()]
}

/** What the pointer has hold of. */
type Grip = { kind: "pan"; x: number; view: View; moved: boolean } | { kind: "cursor"; which: 0 | 1 } | { kind: "pinch"; a: number; b: number; view: View }

/**
 * The curves of a run over its axis, each unit in a pane of its own. Wheel or pinch to zoom, drag
 * to pan, as in the logic analyser; the values under the pointer are written beside it. Two
 * canvases: the curves, and over them what moves with the pointer, so that a mouse passing over
 * does not draw a million points again.
 */
export function Plot({ store, lines, className }: { store: GraphStore; lines: readonly Line[]; className?: string }) {
  const host = React.useRef<HTMLDivElement>(null)
  const curves = React.useRef<HTMLCanvasElement>(null)
  const marks = React.useRef<HTMLCanvasElement>(null)
  const { width, height } = useElementSize(host)
  const theme = useThemeName()
  const palette = React.useRef<Palette | null>(null)
  const { name, unit, from: first, to: last, closest, log } = store.axis
  /** The name of the axis; seconds and hertz speak for themselves. */
  const title = unit === "s" || unit === "Hz" ? "" : name
  const { view, cursors } = store.look
  const from = view ? view.end - view.span : first
  const to = view ? view.end : last
  const layout = React.useMemo(() => (width && height && to > from ? layOut(textWidth, width, height, lines, from, to, { unit, title, log }) : null), [lines, width, height, from, to, unit, title, log])

  /** Where the mouse is across the plot, or where a finger last tapped it, and the place on the axis there. */
  const [pointer, setPointer] = React.useState<number | null>(null)
  const over = layout && pointer !== null && pointer >= layout.left && pointer <= layout.right ? timeAt(layout, pointer) : null
  const [gripped, setGripped] = React.useState<Grip["kind"] | null>(null)
  const hover = gripped ? null : over

  React.useLayoutEffect(() => {
    if (!host.current || !layout) return
    palette.current = scopePalette(host.current, theme)
    const ctx = contextOf(curves.current, width, height)
    if (ctx) paintCurves(ctx, layout, palette.current)
  }, [layout, theme, width, height])
  React.useLayoutEffect(() => {
    const ctx = layout && palette.current && contextOf(marks.current, width, height)
    if (ctx) paintMarks(ctx, layout, palette.current!, { hover, cursors })
  }, [layout, theme, width, height, hover, cursors])

  // Several events can come before the next render: each goes on from the store's view, not the drawn one.
  const all = last - first
  const viewNow = (): View => store.look.view ?? { end: last, span: all }
  const spans: Spans = { min: closest, max: all, step: (span, out) => span * (out ? 2 : 0.5) }
  const show = (v: View) => {
    const span = Math.min(all, v.span)
    store.setLook({ view: span > all * (1 - 1e-9) ? null : { span, end: Math.min(last, Math.max(first + span, v.end)) } })
  }
  /** The cursor the arrow keys move: the last one touched. */
  const chosen = React.useRef<0 | 1>(0)
  const putCursor = (which: 0 | 1, t: number) => {
    const now = store.look.cursors
    if (!now) return
    chosen.current = which
    const at = Math.min(last, Math.max(first, t))
    store.setLook({ cursors: which ? [now[0], at] : [at, now[1]] })
  }
  const cursorNear = (x: number, reach: number): 0 | 1 | null => {
    if (!layout || !cursors) return null
    const [a, b] = cursors.map((t) => Math.abs(xAt(layout, t) - x))
    return Math.min(a, b) > reach ? null : a <= b ? 0 : 1
  }

  const xIn = (e: { clientX: number }) => e.clientX - (host.current?.getBoundingClientRect().left ?? 0)
  const wheel = useEvent((e: WheelEvent) => {
    if (!layout) return
    e.preventDefault()
    const across = layout.right - layout.left
    show(onWheel(viewNow(), e, Math.min(1, Math.max(0, (xIn(e) - layout.left) / across)), across, spans).view)
  })
  // By hand, not passive: the page must neither scroll nor zoom under the plot.
  React.useEffect(() => {
    const el = host.current
    el?.addEventListener("wheel", wheel, { passive: false })
    return () => el?.removeEventListener("wheel", wheel)
  }, [wheel])

  const pointers = React.useRef(new Map<number, number>())
  const grip = React.useRef<Grip | null>(null)
  const take = (g: Grip | null) => {
    grip.current = g
    setGripped(g?.kind === "pan" && !g.moved ? null : (g?.kind ?? null))
  }
  const onPointerDown = (e: React.PointerEvent) => {
    if (!layout || e.button !== 0) return
    const x = xIn(e)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // A pointer the browser no longer tracks: no capture, the gesture goes on.
    }
    pointers.current.set(e.pointerId, x)
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      return take({ kind: "pinch", a, b, view: viewNow() })
    }
    const which = cursorNear(x, e.pointerType === "touch" ? REACH.touch : REACH.mouse)
    take(which === null ? { kind: "pan", x, view: viewNow(), moved: false } : { kind: "cursor", which })
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!layout) return
    const x = xIn(e)
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, x)
    if (e.pointerType !== "touch") setPointer(x)
    const g = grip.current
    if (!g) return
    const across = layout.right - layout.left
    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()]
      if (b !== undefined) show(pinch(g.view, g.a - layout.left, g.b - layout.left, a - layout.left, b - layout.left, across, spans))
    } else if (g.kind === "cursor") putCursor(g.which, timeAt(layout, x))
    else if (g.moved || Math.abs(x - g.x) > STILL) {
      if (!g.moved) take({ ...g, moved: true })
      show(panBy(g.view, x - g.x, across))
    }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    const g = grip.current
    const [left] = pointers.current.values()
    // One finger of a pinch lifted: the other drags on from where it is.
    if (g?.kind === "pinch" && left !== undefined) return take({ kind: "pan", x: left, view: viewNow(), moved: true })
    take(null)
    if (!layout || g?.kind !== "pan" || g.moved || e.type !== "pointerup") return
    // A click brings the nearer cursor there, from out of sight too.
    if (cursors) putCursor(cursorNear(g.x, Infinity)!, timeAt(layout, g.x))
    else setPointer(g.x)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!layout || e.ctrlKey || e.metaKey || e.altKey) return
    const way = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
    const now = viewNow()
    if (way && cursors) putCursor(chosen.current, cursors[chosen.current] + (way * (e.shiftKey ? 10 : 1) * now.span) / (layout.right - layout.left))
    else if (way) show({ span: now.span, end: now.end + way * now.span * 0.1 })
    else if (e.key === "+" || e.key === "=") show(zoomAt(now, 0.5, 0.5, spans))
    else if (e.key === "-") show(zoomAt(now, 2, 0.5, spans))
    else if (e.key === "Home") store.setLook({ view: null })
    else if (cursors && (e.key === "a" || e.key === "b")) chosen.current = e.key === "a" ? 0 : 1
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const nearCursor = !gripped && pointer !== null && cursorNear(pointer, REACH.mouse) !== null
  return (
    <div
      ref={host}
      role="group"
      tabIndex={0}
      aria-label="Curves of the run. Arrow keys pan, or move a cursor; plus and minus zoom; Home shows all of it."
      className={cn(
        "relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-card text-card-foreground outline-hidden focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
        gripped === "pan" ? "cursor-grabbing" : gripped === "cursor" || nearCursor ? "cursor-col-resize" : "cursor-precise",
        className,
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      // A finger leaves whenever it is lifted, and what it tapped is there to be read.
      onPointerLeave={(e) => e.pointerType !== "touch" && !grip.current && setPointer(null)}
      onDoubleClick={(e) => layout && show(zoomAt(viewNow(), e.altKey ? 2 : 0.5, (xIn(e) - layout.left) / (layout.right - layout.left), spans))}
      onKeyDown={onKeyDown}
    >
      <canvas ref={curves} aria-hidden className="absolute inset-0 size-full" />
      <canvas ref={marks} aria-hidden className="absolute inset-0 size-full" />
      {layout && hover !== null && lines.length > 0 && (
        <div
          data-slot="graph-values"
          className={cn("pointer-events-none absolute top-1 z-10 flex flex-col gap-0.5 rounded-md border bg-popover/95 px-2 py-1 text-[0.6875rem] text-popover-foreground shadow-sm", log ? "max-w-80" : "max-w-64")}
          style={pointer! > width / 2 ? { right: width - pointer! + 12 } : { left: pointer! + 12 }}
        >
          <span className="truncate text-muted-foreground tabular-nums">
            {title && `${title} `}
            {axisWriter({ unit, log }, from, to, layout.right - layout.left).at(hover)}
          </span>
          {readingsAt(lines, hover).map(({ line, values }) => (
            <span key={line.channel} className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: lineInk(line.color, theme !== "dark") }} />
              {values.map(({ text, plain }) => (
                <React.Fragment key={text}>
                  <span className="shrink-0 font-medium tabular-nums">{text}</span>
                  {plain && width >= ROOMY && <span className="shrink-0 text-muted-foreground tabular-nums">{plain}</span>}
                </React.Fragment>
              ))}
              <span className="truncate text-muted-foreground">{line.name}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
