import type { Point } from "../types"
import { around, Crowd, latticePointsOn, NOBODY, UNMOVABLE, type Box, type Cover, type HeldPoint, type SearchFrom } from "./pressed-route"
import { contains, exactPointCode, HALF_CELL, samePoint, type PointCode, type WirePin, type WireSegment } from "./segment"

type Colour = WireSegment["color"]

export type Terminal = { readonly at: Point; readonly holding: "socket" | "solid" | "end" | "loop"; readonly colour: Colour | null; readonly key: string }
export type Strand = { readonly terminals: readonly Terminal[]; readonly wires: readonly WireSegment[]; readonly cameBy: Point | null }
export type Relaid = { readonly wires: WireSegment[]; readonly unfinished: ReadonlySet<Strand>; readonly blocked: readonly Point[]; readonly spent: number }

export type Ground = {
  readonly pins: readonly WirePin[]
  readonly strays: readonly WireSegment[]
  readonly covers: readonly Cover[]
  readonly newlyOverASocket: (at: Point, was: Point) => boolean
  readonly newlyCovered: (at: Point, was: Point) => boolean
  readonly allowance: number
  readonly joinsPerTerminal?: number
  readonly searchFrom?: SearchFrom
  readonly newId: () => string
}

type Piece = { points: Point[]; codes: Set<PointCode>; terminals: Terminal[]; box: Box }

const DIAGONALS = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([across, down]) => [across * HALF_CELL, down * HALF_CELL])
const JOINS_TO_SPARE = 60
const JOINS_PER_TERMINAL = 6

class Net {
  readonly strand: Strand
  readonly owner: number
  wires: WireSegment[]
  changed = false
  finished = false

  constructor(strand: Strand, owner: number) {
    this.strand = strand
    this.owner = owner
    this.wires = [...strand.wires]
  }
}

const boxOf = (points: readonly Point[]): Box => around(points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })))

const farApart = (a: Box, b: Box) => Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w) + Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h)

function groupedBy<K, V>(items: Iterable<V>, keyOf: (item: V) => K): Map<K, V[]> {
  const groups = new Map<K, V[]>()
  for (const item of items) {
    const group = groups.get(keyOf(item))
    if (group) group.push(item)
    else groups.set(keyOf(item), [item])
  }
  return groups
}

class Sets {
  private readonly parent: number[]

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i)
  }

  rootOf(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]]
    return i
  }

  join(i: number, j: number) {
    const [a, b] = [this.rootOf(i), this.rootOf(j)]
    if (a !== b) this.parent[Math.max(a, b)] = Math.min(a, b)
  }
}

type Vertex = { at: Point; node: number }

function verticesOf(wires: readonly WireSegment[], terminals: readonly Terminal[]) {
  const nodes = new Map<PointCode, Vertex>()
  const nodeAt = (at: Point) => {
    const code = exactPointCode(at)
    let vertex = nodes.get(code)
    if (!vertex) nodes.set(code, (vertex = { at, node: nodes.size }))
    return vertex
  }
  for (const w of wires) {
    nodeAt(w.a)
    nodeAt(w.b)
  }
  for (const t of terminals) if (t.holding !== "socket") nodeAt(t.at)
  const rows = groupedBy(nodes.values(), (v) => v.at.y)
  const columns = groupedBy(nodes.values(), (v) => v.at.x)
  const onWire = (w: WireSegment): Vertex[] => {
    const near = w.a.y === w.b.y ? rows.get(w.a.y)! : w.a.x === w.b.x ? columns.get(w.a.x)! : [...nodes.values()]
    return near.filter((v) => contains(w, v.at))
  }
  return { nodes, nodeAt, onWire }
}

function piecesOf(wires: readonly WireSegment[], terminals: readonly Terminal[]): Piece[] {
  const { nodes, nodeAt, onWire } = verticesOf(wires, terminals)
  const met = wires.map(onWire)
  for (const t of terminals) nodeAt(t.at)
  const sets = new Sets(nodes.size)
  for (const [first, ...rest] of met) for (const v of rest) sets.join(first.node, v.node)
  const pieces = new Map<number, Piece>()
  const pieceAt = (node: number) => {
    const root = sets.rootOf(node)
    let piece = pieces.get(root)
    if (!piece) pieces.set(root, (piece = { points: [], codes: new Set(), terminals: [], box: { x: 0, y: 0, w: 0, h: 0 } }))
    return piece
  }
  const add = (piece: Piece, p: Point) => {
    const code = exactPointCode(p)
    if (piece.codes.has(code)) return
    piece.codes.add(code)
    piece.points.push(p)
  }
  wires.forEach((w, i) => latticePointsOn(w).forEach((p) => add(pieceAt(met[i][0].node), p)))
  for (const t of terminals) {
    const piece = pieceAt(nodeAt(t.at).node)
    piece.terminals.push(t)
    add(piece, t.at)
  }
  for (const piece of pieces.values()) piece.box = boxOf(piece.points)
  return [...pieces.values()]
}

