import type { Point, Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { routeBetween, type RouteEnd } from "@/schematic/wires/router"
import type { WireSegment } from "@/schematic/wires/segment"
import { bestShape, cells, shapeOf } from "./route-reference"
import { at, docOf, part, seg } from "./wire-bench"
import { geometryOf } from "./wire-reference"

export const NUCLEO = "nucleo-f429zi"
export const board = (def: string, x = 0, y = 0) => part("U1", def, x, y)
export const resistor = (id: string, x: number, y: number, rotation = 0) => part(id, "resistor", x, y, rotation)
export const pin = (key: string): RouteEnd => ({ pin: { object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) } })
export const legsOf = (points: readonly Point[]) => points.slice(1).map((b, i) => ({ a: points[i], b }))
export const path = (...corners: (readonly [number, number])[]): WireSegment[] => legsOf(corners.map(([x, y]) => at(x, y))).map(({ a, b }) => seg(a, b))
export const pictureOf = (...wires: WireSegment[][]) => geometryOf(wires.flat())

/** The route from pin to pin, in cells. */
export const routed = (doc: Schematic, from: string, to: string) => cells(routeBetween(doc, pin(from), pin(to)))

export function laid(doc: Schematic, route: readonly (readonly [number, number])[] | null): Schematic {
  if (!route) throw new Error("no route to lay")
  return docOf(doc.objects, [...doc.wires, ...path(...route)])
}

export function pointOf(doc: Schematic, end: RouteEnd): Point {
  return "at" in end ? end.at : pinsOf(doc.objects).find((p) => p.key === `${end.pin.object}:${end.pin.pin}`)!.at
}

/** What is wrong with the router's route beside the cheapest one an exhaustive search of the lattice finds. */
export function offReference(doc: Schematic, from: RouteEnd, to: RouteEnd): string | null {
  const [a, b] = [pointOf(doc, from), pointOf(doc, to)]
  const route = routeBetween(doc, from, to)
  const want = bestShape(doc, a, b)
  if (!route || !want) return route || want ? `only the ${route ? "router" : "reference"} found a route` : null
  const { faults, ...got } = shapeOf(doc, route)
  const [first, last] = [route[0], route[route.length - 1]]
  if (first.x !== a.x || first.y !== a.y || last.x !== b.x || last.y !== b.y) return `does not run from end to end: ${JSON.stringify(cells(route))}`
  if (faults.length) return `${faults.join("; ")}: ${JSON.stringify(cells(route))}`
  const cost = (s: typeof want) => `${s.crossings} crossings, ${s.bends} bends, ${s.length} cells`
  return cost(got) === cost(want) ? null : `${cost(got)} where ${cost(want)} will do: ${JSON.stringify(cells(route))}`
}

/** The first point a path passes twice, on the half-cell lattice. */
export function comesBack(points: readonly Point[]): Point | null {
  const seen = new Set<string>()
  const half = at(0.5, 0).x
  for (const [i, { a, b }] of legsOf(points).entries()) {
    const n = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / half
    for (let k = i ? 1 : 0; k <= n; k++) {
      const p = { x: a.x + Math.sign(b.x - a.x) * k * half, y: a.y + Math.sign(b.y - a.y) * k * half }
      if (seen.has(`${p.x},${p.y}`)) return p
      seen.add(`${p.x},${p.y}`)
    }
  }
  return null
}

/** How many wires close a loop. */
export function loops(wires: readonly { a: Point; b: Point }[]): number {
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    const up = parent.get(k) ?? k
    return up === k ? k : find(up)
  }
  let n = 0
  for (const s of wires) {
    const [a, b] = [s.a, s.b].map((p) => find(`${p.x},${p.y}`))
    if (a === b) n++
    else parent.set(a, b)
  }
  return n
}
