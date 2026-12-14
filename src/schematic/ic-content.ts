import type { Product } from "@/sim/addressable/products"
import type { BodyShape, PartDef } from "./types"
import type { IcContent } from "./ic-symbol"

/** Counts and index order belong to the package, colours to the live simulation. */
export type LedShape = Exclude<Product["shape"], { kind: "driver" }>

export function ledContent(shape: LedShape): IcContent {
  const single = shape.kind === "pixel"
  const ring = shape.kind === "ring"
  const columns = shape.kind === "matrix" ? shape.columns : shape.kind === "stick" ? shape.count : 1
  const rows = shape.kind === "matrix" ? shape.rows : 1
  const count = ring ? shape.count : rows * columns
  if (![columns, rows, count].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid LED dimensions")
  const radius = ring ? Math.max(2, count / (2 * Math.PI)) : 0
  const size = single ? 1.3 : ring ? 0.75 : 0.8
  return {
    width: ring ? 2 * radius + 1.2 : columns - 1 + size,
    height: ring ? 2 * radius + 1.2 : rows - 1 + size,
    captionInside: ring,
    draw({ x, y, w, h }) {
      const cx = x + w / 2, cy = y + h / 2
      const body: BodyShape[] = ring ? [radius + 0.6, radius - 0.6].map(r => ({ type: "circle", cx, cy, r, fill: "none" })) : []
      const parts = Array.from({ length: count }, (_, index): PartDef => {
        const angle = (2 * Math.PI * index) / count - Math.PI / 2
        return {
          type: "pixel", id: "P" + index, label: single ? "" : "D" + (index + 1), index, size,
          x: ring ? cx + radius * Math.cos(angle) : x + size / 2 + (index % columns),
          y: ring ? cy + radius * Math.sin(angle) : y + size / 2 + Math.floor(index / columns),
        }
      })
      return { body, parts }
    },
  }
}
