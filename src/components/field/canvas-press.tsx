import { useCallback, useEffect, useRef, useState, type ComponentProps, type PointerEvent as ReactPointerEvent } from "react"
import { flushSync } from "react-dom"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { isControl } from "@/schematic/boards/controls"
import { partBoxes } from "@/schematic/boards/focus"
import { inFrame } from "@/schematic/boards/layout"
import { bodyBounds } from "@/schematic/body"
import { framePoint, orientationOf, type Point } from "@/schematic/geometry"
import { rotatedSize } from "@/schematic/part-label"
import { getDef } from "@/schematic/registry"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { ComponentView } from "./ComponentView"

type Box = { x: number; y: number; w: number; h: number }
type Drawing = Pick<ComponentProps<typeof ComponentView>, "grid" | "detail" | "parts" | "sim" | "onPartChange" | "mayTurn">
type Pressed = { by: "control" } | { by: "body"; object: string } | undefined

const GRIP_CELLS = 2
const NOTHING: readonly PlacedObject[] = []
const ignore = () => {}

const controlsOf = new WeakMap<ComponentDef, readonly Box[]>()

function controlBoxes(def: ComponentDef): readonly Box[] {
  const known = controlsOf.get(def)
  if (known) return known
  const layout = boardLayoutOf(def)
  const boxes = layout
    ? inFrame(layout).filter((part) => isControl(part)).flatMap((part) => partBoxes(part, def).map((box) => {
        const { width, height } = rotatedSize(box.width, box.height, box.angle)
        return { x: (box.x - width / 2) / MM_PER_CELL, y: (box.y - height / 2) / MM_PER_CELL, w: width / MM_PER_CELL, h: height / MM_PER_CELL }
      }))
    : []
  controlsOf.set(def, boxes)
  return boxes
}

function isOver(object: PlacedObject, boxes: readonly Box[], at: Point, grid: number) {
  const def = getDef(object.def)!
  const orientation = orientationOf(object)
  const reaches = (p: number, q: number, v: number) => v >= Math.min(p, q) - GRIP_CELLS && v <= Math.max(p, q) + GRIP_CELLS
  return boxes.some((box) => {
    const a = framePoint(def, orientation, box)
    const b = framePoint(def, orientation, { x: box.x + box.w, y: box.y + box.h })
    return reaches(a.x, b.x, (at.x - object.x) / grid) && reaches(a.y, b.y, (at.y - object.y) / grid)
  })
}

const controlUnder = (object: PlacedObject, at: Point, grid: number) => {
  const def = getDef(object.def)
  return !!def && isOver(object, controlBoxes(def), at, grid)
}
const bodyUnder = (object: PlacedObject, at: Point, grid: number) => {
  const def = getDef(object.def)
  return !!def && isOver(object, [bodyBounds(def)], at, grid)
}

const holdsPointer = (target: Element, pointer: number, layer: Element) => {
  for (let node: Element | null = target; node && node !== layer; node = node.parentElement) if (node.hasPointerCapture(pointer)) return true
  return false
}

export function useCanvasPress({ grid, ...drawing }: Drawing) {
  const [objects, hold] = useState(NOTHING)
  const layer = useRef<HTMLDivElement>(null)
  const pressedBody = useRef<string>(undefined)
  const missed = useRef(false)
  const passing = useRef(false)
  const held = useRef<{ end: () => void; dropClick: () => void } | null>(null)

  useEffect(() => () => held.current?.end(), [])

  const press = useCallback((event: ReactPointerEvent, at: Point, near: readonly PlacedObject[]): Pressed => {
    held.current?.end()
    if (!near.some((object) => controlUnder(object, at, grid))) return
    flushSync(() => hold(near.filter((object) => controlUnder(object, at, grid) || bodyUnder(object, at, grid))))
    const drawn = layer.current!
    const topmost = (x: number, y: number) => document.elementsFromPoint(x, y).find((node) => node !== drawn && drawn.contains(node))
    const target = topmost(event.clientX, event.clientY)
    pressedBody.current = undefined
    missed.current = false
    passing.current = true
    target?.dispatchEvent(new PointerEvent("pointerdown", event.nativeEvent))
    passing.current = false
    if (!target || missed.current || pressedBody.current) {
      hold(NOTHING)
      return pressedBody.current ? { by: "body", object: pressedBody.current } : undefined
    }

    const { pointerId } = event
    let clicks = !holdsPointer(target, pointerId, drawn)
    const stop = new AbortController()
    const end = () => {
      stop.abort()
      held.current = null
      hold(NOTHING)
    }
    const lift = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return
      if (clicks && up.type === "pointerup" && topmost(up.clientX, up.clientY) === target)
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: up.clientX, clientY: up.clientY }))
      stop.abort()
      setTimeout(() => { if (held.current === mine) end() })
    }
    const mine = { end, dropClick: () => { clicks = false } }
    held.current = mine
    window.addEventListener("mousedown", (down) => down.preventDefault(), { capture: true, signal: stop.signal })
    window.addEventListener("pointerup", lift, { capture: true, signal: stop.signal })
    window.addEventListener("pointercancel", lift, { capture: true, signal: stop.signal })
    return { by: "control" }
  }, [grid])

  const onBody = (event: ReactPointerEvent, id: string) => {
    event.stopPropagation()
    pressedBody.current ??= id
  }

  return {
    press,
    isPassing: () => passing.current,
    dropClick: () => held.current?.dropClick(),
    layer: objects.length > 0 && (
      <div ref={layer} data-slot="canvas-press" className="absolute top-0 left-0 opacity-0" onPointerDown={(event) => {
        event.stopPropagation()
        missed.current = true
      }}>
        {objects.map((object) => (
          <ComponentView key={object.id} object={object} grid={grid} {...drawing} sheeted={false} selected={false}
            onBodyPointerDown={onBody} onBodyPointerMove={ignore} onBodyPointerUp={ignore} onBodyContextMenu={ignore} />
        ))}
      </div>
    ),
  }
}