function openPointsOf(piece: Piece): Point[] {
  if (piece.points.length < 2) return piece.points
  const ends = new Set(piece.terminals.flatMap((t) => (t.holding === "end" ? [exactPointCode(t.at)] : [])))
  return piece.points.filter((p) => !ends.has(exactPointCode(p)))
}

const isLoneEnd = (piece: Piece) => piece.points.length === 1 && piece.terminals.some((t) => t.holding === "end")

const isNothingButEnds = (piece: Piece) => piece.points.length > 1 && !openPointsOf(piece).length

const along = (w: WireSegment, p: Point) => Math.abs(p.x - w.a.x) + Math.abs(p.y - w.a.y)

function withoutPoints(w: WireSegment, gone: (p: Point) => boolean, mayEnd: (p: Point) => boolean, newId: () => string): WireSegment[] {
  const points = latticePointsOn(w)
  const runs: { from: number; to: number }[] = []
  points.forEach((p, i) => {
    if (gone(p)) return
    const last = runs[runs.length - 1]
    if (last?.to === i - 1) last.to = i
    else runs.push({ from: i, to: i })
  })
  for (const run of runs) {
    while (run.from > 0 && run.from < run.to && !mayEnd(points[run.from])) run.from++
    while (run.to < points.length - 1 && run.to > run.from && !mayEnd(points[run.to])) run.to--
  }
  const kept = runs.filter((run) => run.to > run.from).map((run) => points.slice(run.from, run.to + 1))
  if (kept.length === 1 && samePoint(kept[0][0], w.a) && samePoint(kept[0][kept[0].length - 1], w.b)) return [w]
  return kept.map((run, i) => ({ ...w, id: i ? newId() : w.id, a: run[0], b: run[run.length - 1] }))
}

export function loopIn(wires: readonly WireSegment[], isFree: (at: Point) => boolean = () => true): Point | null {
  const { nodes, onWire } = verticesOf(wires, [])
  const near: Vertex[][] = Array.from({ length: nodes.size }, () => [])
  for (const w of wires) {
    const stops = onWire(w).sort((p, q) => along(w, p.at) - along(w, q.at))
    stops.slice(1).forEach((to, i) => {
      near[stops[i].node].push(to)
      near[to.node].push(stops[i])
    })
  }
  const degree = near.map((list) => list.length)
  const bare = degree.flatMap((n, node) => (n === 1 ? [node] : []))
  while (bare.length) {
    const node = bare.pop()!
    degree[node] = 0
    for (const { node: other } of near[node]) if (degree[other] && --degree[other] === 1) bare.push(other)
  }
  const corners = [...nodes.values()].filter((v) => degree[v.node] > 1).map((v) => v.at)
  return corners.find(isFree) ?? corners[0] ?? null
}

