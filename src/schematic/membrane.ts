import type { Tier } from "./detail.ts"
import { box, measured, paint, type PartShape } from "./part-shape.ts"
import { caseSizes } from "./part-standard.ts"
import { MM_PER_CELL } from "./usb-connectors.ts"

export const keySize = 12
export const keypadTail = 88

const keyPitch = { x: 14.7, y: 14.2 }
const lines = 8
const ribbonWidth = 20
const socketLength = 15
const frameInset = 2.5

export function membraneSize(width: number, height: number, tail: number) {
  measured("Sheet width", width, ribbonWidth, 200)
  measured("Sheet height", height, ribbonWidth, 200)
  measured("Tail length", tail, socketLength, 300)
  return { width, height: height + tail }
}

const lineX = (index: number) => (index - (lines - 1) / 2) * MM_PER_CELL

export function membraneContacts(width: number, height: number, tail: number) {
  const y = (membraneSize(width, height, tail).height - socketLength) / 2
  return Array.from({ length: lines }, (_, i) => ({ x: lineX(i), y }))
}

export function membraneShapes(width: number, height: number, tail: number, tier: Tier): PartShape[] {
  const bottom = membraneSize(width, height, tail).height / 2
  const sheetY = -tail / 2, tailY = bottom - tail / 2
  const shapes = [box("tail", 0, tailY, ribbonWidth, tail, .4, paint.metal, paint.edge)]
  const exposed = tail - socketLength
  if (tier === "full" && exposed > 0) shapes.push(...Array.from({ length: lines }, (_, i) =>
    box("trace", lineX(i), bottom - tail + exposed / 2, .9, exposed, 0, paint.lead)))
  if (tier !== "silhouette") shapes.push(box("socket", 0, bottom - socketLength / 2, ribbonWidth, socketLength, .5, paint.ink))
  shapes.push(box("case", 0, sheetY, width, height, 2, paint.soft, paint.edge))
  if (tier === "full") shapes.push(box("frame", 0, sheetY, width - 2 * frameInset, height - 2 * frameInset, 1.2, "none", paint.lead))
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
