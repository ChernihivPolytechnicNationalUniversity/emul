import { SOON_SHAPE_LIMIT, soonColors, soonKinds, soonShapes, type SoonShape } from "../schematic/soon.ts"

export function encodeSoonDrawing(shapes: readonly SoonShape[]) {
  return soonShapes(shapes).map(({ kind, color, x1, y1, x2, y2 }) => {
    const shade = color ? soonColors.indexOf(color) + 1 : 0
    const coordinates = [x1, y1, x2, y2].map(n => Math.round(n * 10))
    return [kind, shade, ...coordinates].join("-")
  }).join("_")
}

export function decodeSoonDrawing(value: string): SoonShape[] {
  if (typeof value !== "string" || !value) return []
  const items = value.split("_", SOON_SHAPE_LIMIT).map(part => {
    const [kind, ...fields] = part.split("-")
    if (!soonKinds.some(k => k === kind) || fields.length !== 5 || fields.some(s => !/^\d{1,4}$/.test(s))) return
    const [shade, x1, y1, x2, y2] = fields.map(Number)
    if (shade > soonColors.length) return
    return { kind, color: soonColors[shade - 1], x1: x1 / 10, y1: y1 / 10, x2: x2 / 10, y2: y2 / 10 }
  })
  return soonShapes(items)
}
