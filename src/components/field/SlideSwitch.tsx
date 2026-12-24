import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react"
import { cn } from "cn"
import { type Tier } from "@/schematic/detail"
import { minTargetPx, onGrip, slideContact, slideFollow, slideHeld, slideKey, slideNearest, slideOffset, slidePress, slideShapes, slideStops, slideVertical, type SlideCase, type SlideHeading } from "@/schematic/slide-switch"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { caseInput } from "./case-input"

type Props = SlideCase & {
  name: string
  value: number
  names?: readonly string[]
  tier: Tier
  angle?: number
  viewRotation?: number
  mirror?: boolean
  label?: PartLabelSpec
  minHitSize?: number
  onChange?: (position: number) => void
}

type Shapes = ReturnType<typeof slideShapes>["body"]
type Press = {
  pointer: number
  clientX: number
  clientY: number
  x: number
  from: number
  contact: number
  grip: number | null
  dragging: boolean
  release: AbortController
}

const dragStartPx = 4

const Rects = ({ shapes }: { shapes: Shapes }) => shapes.map(({ role, x, y, width, height, ...paint }, i) =>
  <rect key={i} data-feature={role} x={x - width/2} y={y - height/2} width={width} height={height} {...paint} vectorEffect="non-scaling-stroke" />)

function placeOf(target: SVGGElement, { clientX, clientY }: { clientX: number; clientY: number }) {
  const matrix = target.getScreenCTM()
  if (!matrix) return
  const { x, y } = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse())
  return { x, y, pxPerMm: Math.hypot(matrix.a, matrix.b) }
}

export function SlideSwitch({ name, value, names = slideStops, tier, angle = 0, viewRotation = 0, mirror, label, minHitSize = 0, onChange, ...part }: Props) {
  const { print } = partLayout(part.width, part.height, angle, tier === "full" ? label : undefined)
  const { body, grip } = slideShapes(part, tier)
  const hitWidth = Math.max(part.width, minHitSize)
  const hitHeight = Math.max(part.height, minHitSize)
  const turn = angle + viewRotation
  const last = part.positions - 1
  const root = useRef<SVGGElement>(null)
  const knob = useRef<SVGGElement>(null)
  const press = useRef<Press | null>(null)
  const [heading, head] = useState<SlideHeading>(1)
  const [held, hold] = useState<number | null>(null)
  const live = !!onChange
  useEffect(() => () => press.current?.release.abort(), [])
  useEffect(() => {
    if (!live) return
    const keepPageStill = new AbortController()
    root.current?.addEventListener("touchstart", event => event.preventDefault(), { passive: false, signal: keepPageStill.signal })
    return () => keepPageStill.abort()
  }, [live])

  function move(next: number, from = value) {
    if (next === from) return
    head(next > from ? 1 : -1)
    onChange?.(next)
  }
  const input = caseInput(() => move(value === last ? 0 : value + 1))

  const heldAt = (grip: number, now: Press, at: { x: number; pxPerMm: number }) =>
    slideHeld(part, grip + (at.x - now.x) * slideFollow(part, at.pxPerMm))

  function touchContact(now: Press, next: number) {
    while (now.contact !== next) {
      const step = now.contact + Math.sign(next - now.contact)
      move(step, now.contact)
      now.contact = step
    }
  }
  function letGo() {
    const now = press.current
    press.current = null
    now?.release.abort()
    hold(null)
    return now
  }
  function cancel() {
    const now = letGo()
    if (now?.dragging && now.contact !== now.from) move(now.from, now.contact)
  }

  function pointerDown(event: PointerEvent<SVGGElement>) {
    if (event.button !== 0 || !event.isPrimary || press.current) return
    input.onPointerDown?.(event)
    const at = placeOf(event.currentTarget, event)
    if (!at) return
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.pointerType === "touch") event.currentTarget.focus({ preventScroll: true })
    const shown = new DOMMatrix(getComputedStyle(knob.current!).transform).e
    const release = new AbortController()
    window.addEventListener("keydown", key => {
      if (key.key !== "Escape") return
      key.preventDefault()
      key.stopPropagation()
      cancel()
    }, { capture: true, signal: release.signal })
    press.current = {
      pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: at.x, from: value, contact: value,
      grip: onGrip(part, value, at.x, minTargetPx / 2 / at.pxPerMm) ? shown : null, dragging: false, release,
    }
  }
  function pointerMove(event: PointerEvent<SVGGElement>) {
    const now = press.current
    if (now?.pointer !== event.pointerId || now.grip === null) return
    now.dragging ||= Math.hypot(event.clientX - now.clientX, event.clientY - now.clientY) >= dragStartPx
    const at = now.dragging && placeOf(event.currentTarget, event)
    if (!at) return
    const x = heldAt(now.grip, now, at)
    hold(x)
    touchContact(now, slideContact(part, now.contact, x))
  }
  function pointerUp(event: PointerEvent<SVGGElement>) {
    if (press.current?.pointer !== event.pointerId) return
    const now = letGo()!
    const at = placeOf(event.currentTarget, event)
    if (!at) return
    if (now.dragging) return touchContact(now, slideNearest(part, heldAt(now.grip!, now, at)))
    if (Math.abs(at.x) > hitWidth/2 || Math.abs(at.y) > hitHeight/2) return
    move(slidePress(part, value, now.x, { hitWidth, pxPerMm: at.pxPerMm, heading }))
  }
  function pointerLost(event: PointerEvent<SVGGElement>) {
    if (press.current?.pointer === event.pointerId) cancel()
  }
  function click(event: MouseEvent<SVGGElement>) {
    if (event.detail) event.stopPropagation()
    else input.onClick?.(event)
  }
  function keyDown(event: KeyboardEvent<SVGGElement>) {
    if (press.current) return
    input.onKeyDown?.(event)
    if (event.isDefaultPrevented() || event.ctrlKey || event.metaKey || event.altKey) return
    const next = slideKey(event.key, value, part.positions, turn, mirror)
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    move(next)
  }
  const state = part.positions === 2 ? { role: "switch", "aria-checked": value === 1 } as const : {
    role: "slider", "aria-valuemin": 1, "aria-valuemax": part.positions, "aria-valuenow": value + 1, "aria-valuetext": names[value],
    "aria-orientation": slideVertical(turn) ? "vertical" : "horizontal",
  } as const

  return <>
    <g ref={root} data-slide-switch="" data-position={slideStops[value]} data-tier={tier} aria-label={name}
      transform={`rotate(${angle}) scale(${mirror ? -1 : 1} 1)`} {...live ? state : { role: "img" }}
      className={live ? cn("case-control touch-none select-none", held === null ? "cursor-pointer" : "cursor-grabbing") : undefined}
      tabIndex={live ? 0 : undefined} onBlur={input.onBlur} onClick={live ? click : undefined} onKeyDown={live ? keyDown : undefined}
      onPointerDown={live ? pointerDown : undefined} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={pointerLost} onLostPointerCapture={pointerLost}>
      {live && <rect x={-hitWidth/2} y={-hitHeight/2} width={hitWidth} height={hitHeight} fill="transparent" />}
      <Rects shapes={body} />
      <g ref={knob} data-slide-grip="" data-held={held === null ? undefined : ""} style={{ transform: `translateX(${held ?? slideOffset(part, value)}px)` }}
        className={cn(held === null ? "transition-transform duration-300 ease-out motion-reduce:transition-none" : "transition-none",
          live && (held === null ? "cursor-grab" : "cursor-grabbing"))}>
        <Rects shapes={grip} />
      </g>
    </g>
    <PartLabel print={print} />
  </>
}
