export type OrientedBox = { x: number; y: number; width: number; height: number; angle: number }
export type Point = { x: number; y: number }

export function boxCorners({ x, y, width, height, angle }: OrientedBox): Point[] {
  const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180)
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({
    x: x + (i * width * c - j * height * s) / 2, y: y + (i * width * s + j * height * c) / 2,
  }))
}

export function penetration(a: OrientedBox, b: OrientedBox) {
  const first = boxCorners(a), second = boxCorners(b)
  return Math.min(...[a.angle, a.angle + 90, b.angle, b.angle + 90].map(angle => {
    const x = Math.cos(angle * Math.PI / 180), y = Math.sin(angle * Math.PI / 180)
    const span = (points: Point[]) => points.map(p => p.x * x + p.y * y)
    const [u, v] = [span(first), span(second)]
    return Math.min(Math.max(...u), Math.max(...v)) - Math.max(Math.min(...u), Math.min(...v))
  }))
}

function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

export function outsideBy(p: Point, contour: readonly Point[]) {
  let inside = false, distance = Infinity
  contour.forEach((a, i) => {
    const b = contour[(i + 1) % contour.length]
    distance = Math.min(distance, segmentDistance(p, a, b))
    if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  })
  return inside ? -distance : distance
}

const sampleStep = .25

export function overhang(box: OrientedBox, contour: readonly Point[]) {
  const corners = boxCorners(box)
  return Math.max(...corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length]
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / sampleStep))
    return Array.from({ length: steps }, (_, k) => outsideBy({ x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps }, contour))
  }))
}
