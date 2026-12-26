import type { Point } from "@/schematic/types"
import type { WireSegment } from "@/schematic/wires/segment"

export type Box = { x: number; y: number; w: number; h: number }
type Priced = { readonly box: Box; readonly price: number }

export type Field = {
  readonly halfCell: number
  readonly priced: readonly Priced[]
  readonly closed: readonly Box[]
  readonly foreignPins: ReadonlySet<string>
  readonly foreignWires: readonly WireSegment[]
}

const STEP = 2
const OFF_GRID = 1
export const TURN = 5
const CROSSING = 3
const WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const

const spot = (x: number, y: number) => `${x},${y}`
const isInside = (x: number, y: number, { x: left, y: top, w, h }: Box) => x > left && x < left + w && y > top && y < top + h

function placesOn({ a, b }: Pick<WireSegment, "a" | "b">, halfCell: number): Point[] {
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / halfCell
  return Array.from({ length: Math.floor(steps) + 1 }, (_, i) => ({ x: a.x + Math.sign(b.x - a.x) * i * halfCell, y: a.y + Math.sign(b.y - a.y) * i * halfCell }))
}

function costsIn({ halfCell, priced, closed, foreignPins, foreignWires }: Field) {
  const [level, upright] = [new Set<string>(), new Set<string>()]
  for (const wire of foreignWires) {
    const places = placesOn(wire, halfCell)
    places.forEach(({ x, y }, i) => {
      const isEnd = i === 0 || i === places.length - 1
      if (isEnd || wire.a.y === wire.b.y) level.add(spot(x, y))
      if (isEnd || wire.a.y !== wire.b.y) upright.add(spot(x, y))
    })
  }
  const standing = (x: number, y: number) => STEP + ((x / halfCell) % 2 || (y / halfCell) % 2 ? OFF_GRID : 0) + Math.max(0, ...priced.filter(({ box }) => isInside(x, y, box)).map(({ price }) => price))
  const passing = (x: number, y: number, isLevel: boolean) => ((isLevel ? upright : level).has(spot(x, y)) ? CROSSING : 0)
  const isBlocked = (x: number, y: number, isLevel: boolean) => foreignPins.has(spot(x, y)) || (isLevel ? level : upright).has(spot(x, y)) || closed.some((box) => isInside(x, y, box))
  return { standing, passing, isBlocked }
}

export function costOf(leg: readonly WireSegment[], field: Field): number {
  const { standing, passing } = costsIn(field)
  const places = leg.flatMap((wire) => placesOn(wire, field.halfCell).map((at) => ({ at, isLevel: wire.a.y === wire.b.y })))
  const each = [...new Map(places.map(({ at }) => [spot(at.x, at.y), at])).values()]
  const [first] = each
  const crossings = places.reduce((sum, { at, isLevel }) => sum + passing(at.x, at.y, isLevel), 0)
  return each.reduce((sum, { x, y }) => sum + standing(x, y), 0) - standing(first.x, first.y) + crossings
}

function cheaperWay(from: readonly WireSegment[], to: readonly WireSegment[], isOpen: (at: Point) => boolean, field: Field, below: number): { cost: number; path: Point[]; instead: number } | null {
  const { halfCell } = field
  const { standing, passing, isBlocked } = costsIn(field)
  const placesOf = (wires: readonly WireSegment[]) => wires.flatMap((wire) => placesOn(wire, halfCell)).filter(isOpen)
  const aims = new Set(placesOf(to).map(({ x, y }) => spot(x, y)))
  const spare = below - 2 * TURN
  const buckets: { x: number; y: number; way: number; cost: number; key: string }[][] = [[]]
  const best = new Map<string, { cost: number; before: string | null; at: Point }>()
  const reach = (x: number, y: number, way: number, cost: number, before: string | null) => {
    const key = `${spot(x, y)},${way}`
    if (cost >= spare || cost >= (best.get(key)?.cost ?? Infinity)) return
    best.set(key, { cost, before, at: { x, y } })
    while (buckets.length <= cost) buckets.push([])
    buckets[cost].push({ x, y, way, cost, key })
  }
  for (const { x, y } of placesOf(from)) WAYS.forEach((_, way) => reach(x, y, way, 0, null))
  for (let cost = 0; cost < buckets.length; cost++)
    for (let state = buckets[cost].pop(); state; state = buckets[cost].pop()) {
      const { x, y, way, key } = state
      const known = best.get(key)!
      if (known.cost < cost) continue
      if (known.before && aims.has(spot(x, y))) {
        const path: Point[] = []
        for (let step: string | null = key; step; step = best.get(step)!.before) path.unshift(best.get(step)!.at)
        return { cost: cost + 2 * TURN, instead: below, path: path.filter((p, i) => !path[i - 1] || !path[i + 1] || !((path[i - 1].x === p.x && p.x === path[i + 1].x) || (path[i - 1].y === p.y && p.y === path[i + 1].y))) }
      }
      WAYS.forEach(([dx, dy], next) => {
        if ((next + 2) % 4 === way && known.before) return
        const [nx, ny] = [x + dx * halfCell, y + dy * halfCell]
        const isAim = aims.has(spot(nx, ny))
        if (!isAim && isBlocked(nx, ny, dy === 0)) return
        const turning = known.before && next !== way ? TURN : 0
        reach(nx, ny, next, cost + turning + standing(nx, ny) + passing(nx, ny, dy === 0), key)
      })
    }
  return null
}

export function cheaperTree(banks: readonly (readonly WireSegment[])[], isOpen: (at: Point) => boolean, field: Field, below: number): { cost: number; path: Point[]; instead: number } | null {
  let [joined, ...waiting] = banks.map((bank) => [...bank])
  const path: Point[] = []
  let cost = 0
  while (waiting.length) {
    const ways = waiting.flatMap((bank) => {
      const way = cheaperWay(joined, bank, isOpen, field, below - cost)
      return way ? [{ way, bank }] : []
    })
    if (ways.length < waiting.length) return null
    const { way, bank } = ways.reduce((a, b) => (b.way.cost < a.way.cost ? b : a))
    joined = [...joined, ...bank, ...way.path.slice(1).map((b, i) => ({ id: "", a: way.path[i], b }))]
    path.push(...way.path)
    cost += way.cost
    waiting = waiting.filter((other) => other !== bank)
  }
  return { cost, path, instead: below }
}
