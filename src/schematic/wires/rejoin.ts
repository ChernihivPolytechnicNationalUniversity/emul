import type { Run } from "../circuit"
import { boxesMeet, closedBodies, segmentBox } from "../body-crossing"
import type { Point, Schematic } from "../types"
import { connectPins, pinsOf, wiringOf, withSegments, type NewId, type Wiring } from "../wire-edits"
import { pinPartition, WireGraph } from "./graph"
import { routeAround, type RouteEnd } from "./router"
import { contains, samePoint, type WireSegment } from "./segment"

export type Rejoined = { readonly doc: Schematic; readonly pins: ReadonlySet<string> }

const pinRef = (key: string) => {
  const cut = key.indexOf(":")
  return { object: key.slice(0, cut), pin: key.slice(cut + 1) }
}

const endAt = (key: string): RouteEnd => ({ pin: pinRef(key) })

const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)

function strayEndsOf(wiring: Wiring, before: Wiring, leftBehind: readonly Run[]): Run[] {
  const corners = leftBehind.flatMap((left) => left.points)
  const drawnBefore = (s: WireSegment) => before.sheet.through({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }).length > 0
  return wiring.runs.filter((run) => {
    if (run.segments.some(drawnBefore)) return false
    const [first, last] = [run.points[0], run.points[run.points.length - 1]]
    const open = (p: Point) => !wiring.sheet.pinsAt(p).length && wiring.sheet.through(p).length === 1
    const attached = (p: Point) => corners.some((q) => samePoint(p, q))
    return (attached(first) && open(last)) || (attached(last) && open(first))
  })
}

function rejoinedRun(doc: Schematic, before: Wiring, pin: string, segment: WireSegment, newId: NewId): Schematic | null {
  const run = before.runBySegment.get(segment.id)
  const from = before.sheet.pin(pin)?.at
  if (!run || !from) return null
  const far = samePoint(run.points[0], from) ? run.points[run.points.length - 1] : run.points[0]
  const farPin = before.sheet.pinsAt(far)[0]?.key
  const wiring = wiringFor(doc)
  const at = farPin ? wiring.sheet.pin(farPin)?.at : far
  if (!at || (!farPin && !wiring.sheet.through(at).length)) return null
  const farNet = farPin ? wiring.view.netOfPin(farPin) : wiring.view.netOfSegment(wiring.sheet.through(at)[0].id)
  if (farNet !== undefined && farNet === wiring.view.netOfPin(pin)) return doc
  const leftBehind = wiring.runs.filter((left) => left.segments.every((s) => run.segments.some((old) => contains(old, s.a) && contains(old, s.b))))
  const removed = [...leftBehind, ...strayEndsOf(wiring, before, leftBehind)].flatMap((left) => left.segments)
  const route = routeAround(wiring, endAt(pin), farPin ? endAt(farPin) : { at }, { ignore: new Set(removed.map((s) => s.id)), halfCells: true })
  if (!route) return null
  const color = segment.color
  const laid = route.slice(1).map((b, i): WireSegment => ({ id: newId(), a: route[i], b, ...(color && { color }) }))
  return withSegments(doc, laid, removed, [route[0], route[route.length - 1]], newId)
}

function keepsTheNets(before: Wiring, landed: Wiring, joined: Wiring): boolean {
  const within = (inner: Wiring, outer: Wiring) => pinPartition(inner.view).every((group) => group.every((pin) => pin === group[0] || outer.view.netOfPin(pin) === outer.view.netOfPin(group[0])))
  return within(landed, joined) && within(joined, before)
}

export function rejoined(before: Wiring, landed: Schematic, lost: readonly string[], newId: NewId): Rejoined {
  let doc = landed
  const pins = new Set<string>()
  for (const pin of lost) {
    const at = before.sheet.pin(pin)?.at
    if (!at) continue
    const runs = before.sheet.endsAt(at)
    let whole = runs.length > 0
    for (const segment of runs) {
      const next = rejoinedRun(doc, before, pin, segment, newId)
      if (next) doc = next
      else whole = false
    }
    if (whole) pins.add(pin)
  }
  return pins.size && keepsTheNets(before, wiringFor(landed), wiringFor(doc)) ? { doc, pins } : { doc: landed, pins: new Set() }
}

const lengthOf = (run: Run) => run.points.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - run.points[i].x) + Math.abs(p.y - run.points[i].y), 0)

export function relaid(source: Schematic, before: Wiring, landed: Schematic, carried: ReadonlySet<string>, fits: (doc: Schematic) => boolean, newId: NewId): Schematic | null {
  const carriedPin = (p: Point) => before.sheet.pinsAt(p).find((pin) => carried.has(pin.key))?.key
  const runs = before.runs.filter((run) => carriedPin(run.points[0]) ?? carriedPin(run.points[run.points.length - 1])).sort((a, b) => lengthOf(a) - lengthOf(b))
  const landingPoints = pinsOf(landed.objects).flatMap((pin) => (carried.has(pin.key) ? [pin.at] : []))
  const cleared = withSegments({ ...source, objects: landed.objects }, [], runs.flatMap((run) => run.segments), landingPoints, newId)
  const end = (p: Point): RouteEnd => {
    const key = carriedPin(p) ?? before.sheet.pinsAt(p)[0]?.key
    return key ? endAt(key) : { at: p }
  }
  for (const order of [runs, [...runs].reverse()]) {
    const doc = laidInTurn(cleared, order, end, newId)
    if (doc && sameNets(before, wiringFor(doc)) && fits(doc)) return doc
  }
  return drawnAnew(source, before, landed, runs, landingPoints, fits, newId)
}

