import { LOGIC_SPANS } from "./decoder-config"

/**
 * The waveform's view under the hands that move it, as logic analyser apps answer them (PulseView
 * viewport.cpp, Saleae Logic 2): the plot has no vertical scroll, so a wheel or a swipe up or down
 * zooms about the pointer, sideways (or with Shift) it pans, and a pinch zooms; on a phone one
 * finger drags with a flick's inertia and two fingers pinch, the time under them kept under them.
 * The view is the window's right end and its width, both in seconds of capture.
 *
 * Mouse or trackpad is not guessed: no browser says, and every guess fails somewhere (a Mac mouse
 * in Chrome sends multiples of ~4 px, page zoom and 125 % Windows scaling make a notch fractional,
 * a trackpad's momentum sends whole 50 px). One formula on the delta, clamped, serves them all
 * (tldraw normalizeWheel, Perfetto): a notch of 100 px is ×2, a trackpad's few px a little. Only a
 * wheel that reports lines or pages (Firefox's mouse) is surely a mouse: it steps the 1-2-5 list.
 * A trackpad pinch is a wheel with ctrlKey in every engine (Safari too since WebKit r277772, 2021),
 * so Safari's own gesture events are not listened to: on iOS they come along with the pointers and
 * the pinch would be done twice.
 */
export type View = { end: number; span: number }

export const MIN_SPAN = LOGIC_SPANS[0]
export const MAX_SPAN = LOGIC_SPANS[LOGIC_SPANS.length - 1]

/**
 * One notch of a mouse wheel: the span list's next step that way (1-2-5), from a span on a step or
 * from one a pinch left in between, so a mouse always lands back on the picker's values.
 */
export function stepSpan(span: number, out: boolean): number {
  const eps = span * 1e-9
  if (out) return LOGIC_SPANS.find((s) => s > span + eps) ?? MAX_SPAN
  return [...LOGIC_SPANS].reverse().find((s) => s < span - eps) ?? MIN_SPAN
}

/** How far a view zooms in and out, and where a mouse's notch takes it: the logic analyser's unless told otherwise. */
export type Spans = { min: number; max: number; step: (span: number, out: boolean) => number }
const LOGIC: Spans = { min: MIN_SPAN, max: MAX_SPAN, step: stepSpan }
const clampSpan = (s: number, { min, max }: Spans) => Math.min(max, Math.max(min, s))

/** Pixels of wheel that double the span, and the most one event may count (a Windows ctrl+notch is 100). */
const ZOOM_PX = 100
const PINCH_PX = 50
const LINE_PX = 40

/**
 * The view zoomed by `factor` (> 1 out, < 1 in) about `frac` of the plot's width, the time there
 * staying where it is. A span past the limits stops there and so does the anchor.
 */
export const zoomAt = (v: View, factor: number, frac: number, spans = LOGIC): View => zoomTo(v, v.span * factor, frac, spans)

/** The view at `span` exactly (a step of the list stays one, no float drift), anchored as zoomAt. */
export function zoomTo(v: View, span: number, frac: number, spans = LOGIC): View {
  const s = clampSpan(span, spans)
  const anchor = v.end - (1 - frac) * v.span
  return { span: s, end: anchor + (1 - frac) * s }
}

/** The view moved by `px` pixels of a plot `width` wide: a drag to the right shows earlier time. */
export const panBy = (v: View, px: number, width: number): View => ({ span: v.span, end: v.end - (px / width) * v.span })

type WheelInput = Pick<WheelEvent, "ctrlKey" | "shiftKey" | "deltaMode" | "deltaX" | "deltaY">

const clampAbs = (x: number, max: number) => Math.max(-max, Math.min(max, x))

/**
 * A wheel event's effect: up or down zooms, a pinch (ctrlKey) zooms with the fingers, sideways or
 * with Shift it pans by its pixels. A wheel in lines or pages zooms a step of the span list.
 */
export function onWheel(v: View, e: WheelInput, frac: number, width: number, spans = LOGIC): { view: View; panned: boolean } {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? width : 1
  const dx = e.deltaX * unit
  const dy = e.deltaY * unit
  const sideways = !e.ctrlKey && (e.shiftKey || Math.abs(dx) > Math.abs(dy))
  if (sideways) {
    // Shift with a plain wheel: its vertical delta, a notch a tenth of the plot.
    const px = e.shiftKey && !dx ? (e.deltaMode ? Math.sign(dy) * width * 0.1 : dy) : dx
    return { view: panBy(v, -px, width), panned: true }
  }
  if (!dy) return { view: v, panned: false }
  if (e.deltaMode !== 0 && !e.ctrlKey) return { view: zoomTo(v, spans.step(v.span, dy > 0), frac, spans), panned: false }
  const factor = e.ctrlKey ? 2 ** (clampAbs(dy, PINCH_PX) / PINCH_PX) : 2 ** (clampAbs(dy, ZOOM_PX) / ZOOM_PX)
  return { view: zoomAt(v, factor, frac, spans), panned: false }
}

/**
 * Two fingers moved from `a0`, `b0` to `a1`, `b1` (x in px across the plot): the time that was
 * under their midpoint is under the new midpoint, the span scaled by how much they spread.
 */
export function pinch(v0: View, a0: number, b0: number, a1: number, b1: number, width: number, spans = LOGIC): View {
  const d0 = Math.max(8, Math.abs(b0 - a0))
  const d1 = Math.max(8, Math.abs(b1 - a1))
  const span = clampSpan((v0.span * d0) / d1, spans)
  const m0 = (a0 + b0) / 2 / width
  const m1 = (a1 + b1) / 2 / width
  const t = v0.end - (1 - m0) * v0.span
  return { span, end: t + (1 - m1) * span }
}

/** A flick's glide: the speed it left the finger at, decaying by this much per second. */
const FRICTION = 6
/** The fastest flick counted (Android's ViewConfiguration maximum fling velocity is 8000 dp/s). */
export const MAX_FLICK = 8000

/** Where a flick at `speed` px/s glides on to after `dt` seconds, and its speed then (0: stopped). */
export function glide(speed: number, dt: number): { px: number; speed: number } {
  speed = clampAbs(speed, MAX_FLICK)
  const next = speed * Math.exp(-FRICTION * dt)
  const px = (speed - next) / FRICTION
  return { px, speed: Math.abs(next) < 20 ? 0 : next }
}
