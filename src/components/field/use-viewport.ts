import * as React from "react"
import type { Rect } from "@/schematic/geometry"
import { dispatch, ownsKeys, typesAhead } from "@/lib/keys"
import { KEYMAP } from "@/lib/keymap"
import { wheelZooms } from "@/lib/pointer"
import { dotGridPosition, dotGridStyle, type DotGrid } from "./dot-grid"
import { LiveView } from "./live-view"
import { easeFactor, frameClock } from "./easing"

export type Viewport = { x: number; y: number; scale: number }

export const holdsPan = (e: Pick<KeyboardEvent, "code" | "repeat" | "shiftKey" | "defaultPrevented">) => e.code === "Space" && !e.repeat && !e.defaultPrevented && !e.shiftKey
export type Point = { x: number; y: number }

export const MIN_SCALE = 0.1
export const MAX_SCALE = 8
const VIEW_SETTLE_MS = 160

const ZOOM_STEP = 1.2
/** Time constant of the zoom follow animation: the view closes ~63% of the gap per TAU_MS. */
const TAU_MS = 70
const VIEW_PADDING_SCREENS = 1
const VIEW_TRAVEL_FRACTION = 0.25
const VIEW_SCALE_STEP = 0.14

const EMPTY_VIEW: Rect = { x: 0, y: 0, w: 0, h: 0 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function followTarget(view: { current: Viewport }, target: { current: Viewport }, show: (view: Viewport, settled: boolean) => void) {
  const sinceLastFrame = frameClock()
  return (now: number) => {
    const k = easeFactor(sinceLastFrame(now), TAU_MS)
    const c = view.current
    const t = target.current
    const next: Viewport = {
      x: c.x + (t.x - c.x) * k,
      y: c.y + (t.y - c.y) * k,
      scale: c.scale + (t.scale - c.scale) * k,
    }
    const settled = Math.abs(t.scale - next.scale) < 1e-4 && Math.abs(t.x - next.x) < 0.1 && Math.abs(t.y - next.y) < 0.1
    view.current = settled ? t : next
    show(view.current, settled)
    return settled
  }
}

/**
 * Pan / zoom state for the field.
 * - wheel: pan; ctrl/meta + wheel (and trackpad pinch): zoom to cursor
 * - middle button or space + left button: drag to pan
 * - ctrl/meta + / - / 0: zoom in / out / reset
 * - touch: two fingers pinch-zoom and pan together; whatever the first finger had started is
 *   cancelled through `onPinchStart`, and the fingers' events go no further while they pinch
 */
export const TOOLBAR_CLEARANCE = 12 + 54 + 8

export function useViewport(grid: number, initial: Viewport = { x: 0, y: 0, scale: 0.5 }, leftClearance = TOOLBAR_CLEARANCE, keys: "window" | "local" = "window") {
  const clearance = React.useRef(leftClearance)
  React.useLayoutEffect(() => {
    clearance.current = leftClearance
  }, [leftClearance])
  const leftEdge = (margin: number) => Math.max(margin, clearance.current)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const overlayRef = React.useRef<HTMLDivElement>(null)
  const [publishedScale, setPublishedScale] = React.useState(initial.scale)
  const [view, setView] = React.useState<Rect>(EMPTY_VIEW)
  const viewPublishedAt = React.useRef<Viewport | null>(null)
  const publish = React.useCallback((scale: number) => setPublishedScale(scale), [])

  /**
   * Zoom is animated by following a target: every frame the viewport closes part of the
   * gap to `target`. Wheel ticks and button presses just move the target, so rapid input
   * stays responsive and still eases. Pans are applied to both immediately.
   */
  const target = React.useRef<Viewport>(initial)
  const current = React.useRef<Viewport>(initial)
  const [live] = React.useState(() => new LiveView(initial))
  const raf = React.useRef(0)
  const paintedScale = React.useRef(NaN)
  const paintedDots = React.useRef<DotGrid>(dotGridStyle(grid, NaN))
  React.useEffect(() => () => cancelAnimationFrame(raf.current), [])

  const size = React.useRef({ width: 0, height: 0 })
  const measure = React.useCallback(() => {
    const container = containerRef.current
    if (container) size.current = { width: container.clientWidth, height: container.clientHeight }
    return size.current
  }, [])

  const publishView = React.useCallback((v: Viewport, animating: boolean) => {
    const { width, height } = size.current.width ? size.current : measure()
    if (!width || !height) return
    const shown = viewPublishedAt.current
    if (shown && animating) return
    const travelled =
      !shown ||
      Math.abs(Math.log(v.scale / shown.scale)) > VIEW_SCALE_STEP ||
      Math.abs(v.x - shown.x) > width * VIEW_TRAVEL_FRACTION ||
      Math.abs(v.y - shown.y) > height * VIEW_TRAVEL_FRACTION
    if (!travelled) return
    viewPublishedAt.current = v
    const padX = (width * VIEW_PADDING_SCREENS) / v.scale
    const padY = (height * VIEW_PADDING_SCREENS) / v.scale
    setView({
      x: -v.x / v.scale - padX,
      y: -v.y / v.scale - padY,
      w: width / v.scale + padX * 2,
      h: height / v.scale + padY * 2,
    })
  }, [measure])

  const settling = React.useRef(0)
  const paint = React.useCallback(
    (v: Viewport, animating = false) => {
      const content = contentRef.current
      if (content) {
        content.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`
        content.toggleAttribute("data-view-moving", true)
        window.clearTimeout(settling.current)
        settling.current = window.setTimeout(() => content.removeAttribute("data-view-moving"), VIEW_SETTLE_MS)
      }
      overlayRef.current?.style.setProperty("--field-scale", String(v.scale))
      const container = containerRef.current
      if (!container) return
      publishView(v, animating)
      live.show(v, size.current, animating)
      if (v.scale !== paintedScale.current) {
        paintedScale.current = v.scale
        paintedDots.current = dotGridStyle(grid, v.scale)
        container.style.backgroundImage = paintedDots.current.backgroundImage
        container.style.backgroundSize = paintedDots.current.backgroundSize
      }
      container.style.backgroundPosition = dotGridPosition(paintedDots.current, v.x, v.y)
    },
    [grid, publishView, live],
  )

  React.useEffect(() => paint(current.current), [paint])

  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      measure()
      viewPublishedAt.current = null
      publishView(current.current, false)
      live.show(current.current, size.current, raf.current !== 0)
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [measure, publishView, live])

  const follow = React.useCallback(() => {
    if (raf.current) return
    const step = followTarget(current, target, (view, settled) => {
      paint(view, !settled)
      if (settled) publish(view.scale)
    })
    const frame = (now: number) => {
      raf.current = step(now) ? 0 : requestAnimationFrame(frame)
    }
    raf.current = requestAnimationFrame(frame)
  }, [paint, publish])

  /** Set the viewport immediately (drag, wheel pan). */
  const setNow = React.useCallback((next: Viewport | ((v: Viewport) => Viewport)) => {
    const n = typeof next === "function" ? next(current.current) : next
    // Keep any in-flight zoom: shift the target by the same pan delta.
    const dx = n.x - current.current.x
    const dy = n.y - current.current.y
    const sameScale = n.scale === current.current.scale
    target.current = sameScale ? { ...target.current, x: target.current.x + dx, y: target.current.y + dy } : n
    current.current = n
    paint(n)
    if (!sameScale) publish(n.scale)
  }, [paint, publish])

  /** Ease the viewport towards `to`. */
  const animateTo = React.useCallback(
    (to: Viewport) => {
      target.current = to
      follow()
    },
    [follow],
  )

  /** Viewport zoomed by `factor` around a field point (defaults to the center). */
  const zoomed = React.useCallback((v: Viewport, factor: number, px?: number, py?: number): Viewport => {
    const { width, height } = size.current.width ? size.current : measure()
    const cx = px ?? width / 2
    const cy = py ?? height / 2
    const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE)
    const k = scale / v.scale
    return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
  }, [measure])

  /** Smooth zoom around a point (wheel / pinch); chains from the current target. */
  const zoomAt = React.useCallback(
    (factor: number, px?: number, py?: number) => animateTo(zoomed(target.current, factor, px, py)),
    [animateTo, zoomed],
  )

  const zoomTo = React.useCallback((scale: number) => animateTo(zoomed(target.current, scale / target.current.scale)), [animateTo, zoomed])
  const zoomIn = React.useCallback(() => animateTo(zoomed(target.current, ZOOM_STEP)), [animateTo, zoomed])
  const zoomOut = React.useCallback(() => animateTo(zoomed(target.current, 1 / ZOOM_STEP)), [animateTo, zoomed])
  const reset = React.useCallback(() => animateTo({ x: 0, y: 0, scale: 1 }), [animateTo])
  /** Zoom and pan so that a world rectangle fills the view, with some margin. */
  const fitTo = React.useCallback(
    (r: { x: number; y: number; w: number; h: number }, margin = 48, maxScale = MAX_SCALE) => {
      const { width, height } = measure()
      if (!width || !height) return
      const left = leftEdge(margin)
      const scale = clamp(Math.min((width - left - margin) / r.w, (height - 2 * margin) / r.h, maxScale), MIN_SCALE, MAX_SCALE)
      animateTo({
        scale,
        x: (left + width - margin) / 2 - (r.x + r.w / 2) * scale,
        y: height / 2 - (r.y + r.h / 2) * scale,
      })
    },
    [animateTo, measure],
  )
  const reveal = React.useCallback(
    (r: Rect, margin: number) => {
      const { width, height } = measure()
      if (!width || !height) return
      const t = target.current
      const along = (start: number, length: number, offset: number, screen: number, low: number) => {
        const from = start * t.scale + offset
        const to = (start + length) * t.scale + offset
        if (to - from > screen - low - margin) return (low + screen - margin) / 2 - (from + to) / 2
        if (from < low) return low - from
        if (to > screen - margin) return screen - margin - to
        return 0
      }
      const dx = along(r.x, r.w, t.x, width, leftEdge(margin))
      const dy = along(r.y, r.h, t.y, height, margin)
      if (dx || dy) animateTo({ ...t, x: t.x + dx, y: t.y + dy })
    },
    [animateTo, measure],
  )
  /**
   * Bring a world rectangle into sight the least that will do: nothing if it is on screen clear of
   * the edges; a pan if it is off; a zoom in only when it would be drawn smaller than `minPx`
   * (never past `maxScale`), and out only when it does not fit. A found part, a problem's pin.
   */
  const show = React.useCallback(
    (r: Rect, { margin = 48, minPx = 24, maxScale = 1 }: { margin?: number; minPx?: number; maxScale?: number } = {}) => {
      const { width, height } = measure()
      if (!width || !height) return
      const t = target.current
      let scale = t.scale
      const side = Math.max(1, Math.min(r.w, r.h))
      if (side * scale < minPx) scale = Math.max(scale, Math.min(minPx / side, maxScale))
      const left = leftEdge(margin)
      scale = clamp(Math.min(scale, (width - left - margin) / Math.max(1, r.w), (height - 2 * margin) / Math.max(1, r.h)), MIN_SCALE, MAX_SCALE)
      if (scale === t.scale) return reveal(r, margin)
      animateTo({ scale, x: (left + width - margin) / 2 - (r.x + r.w / 2) * scale, y: height / 2 - (r.y + r.h / 2) * scale })
    },
    [animateTo, measure, reveal],
  )
  const panBy = React.useCallback(
    (dx: number, dy: number) => setNow((v) => ({ ...v, x: v.x + dx, y: v.y + dy })),
    [setNow],
  )

  /** Screen (client) coordinates -> world coordinates. */
  const worldPerPixel = React.useCallback(() => 1 / current.current.scale, [])

  const toWorld = React.useCallback((clientX: number, clientY: number): Point => {
    const r = containerRef.current?.getBoundingClientRect()
    const sx = clientX - (r?.left ?? 0)
    const sy = clientY - (r?.top ?? 0)
    const v = current.current
    return { x: (sx - v.x) / v.scale, y: (sy - v.y) / v.scale }
  }, [])

  // Wheel must be non-passive to call preventDefault, so bind it manually.
  React.useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (wheelZooms(e)) {
        // Mouse wheel notches (|deltaY| ≈ 100) zoom by a fixed step; trackpad pinch sends
        // many small deltas and scales continuously.
        const notch = Math.abs(e.deltaY) >= 50
        const factor = notch ? (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP) : Math.exp(-e.deltaY * 0.01)
        zoomAt(factor, e.clientX - r.left, e.clientY - r.top)
      } else if (e.shiftKey && !e.deltaX) {
        panBy(-e.deltaY, 0)
      } else {
        panBy(-e.deltaX, -e.deltaY)
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [zoomAt, panBy])

  // Space held -> left drag pans instead of selecting.
  const [spaceHeld, setSpaceHeld] = React.useState(false)
  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (keys === "local" && !containerRef.current?.contains(e.target as Node)) return
      const typing = ownsKeys(e.target) || typesAhead(e.target) || (e.target as HTMLElement | null)?.tagName === "INPUT"
      if (holdsPan(e) && !typing) {
        e.preventDefault()
        setSpaceHeld(true)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false)
    }
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
    }
  }, [keys])

  const [panning, setPanning] = React.useState(false)
  const last = React.useRef<Point | null>(null)

  /** Returns true if the pointer event should start a pan. */
  const isPanStart = React.useCallback(
    (e: React.PointerEvent) => e.button === 1 || (e.button === 0 && spaceHeld),
    [spaceHeld],
  )

  const startPan = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (e.button === 1 && document.activeElement instanceof HTMLElement && !containerRef.current?.contains(document.activeElement))
      document.activeElement.blur()
    e.currentTarget.setPointerCapture(e.pointerId)
    last.current = { x: e.clientX, y: e.clientY }
    setPanning(true)
  }, [])

  const movePan = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!last.current) return false
      panBy(e.clientX - last.current.x, e.clientY - last.current.y)
      last.current = { x: e.clientX, y: e.clientY }
      return true
    },
    [panBy],
  )

  const cancelPan = React.useCallback(() => {
    last.current = null
    setPanning(false)
  }, [])

  const endPan = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!last.current) return false
    if (e.button === 1) e.preventDefault()
    last.current = null
    setPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    return true
  }, [])

  /**
   * Pinch: the world point under the fingers' starting midpoint stays under their midpoint,
   * scaled by how far apart they are now against how far they started. Listened to in the
   * capture phase so the fingers never reach the bodies, pins and wires below while pinching;
   * the gesture lasts until the last finger is up, so a finger left behind cannot start a drag.
   */
  const onPinchStart = React.useRef<() => void>(() => {})
  /** What a pinch cancels: the caller's own gestures (a drag, a wire, a marquee) begun by its first finger. */
  const setOnPinchStart = React.useCallback((cancel: () => void) => {
    onPinchStart.current = cancel
  }, [])
  React.useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const touches = new Map<number, Point>()
    let pinch: { v: Viewport; mid: Point; dist: number } | null = null
    const local = (p: Point) => {
      const r = el.getBoundingClientRect()
      return { x: p.x - r.left, y: p.y - r.top }
    }
    const pair = () => {
      const [a, b] = [...touches.values()]
      return { mid: local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
    }
    const begin = () => {
      cancelAnimationFrame(raf.current)
      raf.current = 0
      target.current = current.current
      onPinchStart.current()
      cancelPan()
      pinch = { v: current.current, ...pair() }
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return
      // The first finger of a gesture starts it afresh: a finger whose lift never reached us
      // (a menu opened under it) must not turn the next single touch into a pinch.
      if (e.isPrimary) {
        touches.clear()
        pinch = null
      }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pinch) {
        if (touches.size === 2) pinch = { v: current.current, ...pair() }
        e.stopPropagation()
      } else if (touches.size === 2) {
        begin()
        e.stopPropagation()
      }
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !touches.has(e.pointerId)) return
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (!pinch) return
      e.stopPropagation()
      if (touches.size < 2) return
      const { mid, dist } = pair()
      const { v, mid: m0, dist: d0 } = pinch
      const scale = clamp((v.scale * dist) / d0, MIN_SCALE, MAX_SCALE)
      const wx = (m0.x - v.x) / v.scale
      const wy = (m0.y - v.y) / v.scale
      const next = { scale, x: mid.x - wx * scale, y: mid.y - wy * scale }
      current.current = next
      target.current = next
      paint(next, true)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !touches.delete(e.pointerId)) return
      if (!pinch) return
      e.stopPropagation()
      if (touches.size) return
      pinch = null
      paint(current.current)
      publish(current.current.scale)
    }
    el.addEventListener("pointerdown", down, true)
    el.addEventListener("pointermove", move, true)
    // Lifts are heard window-wide: a finger may come up over a menu or panel outside the field.
    window.addEventListener("pointerup", up, true)
    window.addEventListener("pointercancel", up, true)
    return () => {
      el.removeEventListener("pointerdown", down, true)
      el.removeEventListener("pointermove", move, true)
      window.removeEventListener("pointerup", up, true)
      window.removeEventListener("pointercancel", up, true)
    }
  }, [paint, publish, cancelPan])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keys === "local" && !containerRef.current?.contains(e.target as Node)) return
      dispatch(e, [
        { keys: KEYMAP.zoomIn, run: zoomIn },
        { keys: KEYMAP.zoomOut, run: zoomOut },
        { keys: KEYMAP.zoomReset, run: reset },
      ])
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [zoomIn, zoomOut, reset, keys])

  return {
    live, containerRef,
    contentRef,
    overlayRef,
    scale: publishedScale,
    view,
    worldPerPixel,
    panning,
    spaceHeld,
    setNow,
    panBy,
    zoomed,
    zoomTo,
    zoomIn,
    zoomOut,
    reset,
    fitTo,
    reveal,
    show,
    toWorld,
    isPanStart,
    startPan,
    movePan,
    endPan,
    setOnPinchStart,
  }
}