type Tree = { readonly pins: readonly string[]; readonly segments: readonly WireSegment[] }

const cornerKey = (p: Point) => `${p.x},${p.y}`

function treesOf(before: Wiring, touched: readonly Run[]): Tree[] | null {
  const runsAt = new Map<string, Run[]>()
  const endsOf = (run: Run) => [run.points[0], run.points[run.points.length - 1]]
  for (const run of before.runs) for (const p of endsOf(run)) runsAt.set(cornerKey(p), [...(runsAt.get(cornerKey(p)) ?? []), run])
  const seen = new Set<Run>()
  const trees: Tree[] = []
  for (const first of touched) {
    if (seen.has(first)) continue
    seen.add(first)
    const tree = [first]
    const pins = new Set<string>()
    for (let i = 0; i < tree.length; i++)
      for (const p of endsOf(tree[i])) {
        const here = before.sheet.pinsAt(p)
        const meeting = runsAt.get(cornerKey(p)) ?? []
        if (!here.length && meeting.length < 2) return null
        for (const pin of here) pins.add(pin.key)
        for (const run of meeting) {
          if (seen.has(run)) continue
          seen.add(run)
          tree.push(run)
        }
      }
    trees.push({ pins: [...pins], segments: tree.flatMap((run) => run.segments) })
  }
  return trees
}

function drawnAnew(source: Schematic, before: Wiring, landed: Schematic, touched: readonly Run[], landingPoints: readonly Point[], fits: (doc: Schematic) => boolean, newId: NewId): Schematic | null {
  const trees = treesOf(before, touched)
  if (!trees) return null
  const cleared = withSegments({ ...source, objects: landed.objects }, [], trees.flatMap((tree) => tree.segments), landingPoints, newId)
  for (const order of [trees, [...trees].reverse()]) {
    let doc: Schematic | null = cleared
    for (const tree of order) doc = doc && treeDrawn(doc, tree, newId)
    if (doc && sameNets(before, wiringFor(doc)) && staysOffTheParts(cleared, doc) && fits(doc)) return doc
  }
  return null
}

function staysOffTheParts(cleared: Schematic, drawn: Schematic): boolean {
  const kept = new Set(cleared.wires)
  const bodies = closedBodies(drawn.objects)
  return drawn.wires.every((s) => kept.has(s) || !bodies.some((body) => boxesMeet(body.box, segmentBox(s)) && body.blocks(s.a, s.b)))
}

function treeDrawn(cleared: Schematic, tree: Tree, newId: NewId): Schematic | null {
  const { sheet } = wiringFor(cleared)
  const places = tree.pins.flatMap((key) => {
    const at = sheet.pin(key)?.at
    return at ? [{ key, at }] : []
  })
  const joined = places.splice(0, 1)
  const color = tree.segments[0].color
  let doc = cleared
  while (places.length) {
    const links = places.flatMap((to) => joined.map((from) => ({ from, to, length: Math.abs(from.at.x - to.at.x) + Math.abs(from.at.y - to.at.y) }))).sort((a, b) => a.length - b.length)
    const drawn = links.reduce<{ readonly doc: Schematic; readonly link: (typeof links)[number] } | null>((found, link) => {
      if (found) return found
      const next = connectPins(doc, pinRef(link.from.key), pinRef(link.to.key), [], color, newId)
      return next === doc ? null : { doc: next, link }
    }, null)
    if (!drawn) return null
    doc = drawn.doc
    joined.push(...places.splice(places.indexOf(drawn.link.to), 1))
  }
  return doc
}

function laidInTurn(cleared: Schematic, runs: readonly Run[], end: (p: Point) => RouteEnd, newId: NewId): Schematic | null {
  let doc = cleared
  for (const run of runs) {
    const route = routeAround(wiringFor(doc), end(run.points[0]), end(run.points[run.points.length - 1]), { halfCells: true })
    if (!route) return null
    const color = run.segments[0].color
    const laid = route.slice(1).map((b, i): WireSegment => ({ id: newId(), a: route[i], b, ...(color && { color }) }))
    doc = withSegments(doc, laid, [], [route[0], route[route.length - 1]], newId)
  }
  return doc
}

const groupsOf = (wiring: Wiring) => pinPartition(wiring.view).filter((group) => group.length > 1).map((group) => [...group].sort().join(" ")).sort().join("\n")

export const sameNets = (a: Wiring, b: Wiring): boolean => groupsOf(a) === groupsOf(b)
