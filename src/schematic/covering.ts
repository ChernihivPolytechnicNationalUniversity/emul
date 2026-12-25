import { bodiesOf, segmentBox } from "./body-crossing"
import { GRID } from "./geometry"
import { BoxIndex } from "./spatial"
import type { PlacedObject, Point } from "./types"
import type { Box } from "./wires/pressed-route"
import { contains, samePoint } from "./wires/segment"

const BUCKET = 16 * GRID

type Quad = { readonly corners: readonly Point[]; readonly box: Box }

function isInside(corners: readonly Point[], p: Point) {
  let side = 0
  return corners.every((a, i) => {
    const b = corners[(i + 1) % corners.length]
    const cross = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
    if (!cross || (side && cross !== side)) return false
    side = cross
    return true
  })
}

export const outlinesOf = (objects: readonly PlacedObject[]): Quad[] =>
  bodiesOf(objects).flatMap((body) =>
    body.contour.map((corners) => {
      const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)]
      return { corners, box: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } }
    }),
  )

export function coveredBy(objects: readonly PlacedObject[]) {
  const quads = new BoxIndex(outlinesOf(objects), (q) => q.box, BUCKET)
  const leads = new BoxIndex(bodiesOf(objects).flatMap((body) => body.leads.map(([a, b]) => ({ a, b }))), segmentBox, BUCKET)
  return (p: Point) => {
    const spot = { x: p.x, y: p.y, w: 0, h: 0 }
    return quads.some(spot, (q) => isInside(q.corners, p)) || leads.some(spot, (lead) => contains(lead, p) && !samePoint(lead.a, p))
  }
}

export function partsOver(objects: readonly PlacedObject[]) {
  const quads = new BoxIndex(objects.flatMap((o) => outlinesOf([o]).map((quad) => ({ quad, id: o.id }))), ({ quad }) => quad.box, BUCKET)
  const leads = new BoxIndex(bodiesOf(objects).flatMap((body) => body.leads.map(([a, b]) => ({ a, b, id: body.object.id }))), segmentBox, BUCKET)
  return (p: Point): ReadonlySet<string> => {
    const spot = { x: p.x, y: p.y, w: 0, h: 0 }
    const over = new Set<string>()
    quads.some(spot, ({ quad, id }) => isInside(quad.corners, p) && over.add(id) === null)
    leads.some(spot, (lead) => contains(lead, p) && !samePoint(lead.a, p) && over.add(lead.id) === null)
    return over
  }
}
