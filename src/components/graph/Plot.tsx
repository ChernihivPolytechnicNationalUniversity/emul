import * as React from "react"
import { useThemeName } from "@/components/field/field-palette"
import { onWheel, panBy, pinch, zoomAt, type Spans, type View } from "@/components/logic/view-gesture"
import { scopePalette } from "@/components/scope/screen"
import { useElementSize } from "@/hooks/use-element-size"
import { useEvent } from "@/hooks/use-event"
import { cn } from "@/lib/utils"
import { formatSI } from "@/sim/units"
import { timeWriter, valueAt } from "./curve-math"
import type { GraphStore } from "./graph-store"
import { FONT, layOut, lineInk, paintCurves, paintMarks, timeAt, xAt, type Line, type Palette } from "./paint"

/** Zoomed in as far as this share of the run, and no further than the nanoseconds the solver steps in. */
const CLOSEST = 1e-7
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

/** What the pointer has hold of. */
type Grip = { kind: "pan"; x: number; view: View; moved: boolean } | { kind: "cursor"; which: 0 | 1 } | { kind: "pinch"; a: number; b: number; view: View }

/**
 * The curves of a run over time, volts and amps in panes of their own. Wheel or pinch to zoom, drag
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
  const { end } = store
  const { view, cursors } = store.look
  const from = view ? view.end - view.span : 0
  const to = view ? view.end : end
  const layout = React.useMemo(() => (width && height && to > from ? layOut(textWidth, width, height, lines, from, to) : null), [lines, width, height, from, to])

  /** Where the mouse is across the plot, or where a finger last tapped it, and the instant there. */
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
  const viewNow = (): View => store.look.view ?? { end: store.end, span: store.end }
  const spans: Spans = { min: Math.max(1e-9, end * CLOSEST), max: end, step: (span, out) => span * (out ? 2 : 0.5) }
  const show = (v: View) => {
    const span = Math.min(end, v.span)
    store.setLook({ view: span > end * (1 - 1e-9) ? null : { span, end: Math.min(end, Math.max(span, v.end)) } })
  }
  /** The cursor the arrow keys move: the last one touched. */
  const chosen = React.useRef<0 | 1>(0)
  const putCursor = (which: 0 | 1, t: number) => {
    const now = store.look.cursors
    if (!now) return
    chosen.current = which
    const at = Math.min(end, Math.max(0, t))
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
          className="pointer-events-none absolute top-1 z-10 flex max-w-64 flex-col gap-0.5 rounded-md border bg-popover/95 px-2 py-1 text-[0.6875rem] text-popover-foreground shadow-sm"
          style={pointer! > width / 2 ? { right: width - pointer! + 12 } : { left: pointer! + 12 }}
        >
          <span className="text-muted-foreground tabular-nums">{timeWriter(from, to, layout.right - layout.left)(hover)}</span>
          {lines.map((l) => {
            const v = valueAt(l.curve, hover)
            return (
              v !== null && (
                <span key={l.id} className="flex items-center gap-1.5">
                  <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: lineInk(l.color, theme !== "dark") }} />
                  <span className="shrink-0 font-medium tabular-nums">{formatSI(v, l.unit, 3)}</span>
                  <span className="truncate text-muted-foreground">{l.name}</span>
                </span>
              )
            )
          })}
        </div>
      )}
    </div>
  )
}
