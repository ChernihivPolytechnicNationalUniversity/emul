import { useEffect, useRef, type PointerEvent } from "react"
import { sweptAngle } from "@/schematic/rotary"

export function usePress(pressed: boolean, onPress?: (pressed: boolean) => void) {
  const source = useRef<number | string | null>(null)
  function press(input: number | string) {
    if (source.current != null) return
    source.current = input
    onPress?.(true)
  }
  function release(input: number | string | null) {
    if (input == null || input !== source.current) return
    source.current = null
    onPress?.(false)
  }
  useEffect(() => {
    if (!pressed || !onPress) return
    const cancel = () => {
      if (source.current == null) return
      source.current = null
      onPress(false)
    }
    window.addEventListener("blur", cancel)
    return () => window.removeEventListener("blur", cancel)
  }, [pressed, onPress])
  return { press, release, letGo: () => release(source.current) }
}

export function keepPageStill(target: SVGElement, signal: AbortSignal) {
  target.addEventListener("touchstart", event => event.preventDefault(), { passive: false, signal })
}

export function usePageStill<T extends SVGElement>(live: boolean) {
  const target = useRef<T>(null)
  useEffect(() => {
    if (!live || !target.current) return
    const released = new AbortController()
    keepPageStill(target.current, released.signal)
    return () => released.abort()
  }, [live])
  return target
}

export function takePointer(event: PointerEvent<SVGGElement>) {
  if (event.button !== 0 || !event.isPrimary) return false
  event.stopPropagation()
  event.currentTarget.dataset.pointerFocus = ""
  event.currentTarget.setPointerCapture(event.pointerId)
  if (event.pointerType === "touch") event.currentTarget.focus({ preventScroll: true })
  return true
}

export function pointerAt(event: PointerEvent<SVGGElement>) {
  const matrix = event.currentTarget.getScreenCTM()
  if (!matrix) return
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
  return { x, y, pxPerMm: Math.hypot(matrix.a, matrix.b), right: event.clientX >= matrix.e }
}

const degreesOf = (x: number, y: number) => Math.atan2(y, x) * 180 / Math.PI
const dragThresholdPx = 4
const deadCentrePx = 3

export function useTurn(onTurn: (degrees: number) => void, onTap: (direction: 1 | -1) => void) {
  const drag = useRef<{ pointer: number; degrees: number; x: number; y: number; moved: boolean } | null>(null)
  return {
    begin(event: PointerEvent<SVGGElement>) {
      const at = pointerAt(event)
      if (!at || drag.current) return
      drag.current = { pointer: event.pointerId, degrees: degreesOf(at.x, at.y), x: event.clientX, y: event.clientY, moved: false }
    },
    move(event: PointerEvent<SVGGElement>) {
      const held = drag.current
      if (held?.pointer !== event.pointerId) return
      held.moved ||= Math.hypot(event.clientX - held.x, event.clientY - held.y) >= dragThresholdPx
      const at = held.moved ? pointerAt(event) : undefined
      if (!at || Math.hypot(at.x, at.y) * at.pxPerMm < deadCentrePx) return
      const degrees = degreesOf(at.x, at.y)
      const turned = sweptAngle(held.degrees, degrees)
      held.degrees = degrees
      if (turned) onTurn(turned)
    },
    end(event: PointerEvent<SVGGElement>) {
      const held = drag.current
      if (held?.pointer !== event.pointerId) return
      drag.current = null
      if (!held.moved && event.type === "pointerup") onTap(pointerAt(event)?.right ? 1 : -1)
    },
  }
}
