import type { Rect } from "@/schematic/geometry"
import type { PlacedObject } from "@/schematic/types"

/** What a label canvas last painted: its surface, the objects on it, and each object's pins left bare. */
export type Drawn = { surface: string; objects: readonly PlacedObject[]; bare: ReadonlyMap<string, string> }

/**
 * The part of the canvas to paint again: where the objects that went, came or changed are drawn
 * now, and where a changed one was drawn before, so that what it leaves uncovered is cleared too
 * (a breadboard made shorter, a part turned in place).
 */
export function changedArea(
  { objects: before, bare: bareBefore }: Drawn,
  after: readonly PlacedObject[],
  bareAfter: ReadonlyMap<string, string>,
  placed: (object: PlacedObject) => Rect | null,
): Rect | "nothing" | "everything" {
  const now = new Set(after.map((o) => o.id))
  const was = new Map(before.map((o) => [o.id, o]))
  const areas: PlacedObject[] = []
  let changed = 0
  for (const object of before) {
    if (now.has(object.id)) continue
    changed++
    areas.push(object)
  }
  for (const object of after) {
    const old = was.get(object.id)
    if (old === object && bareBefore.get(object.id) === bareAfter.get(object.id)) continue
    changed++
    areas.push(object)
    if (old && old !== object) areas.push(old)
  }
  if (changed === 0) return "nothing"
  if (changed > before.length / 4) return "everything"
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const object of areas) {
    const at = placed(object)
    if (!at) return "everything"
    minX = Math.min(minX, at.x)
    minY = Math.min(minY, at.y)
    maxX = Math.max(maxX, at.x + at.w)
    maxY = Math.max(maxY, at.y + at.h)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}
