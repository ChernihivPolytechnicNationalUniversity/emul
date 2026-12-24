import type { Tier } from "./detail.ts"
import { box, measured, paint, type PartShape } from "./part-shape.ts"
import { caseSizes } from "./part-standard.ts"
import { MM_PER_CELL } from "./usb-connectors.ts"

export const keySize = 12
export const keypadTail = 15

const keyPitch = { x: 14.7, y: 14.2 }
const lines = 8
const ribbonWidth = 20
export const nameEnd = 3.4 + MM_PER_CELL / 2
const frameInset = 2.5
const sheetRadius = 2
const headerEnd = { width: lines * MM_PER_CELL, height: MM_PER_CELL }

export function membraneSize(width: number, height: number, tail: number) {
  measured("Sheet width", width, ribbonWidth, 200)
  measured("Sheet height", height, ribbonWidth, 200)
  measured("Tail length", tail, nameEnd, 300)
  return { width, height: height + tail }
}

const lineX = (index: number) => (index - (lines - 1) / 2) * MM_PER_CELL

export function membraneContacts(width: number, height: number, tail: number) {
  const y = membraneSize(width, height, tail).height / 2
  return Array.from({ length: lines }, (_, i) => ({ x: lineX(i), y }))
}

export function membraneBoxes(width: number, height: number, tail: number) {
  const bottom = membraneSize(width, height, tail).height / 2
  return {
    sheet: { x: 0, y: -tail / 2, width, height },
    tail: { x: 0, y: bottom - tail / 2, width: ribbonWidth, height: tail },
  }
}

export function membraneOutline(width: number, height: number, tail: number) {
  const { height: bottom } = membraneSize(width, height, tail)
  const r = sheetRadius, arc = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`
  const [half, end] = [ribbonWidth / 2, headerEnd.width / 2], top = bottom - headerEnd.height / 2
  const across = (x: number) => width / 2 + x
  return `M${r} 0h${width - 2 * r}${arc(r, r)}v${height - 2 * r}${arc(-r, r)}H${across(half)}V${top}H${across(end)}v${headerEnd.height}H${across(-end)}V${top}H${across(-half)}V${height}H${r}${arc(-r, -r)}V${r}${arc(r, -r)}Z`
}

export function membraneShapes(width: number, height: number, tail: number, tier: Tier): PartShape[] {
  const { sheet, tail: ribbon } = membraneBoxes(width, height, tail)
  const bottom = ribbon.y + tail / 2, sheetY = sheet.y
  const shapes = [box("tail", 0, ribbon.y, ribbonWidth, tail, .4, paint.metal, paint.edge)]
  const exposed = tail - nameEnd
  if (tier === "full" && exposed > 0) shapes.push(...Array.from({ length: lines }, (_, i) =>
    box("trace", lineX(i), bottom - tail + exposed / 2, .9, exposed, 0, paint.lead)))
  shapes.push(box("case", 0, sheetY, width, height, sheetRadius, paint.soft, paint.edge))
  if (tier !== "silhouette") shapes.push(box("frame", 0, sheetY, width - 2 * frameInset, height - 2 * frameInset, 1.2, "none", paint.lead))
  return shapes
}

export function keypadKeys() {
  return [1, 2, 3, 4].flatMap(row => [1, 2, 3, 4].map(column => ({
    row, column, x: (column - 2.5) * keyPitch.x, y: (row - 2.5) * keyPitch.y - keypadTail / 2,
  })))
}

export function keyShapes(width: number, height: number, tier: Tier, pressed: boolean): PartShape[] {
  measured("Key width", width, 3, 60)
  measured("Key height", height, 3, 60)
  const radius = Math.min(width, height) * .117
  const shapes = [box("case", 0, 0, width, height, radius, pressed ? paint.ink : paint.metal, paint.edge)]
  if (tier === "full") shapes.push(box("frame", 0, 0, width - 1, height - 1, Math.max(0, radius - .5), "none", pressed ? paint.lead : paint.paper))
  return shapes
}

export function legendSize(width: number, height: number, legend: string) {
  return Math.min(height * .475, width * .8 / (Math.max(1, legend.length) * .65))
}

export const sheets = caseSizes.Membrane
export type MembranePackage = keyof typeof sheets
