import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react"
import { flushSync } from "react-dom"
import { shapeAt, stamp, type SoonGesture } from "./soon-gesture"
import type { SoonShape } from "@/schematic/soon"

type Drag = {
  gesture: SoonGesture
  plane: SVGGElement
  w: number
  h: number
  preview: (shape: SoonShape) => void
  commit: (shape: SoonShape) => void
  cancel: () => void
}

export function useSoonDrag() {
  const release = useRef<(() => void) | null>(null)
  useEffect(() => () => release.current?.(), [])

  function begin(event: ReactPointerEvent<SVGSVGElement>, drag: Drag) {
    const { pointerId, currentTarget: svg } = event
    const { gesture, plane, w, h } = drag
    const matrix = plane.getScreenCTM()?.inverse()
    if (!matrix) return
    const point = (x: number, y: number) => ({
      x: ((matrix.a * x + matrix.c * y + matrix.e) / w + .5) * 100,
      y: ((matrix.b * x + matrix.d * y + matrix.f) / h + .5) * 100,
    })
    const origin = point(event.clientX, event.clientY)
    const controller = new AbortController()
    const { signal } = controller
    let frame: number | undefined
    let x = event.clientX, y = event.clientY
    let moved = false

    function stop() {
      if (frame != null) cancelAnimationFrame(frame)
      controller.abort()
      release.current = null
      if (svg.hasPointerCapture(pointerId)) svg.releasePointerCapture(pointerId)
    }
    function cancel() {
      stop()
      drag.cancel()
    }
    function draw() {
      frame = undefined
      const next = shapeAt(gesture, origin, point(x, y))
      flushSync(() => drag.preview(next))
    }
    function move(e: PointerEvent) {
      if (e.pointerId !== pointerId || x === e.clientX && y === e.clientY) return
      x = e.clientX
      y = e.clientY
      moved = true
      frame ??= requestAnimationFrame(draw)
    }
    function finish(e: PointerEvent) {
      if (e.pointerId !== pointerId) return
      stop()
      const end = point(e.clientX, e.clientY)
      const click = !moved && end.x === origin.x && end.y === origin.y
      drag.commit(click && gesture.mode === "draw" ? stamp(gesture.kind, origin) : shapeAt(gesture, origin, end))
    }
    function interrupt(e: PointerEvent) {
      if (e.pointerId === pointerId) cancel()
    }
    svg.setPointerCapture(pointerId)
    release.current = stop
    svg.addEventListener("pointermove", move, { signal })
    svg.addEventListener("pointerup", finish, { signal })
    svg.addEventListener("pointercancel", interrupt, { signal })
    svg.addEventListener("lostpointercapture", interrupt, { signal })
    window.addEventListener("blur", cancel, { signal })
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    }, { capture: true, signal })
  }

  return { begin, active: () => release.current !== null }
}
