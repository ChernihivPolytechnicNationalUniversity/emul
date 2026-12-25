import type { Point } from "@/schematic/oriented-box"
import { outlinePieces } from "@/schematic/outline-points"
import { at, multiply, walk, type Matrix } from "./markup-frame"

export type ShapeForm = "round" | "block" | "outline"
export type DrawnShape = { form: ShapeForm; x: number; y: number; w: number; h: number }

const numbers = (text = "") => (text.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number)

const pairs = (values: number[]): Point[] => Array.from({ length: values.length / 2 }, (_, i) => ({ x: values[2 * i], y: values[2 * i + 1] }))

const throughControls = (path: string) => path.replace(/[CS]([^A-Za-z]+)/g, (_, points: string) => "L" + points)

const corners = (x: number, y: number, w: number, h: number): Point[] => pairs([x, y, x + w, y, x + w, y + h, x, y + h])

const ring = (x: number, y: number, rx: number, ry: number): Point[] =>
  Array.from({ length: 32 }, (_, i) => ({ x: x + rx * Math.cos(i * Math.PI / 16), y: y + ry * Math.sin(i * Math.PI / 16) }))

function piecesOf(tag: string, attributes: Record<string, string>): Point[][] {
  const [x, y, w, h, cx, cy, r, rx, ry, x1, y1, x2, y2] =
    ["x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2"].map(name => Number(attributes[name] ?? 0))
  switch (tag) {
    case "rect": return [corners(x, y, w, h)]
    case "circle": return [ring(cx, cy, r, r)]
    case "ellipse": return [ring(cx, cy, rx, ry)]
    case "line": return [pairs([x1, y1, x2, y2])]
    case "path": return outlinePieces(throughControls(attributes.d ?? ""))
    case "polyline":
    case "polygon": return [pairs(numbers(attributes.points))]
  }
  return []
}

const areaOf = (points: Point[]) => Math.abs(points.reduce((sum, p, i) => {
  const next = points[(i + 1) % points.length]
  return sum + p.x * next.y - next.x * p.y
}, 0)) / 2

export function shapeOf(pieces: Point[][]): DrawnShape | undefined {
  const points = pieces.flat()
  if (!points.length) return
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const left = Math.min(...xs), top = Math.min(...ys)
  const w = Math.max(...xs) - left, h = Math.max(...ys) - top
  const filled = Math.max(...pieces.map(areaOf)) / (w * h || 1)
  const even = Math.max(w, h) < 1.1 * Math.min(w, h)
  const form = even && filled > .74 && filled < .83 ? "round" : filled > .85 ? "block" : "outline"
  return { form, x: left + w / 2, y: top + h / 2, w, h }
}

const unseen = ({ fill, stroke, opacity }: Record<string, string>) => fill === "transparent" || opacity === "0" || fill === "none" && (stroke ?? "none") === "none"

export function drawnShapes(markup: string, place: Matrix): DrawnShape[] {
  const shapes: DrawnShape[] = []
  walk(markup.replace(/<(defs|clipPath|mask|pattern)\b.*?<\/\1>/gs, ""), (tag, attributes, frame) => {
    if (unseen(attributes)) return
    const inPlace = multiply(place, frame)
    const shape = shapeOf(piecesOf(tag, attributes).map(piece => piece.map(p => at(inPlace, p.x, p.y))))
    if (shape) shapes.push(shape)
  })
  return shapes
}