function withoutStubs(wires: readonly WireSegment[], terminals: readonly Terminal[], endAtPins: boolean, newId: () => string): WireSegment[] {
  const { nodes, nodeAt, onWire } = verticesOf(wires, terminals)
  for (const t of terminals) nodeAt(t.at)
  type Edge = { wire: number; from: Vertex; to: Vertex; gone: boolean }
  const edges: Edge[] = wires.flatMap((w, wire) => {
    const stops = onWire(w).sort((p, q) => along(w, p.at) - along(w, q.at))
    return stops.slice(1).map((to, i) => ({ wire, from: stops[i], to, gone: false }))
  })
  const at: Edge[][] = Array.from({ length: nodes.size }, () => [])
  const drawn = new Set<number>()
  for (const edge of edges) {
    const [low, high] = [Math.min(edge.from.node, edge.to.node), Math.max(edge.from.node, edge.to.node)]
    edge.gone = drawn.has(low * nodes.size + high)
    if (edge.gone) continue
    drawn.add(low * nodes.size + high)
    at[edge.from.node].push(edge)
    at[edge.to.node].push(edge)
  }
  const held = new Set(terminals.map((t) => nodeAt(t.at).node))
  const degree = at.map((list) => list.length)
  const bare = degree.flatMap((n, node) => (n === 1 && !held.has(node) ? [node] : []))
  while (bare.length) {
    const node = bare.pop()!
    const edge = at[node].find((e) => !e.gone)
    if (!edge) continue
    edge.gone = true
    const other = edge.from.node === node ? edge.to.node : edge.from.node
    if (--degree[other] === 1 && !held.has(other)) bare.push(other)
  }
  const sets = new Sets(nodes.size)
  for (const e of edges) if (!e.gone) sets.join(e.from.node, e.to.node)
  const anchored = new Set([...held].map((node) => sets.rootOf(node)))
  const byWire = groupedBy(edges, (e) => e.wire)
  return wires.flatMap((w, i) => {
    const runs: { a: Point; b: Point }[] = []
    let whole = true
    let open = false
    for (const e of byWire.get(i) ?? []) {
      if (e.gone || !anchored.has(sets.rootOf(e.from.node))) {
        whole = false
        open = false
        continue
      }
      if (open && endAtPins && held.has(e.from.node)) whole = open = false
      if (open) runs[runs.length - 1] = { a: runs[runs.length - 1].a, b: e.to.at }
      else runs.push({ a: e.from.at, b: e.to.at })
      open = true
    }
    return whole ? [w] : runs.map((run, k) => ({ ...w, ...run, id: k ? newId() : w.id }))
  })
}

const lengthOf = (path: readonly Point[]) => path.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - path[i].x) + Math.abs(p.y - path[i].y), 0)

function halves(path: readonly Point[], isFree: (p: Point) => boolean): [Point[], Point[]] {
  const half = lengthOf(path) / 2
  if (path.length > 2) {
    let gone = 0
    let best = { at: 1, off: Infinity }
    for (let i = 1; i < path.length - 1; i++) {
      gone += Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y)
      if (Math.abs(gone - half) < best.off) best = { at: i, off: Math.abs(gone - half) }
    }
    return [path.slice(0, best.at + 1), path.slice(best.at)]
  }
  const inside = latticePointsOn({ a: path[0], b: path[1] }).slice(1, -1).filter(isFree)
  const middle = inside[Math.floor(inside.length / 2)]
  return middle ? [[path[0], middle], [middle, path[1]]] : [[...path], []]
}

export class Relay {
  private readonly ground: Ground
  private readonly crowd: Crowd
  private readonly nets: Net[]
  private readonly blocked: Point[] = []
  private spent = 0

  constructor(strands: readonly Strand[], ground: Ground) {
    this.ground = ground
    this.nets = strands.map((strand, i) => new Net(strand, i + 1))
    const ownerOf = new Map(this.nets.flatMap((net) => net.strand.terminals.map((t) => [t.key, net.owner] as const)))
    const pins = ground.pins.map((p): HeldPoint => ({ at: p.at, owner: ownerOf.get(p.key) ?? NOBODY, holding: p.socket ? "socket" : "solid" }))
    const ends = this.nets.flatMap((net) => net.strand.terminals.flatMap((t): HeldPoint[] => (t.holding === "end" ? [{ at: t.at, owner: net.owner, holding: "end" }] : [])))
    this.crowd = new Crowd([...pins, ...ends], ground.covers)
    for (const w of ground.strays) this.crowd.lay(UNMOVABLE, w)
  }

  run(): Relaid {
    const [arriving, settled] = [true, false].map((is) => this.nets.filter((net) => !!net.strand.cameBy === is))
    for (const net of settled) for (const w of net.wires) this.crowd.lay(net.owner, w)
    for (const net of [...settled, ...arriving]) this.keepWhatFits(net)
    const waiting = this.nets.filter((net) => this.isApart(net) || this.hasLostItsLoop(net)).map((net) => ({ net, far: this.spread(net) }))
    const queue = waiting.sort((a, b) => a.far - b.far || a.net.owner - b.net.owner).map(({ net }) => net)
    let joins = JOINS_TO_SPARE + (this.ground.joinsPerTerminal ?? JOINS_PER_TERMINAL) * queue.reduce((sum, net) => sum + net.strand.terminals.length, 0)
    const unfinished = new Set<Net>()
    while (queue.length) {
      const net = queue.shift()!
      const displaced = new Set<Net>()
      if (this.joinedUp(net, displaced, () => joins-- > 0 && this.spent < this.ground.allowance)) unfinished.delete(net)
      else {
        unfinished.add(net)
        this.lift(net)
      }
      for (const other of displaced) if (!queue.includes(other) && !unfinished.has(other)) queue.push(other)
    }
    const wires = [
      ...this.ground.strays,
      ...this.nets.flatMap((net) => (unfinished.has(net) ? [] : withoutStubs(net.wires, this.stillHolding(net), net.changed, this.ground.newId))),
    ]
    return { wires, unfinished: new Set([...unfinished].map((net) => net.strand)), blocked: this.blocked, spent: this.spent }
  }

