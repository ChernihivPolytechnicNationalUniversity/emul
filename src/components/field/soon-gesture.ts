import type { SoonShape } from "@/schematic/soon"

type Point = { x: number; y: number }
type Grip = "first" | "last" | "move"
export type SoonGesture =
  | { mode: "draw"; kind: SoonShape["kind"] }
  | { mode: Grip; shape: SoonShape }

const clamp = (n: number, min = 0, max = 100) => Math.max(min, Math.min(max, Math.round(n * 10) / 10))

export function moveShape(shape: SoonShape, dx: number, dy: number): SoonShape {
  const { x1, y1, x2, y2 } = shape
  const x = clamp(dx, -Math.min(x1, x2), 100 - Math.max(x1, x2))
  const y = clamp(dy, -Math.min(y1, y2), 100 - Math.max(y1, y2))
  return { ...shape, x1: clamp(x1 + x), x2: clamp(x2 + x), y1: clamp(y1 + y), y2: clamp(y2 + y) }
}

export function stamp(kind: SoonShape["kind"], { x, y }: Point): SoonShape {
  const x1 = clamp(x - 12, 0, 76), y1 = clamp(y - 12, 0, 76)
  return { kind, x1, y1, x2: clamp(x1 + 24), y2: clamp(y1 + 24) }
}

function distinct(value: number, fixed: number) {
  return value !== fixed ? value : clamp(fixed === 100 ? 99.9 : fixed + .1)
}

function resize(shape: SoonShape, first: boolean, x: number, y: number): SoonShape {
  const fixedX = first ? shape.x2 : shape.x1
  const fixedY = first ? shape.y2 : shape.y1
  const line = shape.kind === "Line"
  const endX = line && y !== fixedY ? x : distinct(x, fixedX)
  const endY = line ? y : distinct(y, fixedY)
  return first ? { ...shape, x1: endX, y1: endY } : { ...shape, x2: endX, y2: endY }
}

export function shapeAt(gesture: SoonGesture, origin: Point, point: Point): SoonShape {
  if (gesture.mode === "draw") {
    const shape = { kind: gesture.kind, x1: clamp(origin.x), y1: clamp(origin.y), x2: 0, y2: 0 }
    return resize(shape, false, clamp(point.x), clamp(point.y))
  }
  const { shape, mode } = gesture
  const dx = point.x - origin.x, dy = point.y - origin.y
  if (mode === "move") return moveShape(shape, dx, dy)
  if (mode === "first") return resize(shape, true, clamp(shape.x1 + dx), clamp(shape.y1 + dy))
  return resize(shape, false, clamp(shape.x2 + dx), clamp(shape.y2 + dy))
}
