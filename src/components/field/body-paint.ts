import { partKey, type BodyShape, type ComponentDef, type PartState } from "@/schematic/types"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { partInitial } from "@/schematic/registry"
import { switchClosed } from "@/schematic/switch-position"
import { SOON_BLUR_CELLS, soonInset } from "../../schematic/soon.ts"
import type { FieldPalette } from "./field-palette"

const SYMBOL_STROKE_PX = 2
const HAIRLINE_PX = 1

export { SOON_BLUR_CELLS }

const NONE: readonly string[] = []

export function closedContacts(def: ComponentDef, id: string, parts?: Record<string, PartState>, live?: Record<string, PartState>): readonly string[] {
  if (!def.parts.length || boardLayoutOf(def)) return NONE
  const closed: string[] = []
  for (const part of def.parts) {
    if (part.type !== "button" && part.type !== "switch") continue
    const key = partKey(id, part.id)
    const state = live?.[key] ?? parts?.[key] ?? partInitial(def, part.id)
    if (switchClosed(part.type === "button" ? "pressed" : "on", state)) closed.push(part.id)
  }
  return closed
}

export function contactShape(shape: BodyShape, closed: readonly string[]): BodyShape {
  return shape.type === "path" && shape.pressed && closed.includes(shape.pressed.part) ? { ...shape, d: shape.pressed.d } : shape
}
const SOON_PX_PER_CELL = 14

type Text = Extract<BodyShape, { type: "text" }>
type Soon = Extract<BodyShape, { type: "soon" }>

export const textBoost = (shape: Text, boost: number, growth = 1) => (shape.printed ? Math.min(boost, growth) : boost)

export const textFont = (shape: Text, palette: FieldPalette) => (shape.mono ? palette.text.mono : palette.text.sans)

export const textColor = (shape: Text, palette: FieldPalette) => (shape.inverse ? palette.text.inverse : shape.muted ? palette.text.muted : palette.text.plain)

function scaledPath(d: string, grid: number) {
  const scaled = new Path2D()
  scaled.addPath(new Path2D(d), new DOMMatrix().scale(grid, grid))
  return scaled
}

function paintArt(context: CanvasRenderingContext2D, shape: Extract<BodyShape, { type: "art" }>, grid: number, scale: number, palette: FieldPalette) {
  const path = scaledPath(shape.d, grid)
  if (!shape.fill) {
    context.fillStyle = shape.muted ? palette.text.muted : palette.text.plain
    context.fill(path)
    return
  }
  const paint = palette.body[shape.fill]
  if (paint.fill) {
    context.fillStyle = paint.fill
    context.fill(path)
  }
  if (paint.stroke) {
    context.strokeStyle = paint.stroke
    context.lineWidth = HAIRLINE_PX / scale
    context.stroke(path)
  }
}

export function paintShape(context: CanvasRenderingContext2D, shape: BodyShape, grid: number, scale: number, palette: FieldPalette) {
  if (shape.type === "text") return
  if (shape.type === "soon") {
    paintSoon(context, shape, grid, palette)
    return
  }
  if (shape.type === "art") {
    paintArt(context, shape, grid, scale, palette)
    return
  }
  const paint = palette.body[shape.fill ?? "none"]
  if (shape.type === "path") {
    const scaled = scaledPath(shape.d, grid)
    if (shape.fill && paint.fill) {
      context.fillStyle = paint.fill
      context.fill(scaled)
    }
    const stroke = shape.muted ? palette.mutedStroke : palette.symbolStroke
    if (stroke) {
      context.strokeStyle = stroke
      context.lineWidth = SYMBOL_STROKE_PX / scale
      context.lineCap = "round"
      context.lineJoin = "round"
      context.stroke(scaled)
    }
    return
  }
  context.beginPath()
  if (shape.type === "rect") context.roundRect(shape.x * grid, shape.y * grid, shape.w * grid, shape.h * grid, (shape.rx ?? 0) * grid)
  else context.arc(shape.cx * grid, shape.cy * grid, shape.r * grid, 0, Math.PI * 2)
  if (paint.fill) {
    context.fillStyle = paint.fill
    context.fill()
  }
  if (paint.stroke) {
    context.strokeStyle = paint.stroke
    context.lineWidth = HAIRLINE_PX / scale
    context.stroke()
  }
}

function paintPlainText(context: CanvasRenderingContext2D, shape: Text, grid: number, palette: FieldPalette) {
  context.save()
  context.translate(shape.x * grid, shape.y * grid)
  if (shape.rotate) context.rotate((shape.rotate * Math.PI) / 180)
  context.font = `${(shape.size ?? 0.4) * grid}px ${textFont(shape, palette)}`
  context.textAlign = shape.anchor === "start" ? "start" : shape.anchor === "end" ? "end" : "center"
  context.textBaseline = "middle"
  context.fillStyle = textColor(shape, palette)
  context.fillText(shape.text, 0, 0)
  context.restore()
}

function makeCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    return canvas
  }
  return new OffscreenCanvas(width, height)
}

type SoonImage = HTMLCanvasElement | OffscreenCanvas

const soonImages = new WeakMap<Soon, Map<string, SoonImage>>()

function soonImage(shape: Soon, palette: FieldPalette): SoonImage | null {
  const byTheme = soonImages.get(shape) ?? new Map<string, SoonImage>()
  soonImages.set(shape, byTheme)
  const cached = byTheme.get(palette.theme)
  if (cached) return cached
  const width = Math.max(1, Math.ceil(shape.w * SOON_PX_PER_CELL))
  const height = Math.max(1, Math.ceil(shape.h * SOON_PX_PER_CELL))
  const sharp = makeCanvas(width, height)
  const sharpContext = sharp.getContext("2d") as CanvasRenderingContext2D | null
  const blurred = makeCanvas(width, height)
  const context = blurred.getContext("2d") as CanvasRenderingContext2D | null
  if (!sharpContext || !context) return null
  sharpContext.translate(-shape.x * SOON_PX_PER_CELL, -shape.y * SOON_PX_PER_CELL)
  for (const child of shape.body) {
    if (child.type === "text") paintPlainText(sharpContext, child, SOON_PX_PER_CELL, palette)
    else paintShape(sharpContext, child, SOON_PX_PER_CELL, 1, palette)
  }
  const blurPx = SOON_BLUR_CELLS * SOON_PX_PER_CELL
  context.filter = `blur(${blurPx}px)`
  context.drawImage(sharp, 0, 0)
  const mask = makeCanvas(width, height)
  const maskContext = mask.getContext("2d") as CanvasRenderingContext2D | null
  if (maskContext) {
    const inset = soonInset(blurPx, width, height)
    maskContext.filter = `blur(${blurPx}px)`
    maskContext.fillStyle = "#fff"
    maskContext.fillRect(inset, inset, width - 2 * inset, height - 2 * inset)
    context.filter = "none"
    context.globalCompositeOperation = "destination-in"
    context.drawImage(mask, 0, 0)
    context.globalCompositeOperation = "source-over"
  }
  byTheme.set(palette.theme, blurred)
  return blurred
}

function paintSoon(context: CanvasRenderingContext2D, shape: Soon, grid: number, palette: FieldPalette) {
  const image = soonImage(shape, palette)
  if (image) context.drawImage(image, shape.x * grid, shape.y * grid, shape.w * grid, shape.h * grid)
}