  private mayEnd(net: Net) {
    return (p: Point) => !this.crowd.ownersMet(net.owner, { a: p, b: p }).size
  }

  private keepWhatFits(net: Net) {
    const { newlyOverASocket, newlyCovered, newId } = this.ground
    const { cameBy } = net.strand
    const was = (p: Point): Point => (cameBy ? { x: p.x - cameBy.x, y: p.y - cameBy.y } : p)
    const mustLeave = (p: Point) => newlyCovered(p, was(p)) || (newlyOverASocket(p, was(p)) && this.crowd.isOverAnIdleSocket(net.owner, p))
    const kept: WireSegment[] = []
    for (const w of net.wires) {
      const met = new Set([...this.crowd.ownersMet(net.owner, w).values()].flat().map(exactPointCode))
      const pieces = withoutPoints(w, (p) => met.has(exactPointCode(p)) || mustLeave(p), this.mayEnd(net), newId)
      if (pieces.length !== 1 || pieces[0] !== w) net.changed = true
      kept.push(...pieces)
    }
    if (net.changed && !cameBy) this.crowd.lift(net.owner, net.wires)
    if (net.changed || cameBy) for (const w of kept) this.crowd.lay(net.owner, w)
    net.wires = kept
  }

  private lift(net: Net) {
    this.crowd.lift(net.owner, net.wires)
    net.wires = []
    net.changed = true
  }

  private isApart(net: Net) {
    const { terminals } = net.strand
    if (terminals.length < 2 && !net.changed) return false
    return piecesOf(net.wires, terminals).filter((piece) => piece.terminals.length).length > 1
  }

  private hasLostItsLoop({ changed, strand, wires }: Net) {
    return changed && strand.terminals.some((t) => t.holding === "loop") && !loopIn(wires)
  }

  private stillHolding({ changed, strand, wires }: Net) {
    return changed && loopIn(wires) ? strand.terminals.filter((t) => t.holding !== "loop") : strand.terminals
  }

  private spread(net: Net) {
    const { w, h } = boxOf(net.strand.terminals.map((t) => t.at))
    return w + h
  }

  private joinedUp(net: Net, displaced: Set<Net>, mayGoOn: () => boolean): boolean {
    const mayMeet = this.mayEnd(net)
    net.changed = true
    for (;;) {
      const pieces = piecesOf(net.wires, net.strand.terminals)
      const held = pieces.filter((piece) => piece.terminals.length)
      if (held.length < 2) {
        this.closeLoop(net, pieces)
        return true
      }
      if (!mayGoOn()) return false
      const closed = held.find(isNothingButEnds)
      if (closed) {
        this.replaced(net, (w) => closed.codes.has(exactPointCode(w.a)), () => [])
        continue
      }
      const from = held.reduce((least, piece) => (piece.points.length < least.points.length ? piece : least))
      const apart = pieces.filter((piece) => piece !== from)
      const others = isLoneEnd(from) && !apart.every(isLoneEnd) ? apart.filter((piece) => !isLoneEnd(piece)) : apart
      const touching = from.points.find((p) => others.some((piece) => piece.codes.has(exactPointCode(p))) && mayMeet(p))
      if (touching) {
        this.splitAt(net, touching)
        continue
      }
      const path = this.wayBetween(net, from, others)
      if (!path) {
        this.blocked.push(...from.terminals.map((t) => t.at), ...others.flatMap((piece) => piece.terminals.map((t) => t.at)))
        return false
      }
      for (const other of this.laidAlong(net, path)) displaced.add(other)
    }
  }

