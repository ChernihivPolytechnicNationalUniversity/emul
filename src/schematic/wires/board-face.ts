import { focusItems } from "../boards/focus"
import { boardLayoutOf } from "../boards/seal"
import { framePoint, objectRect, orientationOf, type Rect } from "../geometry"
import { GRID } from "../grid"
import { getDef } from "../registry"
import type { ComponentDef, PlacedObject, Point } from "../types"
import { MM_PER_CELL } from "../usb-connectors"
import type { Wiring } from "../wire-edits"

type Face = { readonly def: ComponentDef; readonly board: Rect; readonly printed: readonly Rect[] }

const faces = new WeakMap<PlacedObject, Face>()

function around(points: readonly Point[]): Rect {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)]
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

function faceOf(object: PlacedObject): Face | null {
  const def = getDef(object.def)
  if (!def?.pinsAreSockets) return null
  const known = faces.get(object)
  if (known?.def === def) return known
  const layout = boardLayoutOf(def)
  const printed = !layout ? [] : focusItems(layout, def).map(({ box }) =>
    around([-0.5, 0.5].map((side) => {
      const corner = framePoint(def, orientationOf(object), { x: (box.x + side * box.width) / MM_PER_CELL, y: (box.y + side * box.height) / MM_PER_CELL })
      return { x: object.x + corner.x * GRID, y: object.y + corner.y * GRID }
    })))
  const face = { def, board: objectRect(object, GRID), printed }
  faces.set(object, face)
  return face
}

export type BoardFace = Pick<Face, "board" | "printed">

export const facesIn = (wiring: Wiring, box: Rect): BoardFace[] => wiring.index.spatial.query(box).flatMap((object) => faceOf(object) ?? [])

function lengthInside(a: Point, b: Point, { x, y, w, h }: Rect): number {
  const level = a.y === b.y
  if (level ? a.y <= y || a.y >= y + h : a.x <= x || a.x >= x + w) return 0
  const [from, to, low, high] = level ? [a.x, b.x, x, x + w] : [a.y, b.y, y, y + h]
  return Math.max(0, Math.min(Math.max(from, to), high) - Math.max(Math.min(from, to), low))
}

export type OverBoards = { readonly length: number; readonly printed: number }

export function overBoards(wiring: Wiring, points: readonly Point[]): OverBoards {
  const legs = points.slice(1).map((b, i) => [points[i], b] as const)
  const found = facesIn(wiring, around(points))
  const lengthOver = (box: Rect) => legs.reduce((sum, [a, b]) => sum + lengthInside(a, b, box), 0)
  return {
    length: found.reduce((sum, { board }) => sum + lengthOver(board), 0),
    printed: found.reduce((sum, { printed }) => sum + printed.filter((box) => lengthOver(box) > 0).length, 0),
  }
}
