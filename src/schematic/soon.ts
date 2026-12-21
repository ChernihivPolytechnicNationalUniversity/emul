import { GRID } from "./grid.ts"
import { MM_PER_CELL } from "./usb-connectors.ts"

export const SOON_BLUR_CELLS = .22
export const soonColors = ["Black", "Dark grey", "Grey", "Light grey"] as const
export type SoonColor = typeof soonColors[number]
export const soonKinds = ["Rectangle", "Ellipse", "Line"] as const
export const SOON_SHAPE_LIMIT = 24
export type SoonShape = {
  kind: typeof soonKinds[number]
  x1: number
  y1: number
  x2: number
  y2: number
  color?: SoonColor
}

export function soonShapes(value: unknown): SoonShape[] {
  if (!Array.isArray(value)) return []
  const percent = (n: number) => Math.min(100, Math.max(0, n))
  const result: SoonShape[] = []
  for (const item of value.slice(0, SOON_SHAPE_LIMIT)) {
    if (!item || !soonKinds.includes(item.kind)) continue
    const coordinates = [item.x1, item.y1, item.x2, item.y2]
    if (!coordinates.every(Number.isFinite)) continue
    const [x1, y1, x2, y2] = coordinates.map(percent)
    if (item.kind === "Line" ? x1 === x2 && y1 === y2 : x1 === x2 || y1 === y2) continue
    const shape: SoonShape = { kind: item.kind, x1, y1, x2, y2 }
    if (soonColors.includes(item.color)) shape.color = item.color
    result.push(shape)
  }
  return result
}

export function soonColor(value: unknown): SoonColor {
  return soonColors.find(color => color === value) ?? "Grey"
}

export function soonInset(blur: number, width: number, height: number) {
  return Math.min(blur * 1.5, width / 4, height / 4)
}

export type SoonTier = "full" | "simple" | "silhouette"
export type SoonArea = {
  width: number
  height: number
  angle: number
  color?: SoonColor
  shapes?: readonly SoonShape[]
  label: string
  pxPerMm: number
  tier?: SoonTier
}

export function soonTier(cellPx: number): SoonTier {
  return cellPx >= 12 ? "full" : cellPx >= 5 ? "simple" : "silhouette"
}

function dimension(n: number) {
  return Number.isFinite(n) ? Math.max(.3, Math.min(60, n)) : .3
}

export function soonLayout(area: SoonArea) {
  const width = dimension(area.width), height = dimension(area.height)
  const angle = Number.isFinite(area.angle) ? (area.angle % 360 + 360) % 360 : 0
  const px = Number.isFinite(area.pxPerMm) && area.pxPerMm > 0 ? area.pxPerMm : GRID / MM_PER_CELL
  const tier = area.tier ?? soonTier(px * MM_PER_CELL)
  const radians = angle * Math.PI / 180
  const square = Math.min(width, height) / (Math.abs(Math.sin(radians)) + Math.abs(Math.cos(radians)))
  const span = angle % 90 ? square : angle % 180 ? height : width
  const depth = angle % 90 ? square : angle % 180 ? width : height
  const label = area.label.trim()
  const font = Math.max(11 / px, Math.min(1.32, 18 / px, span / 6, depth / 4))
  const status = tier === "full" && span >= font * 5.8 && depth >= font * 2.5
  const room = Math.floor((span / font - 1.5) / .65)
  const letters = Array.from(label)
  const caption = !status || depth < font * 3.9 || room < 4 ? "" :
    letters.length <= room ? label : letters.slice(0, room - 1).join("") + "…"
  const icon = Math.min(span * .63, depth * .63, 1.6 * font)
  const blur = Math.min(SOON_BLUR_CELLS * MM_PER_CELL, width / 6, height / 6)
  const inset = soonInset(blur, width, height)
  const shapes = soonShapes(area.shapes)
  return { width, height, angle, color: soonColor(area.color), blur, inset, shapes, label, px, tier, span, depth, font, caption, status, icon }
}

export function soonBounds({ width, height, inset }: ReturnType<typeof soonLayout>) {
  return { w: width - 2 * inset, h: height - 2 * inset }
}