  private closeLoop(net: Net, pieces: readonly Piece[]) {
    const knot = net.strand.terminals.find((t) => t.holding === "loop")
    if (!knot || loopIn(net.wires)) return
    const mayEnd = this.mayEnd(net)
    const codes = new Set(pieces.flatMap((piece) => [...piece.codes]))
    const isOpen = (p: Point) => !codes.has(exactPointCode(p)) && mayEnd(p) && !this.crowd.isCovered(p)
    for (const at of [knot.at, ...pieces.flatMap((piece) => piece.points)])
      for (const [dx, dy] of DIAGONALS) {
        const ring = [{ x: at.x + dx, y: at.y }, { x: at.x + dx, y: at.y + dy }, { x: at.x, y: at.y + dy }]
        if (!mayEnd(at) || !ring.every(isOpen)) continue
        const colour = this.colourAt(net, at)
        const laid = [...ring, at].map((b, i): WireSegment => ({ id: this.ground.newId(), a: i ? ring[i - 1] : at, b, ...(colour && { color: colour }) }))
        net.wires.push(...laid)
        for (const w of laid) this.crowd.lay(net.owner, w)
        return
      }
  }

  private wayBetween(net: Net, from: Piece, others: readonly Piece[]): Point[] | null {
    const byDistance = [...others].sort((a, b) => farApart(from.box, a.box) - farApart(from.box, b.box))
    const there = { points: byDistance.flatMap(openPointsOf), boxes: byDistance.map((piece) => piece.box) }
    const { path, visited } = this.crowd.way(net.owner, { points: openPointsOf(from), boxes: [from.box] }, there, this.ground.allowance - this.spent, this.ground.searchFrom)
    this.spent += visited
    return path
  }

  private splitAt(net: Net, at: Point) {
    this.replaced(net, (w) => contains(w, at) && !samePoint(w.a, at) && !samePoint(w.b, at), (w) => [{ ...w, b: at }, { ...w, id: this.ground.newId(), a: at }])
  }

  private replaced(net: Net, isDue: (w: WireSegment) => boolean, by: (w: WireSegment) => WireSegment[]) {
    const due = new Set(net.wires.filter(isDue))
    this.crowd.lift(net.owner, [...due])
    const parts = new Map([...due].map((w) => [w, by(w)] as const))
    net.wires = net.wires.flatMap((w) => parts.get(w) ?? [w])
    for (const w of [...parts.values()].flat()) this.crowd.lay(net.owner, w)
  }

  private colourAt(net: Net, p: Point): Colour | null {
    const holder = net.wires.find((w) => contains(w, p))
    if (holder) return holder.color
    const terminal = net.strand.terminals.find((t) => samePoint(t.at, p))
    return terminal ? terminal.colour : null
  }

  private laidAlong(net: Net, path: readonly Point[]): Net[] {
    const known = net.strand.terminals.find((t) => t.colour !== null)?.colour ?? undefined
    const [first, last] = [this.colourAt(net, path[0]), this.colourAt(net, path[path.length - 1])]
    const colours = [first === null ? (last === null ? known : last) : first, last === null ? (first === null ? known : first) : last]
    const [near, far] = colours[0] === colours[1] ? [path, []] : halves(path, this.mayEnd(net))
    const laid = [near, far].flatMap((part, i) => part.slice(1).map((b, k): WireSegment => ({ id: this.ground.newId(), a: part[k], b, ...(colours[i] !== undefined && { color: colours[i] }) })))
    const cut = new Map<number, Point[]>()
    for (const w of laid) for (const [owner, points] of this.crowd.ownersMet(net.owner, w)) cut.set(owner, [...(cut.get(owner) ?? []), ...points])
    const displaced = [...cut].flatMap(([owner, points]) => {
      const other = this.nets[owner - 1]
      if (!other) return []
      this.cutOut(other, points, laid)
      return [other]
    })
    net.wires.push(...laid)
    for (const w of laid) this.crowd.lay(net.owner, w)
    return displaced
  }

  private cutOut(net: Net, points: readonly Point[], by: readonly WireSegment[]) {
    const mayEnd = this.mayEnd(net)
    const gone = new Set(points.map(exactPointCode))
    this.crowd.press(points)
    net.changed = true
    this.replaced(net, (w) => points.some((p) => contains(w, p)), (w) => withoutPoints(w, (p) => gone.has(exactPointCode(p)), (p) => mayEnd(p) && !by.some((other) => contains(other, p)), this.ground.newId))
  }
}
