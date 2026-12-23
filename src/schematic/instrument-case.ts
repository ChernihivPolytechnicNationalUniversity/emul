import type { Tier } from "./detail.ts"
import { printLines, printScale, rotatedSize, type CasePrint } from "./part-label.ts"
import { box, measured, paint, type PartShape } from "./part-shape.ts"

const secondLine = .78

export function labelPlate(width: number, height: number) {
  const margin = height * .1
  const plate = width * .72
  return { x: margin - (width - plate) / 2, y: 0, width: plate, height: height - 2 * margin }
}

export function instrumentShapes(width: number, height: number, tier: Tier): PartShape[] {
  measured("Case width", width, 5, 200)
  measured("Case height", height, 5, 200)
  const shapes = [box("case", 0, 0, width, height, height * .08, paint.ink)]
  if (tier !== "silhouette") {
    const plate = labelPlate(width, height)
    shapes.push(box("plate", plate.x, plate.y, plate.width, plate.height, height * .05, paint.glass))
  }
  if (tier === "full") {
    const depth = height * .04, x = (width - depth) / 2
    shapes.push(box("socket", -x, 0, depth, height * .28, 0, paint.metal), box("header", x, 0, depth, height * .74, 0, paint.metal))
  }
  return shapes
}

export function instrumentPrint(width: number, height: number, mark: CasePrint) {
  const text = printLines(mark)
  if (!text.length) return null
  const plate = labelPlate(width, height)
  const { angle = 0, scale = printScale, x = 0, y = 0 } = mark
  const sizes = text.map((_, i) => i ? secondLine : 1)
  const leading = sizes.map(size => size * 1.2)
  const tall = leading.reduce((sum, line) => sum + line, 0)
  const block = rotatedSize(Math.max(...text.map((line, i) => line.length * .65 * sizes[i])), tall, angle)
  const size = Math.min(plate.width / block.width, plate.height / block.height) * .88 * scale / 100
  const room = (length: number, extent: number, shift: number) => Math.max(0, length - extent * size) / 2 * shift / 100
  let top = -tall / 2
  return {
    size, angle, x: plate.x + room(plate.width, block.width, x), y: room(plate.height, block.height, y),
    lines: text.map((line, i) => {
      const centre = top + leading[i] / 2
      top += leading[i]
      return { text: line, size: sizes[i] * size, y: centre * size }
    }),
  }
}
