export type OrientedBox = { x: number; y: number; width: number; height: number; angle: number; round?: true }
export type Point = { x: number; y: number }

export function turnedBy(angle: number, about: Point = { x: 0, y: 0 }) {
  const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180)
  return ({ x, y }: Point): Point => ({ x: about.x + (x * c - y * s), y: about.y + (x * s + y * c) })
}

export function boxCorners({ x, y, width, height, angle }: OrientedBox): Point[] {
  const at = turnedBy(angle, { x, y })
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => at({ x: i * width / 2, y: j * height / 2 }))
}

const circleSides = 48

export function boxOutline(box: OrientedBox): Point[] {
  if (!box.round) return boxCorners(box)
  return Array.from({ length: circleSides }, (_, i) => {
    const turn = 2 * Math.PI * i / circleSides
    return { x: box.x + box.width / 2 * Math.cos(turn), y: box.y + box.width / 2 * Math.sin(turn) }
  })
}

function outsideBox(p: Point, { x, y, width, height, angle }: OrientedBox) {
  const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180)
  const across = Math.abs((p.x - x) * c + (p.y - y) * s) - width / 2
  const along = Math.abs((p.y - y) * c - (p.x - x) * s) - height / 2
  return Math.hypot(Math.max(across, 0), Math.max(along, 0)) + Math.min(Math.max(across, along), 0)
}

export function penetration(a: OrientedBox, b: OrientedBox): number {
  if (a.round && b.round) return (a.width + b.width) / 2 - Math.hypot(a.x - b.x, a.y - b.y)
  if (a.round) return a.width / 2 - outsideBox(a, b)
  if (b.round) return penetration(b, a)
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

function crossingDepth(a: Point, b: Point, width: number, height: number) {
  let from = 0, to = 1
  const lanes = [[a.x, b.x - a.x, width / 2], [a.y, b.y - a.y, height / 2]]
  for (const [at, run, half] of lanes) {
    if (!run && Math.abs(at) >= half) return 0
    if (!run) continue
    const ends = [(-half - at) / run, (half - at) / run]
    from = Math.max(from, Math.min(...ends))
    to = Math.min(to, Math.max(...ends))
  }
  if (from >= to) return 0
  const inside = (t: number) => Math.min(...lanes.map(([at, run, half]) => half - Math.abs(at + run * t)))
  const turns = lanes.flatMap(([at, run]) => run ? [-at / run] : [])
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * (to - from) / contourStep))
  const walk = Array.from({ length: steps + 1 }, (_, i) => from + (to - from) * i / steps)
  return Math.max(...[...walk, ...turns.filter(t => t > from && t < to)].map(inside))
}

const contourStep = .05

function inkInCircle(pieces: readonly (readonly Point[])[], circle: OrientedBox) {
  const edges = pieces.flatMap(piece => piece.map((a, i) => [a, piece[(i + 1) % piece.length]] as const))
  const covered = pieces.filter(piece => outsideBy(circle, piece) < 0).length % 2 === 1
  if (covered) return circle.width / 2
  return Math.max(0, circle.width / 2 - Math.min(...edges.map(([a, b]) => segmentDistance(circle, a, b))))
}

export function inkInside(pieces: readonly (readonly Point[])[], box: OrientedBox) {
  if (box.round) return inkInCircle(pieces, box)
  const c = Math.cos(box.angle * Math.PI / 180), s = Math.sin(box.angle * Math.PI / 180)
  const local = pieces.map(piece => piece.map(p => ({ x: (p.x - box.x) * c + (p.y - box.y) * s, y: (p.y - box.y) * c - (p.x - box.x) * s })))
  const edges = local.flatMap(piece => piece.map((a, i) => [a, piece[(i + 1) % piece.length]] as const))
  const crossed = Math.max(0, ...edges.map(([a, b]) => crossingDepth(a, b, box.width, box.height)))
  const covered = edges.filter(([a, b]) => a.y > 0 !== b.y > 0 && 0 < (b.x - a.x) * -a.y / (b.y - a.y) + a.x).length % 2 === 1
  return covered ? Math.max(crossed, Math.min(box.width, box.height) / 2) : crossed
}

export function overhang(box: OrientedBox, contour: readonly Point[]) {
  const corners = boxOutline(box)
  return Math.max(...corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length]
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / sampleStep))
    return Array.from({ length: steps }, (_, k) => outsideBy({ x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps }, contour))
  }))
}
