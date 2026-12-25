import { HALF_CELL, isDiagonal, isHorizontal, latticePointsInside, samePoint, type WireSegment } from "./segment"
import type { Point } from "../types"

export type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
type Holding = "socket" | "solid" | "end"
export type HeldPoint = { readonly at: Point; readonly owner: number; readonly holding: Holding }
export type Cover = { readonly box: Box; readonly price: number }
export type SearchFrom = "both ends" | "one end"
export type Way = { readonly path: Point[] | null; readonly visited: number; readonly walledIn: boolean }

type Line = Pick<WireSegment, "a" | "b">

export const NOBODY = 0x3fffffff
export const UNMOVABLE = 0x3ffffffe

const SIDE = 32
const POINTS = SIDE * SIDE
const STATES = POINTS * 4
const REACH = 2 ** 20

const STEP = 2
const OFF_GRID = 1
const TURN = 5
const CROSSING = 3
const OVER_A_SOCKET = 800
const DISPLACING = 80
const PRESSURE = 60
const MOST_AIMS = 6
const EAGERNESS = 2

const FREE = 0
const SOCKET = 1
const SOLID = 2
const END = 3
const HOLDING: Record<Holding, number> = { socket: SOCKET, solid: SOLID, end: END }

const NEVER = 0
const FROM = 0
const TO = 1
const SIDES = 2
const OPEN_GROUND = 10

const ACROSS = [1, 0, -1, 0]
const DOWN = [0, 1, 0, -1]

class Reached {
  best = new Float32Array(0)
  cameFrom = new Int32Array(0)
  round = NEVER

  leastAt(k: number): number {
    return Math.min(this.best[k * 4], this.best[k * 4 + 1], this.best[k * 4 + 2], this.best[k * 4 + 3])
  }

  startOver(round: number) {
    if (!this.best.length) {
      this.best = new Float32Array(STATES)
      this.cameFrom = new Int32Array(STATES)
    }
    this.best.fill(Infinity)
    this.round = round
  }
}

class Tile {
  readonly across = new Int32Array(POINTS)
  readonly down = new Int32Array(POINTS)
  readonly slanted = new Int32Array(POINTS)
  readonly heldBy = new Int32Array(POINTS)
  readonly holding = new Uint8Array(POINTS)
  readonly cover = new Float32Array(POINTS)
  readonly pressure = new Float32Array(POINTS)
  readonly reached = Array.from({ length: 2 * SIDES }, () => new Reached())
  readonly index: number
  readonly i: number
  readonly j: number

  constructor(index: number, i: number, j: number) {
    this.index = index
    this.i = i
    this.j = j
  }
}

class Queue {
  private readonly buckets: number[][] = []
  private readonly from: number
  private lowest = 0
  private waiting = 0
  topCost = 0
  topState = 0

  constructor(from: number) {
    this.from = from
  }

  get size() {
    return this.waiting
  }

  push(rank: number, cost: number, state: number) {
    const at = Math.max(0, rank - this.from)
    while (this.buckets.length <= at) this.buckets.push([])
    this.buckets[at].push(cost, state)
    if (at < this.lowest) this.lowest = at
    this.waiting++
  }

  get leastRank() {
    while (!this.buckets[this.lowest].length) this.lowest++
    return this.lowest + this.from
  }

  next(): { state: number; cost: number } {
    const bucket = this.buckets[this.leastRank - this.from]
    return { state: bucket[bucket.length - 1], cost: bucket[bucket.length - 2] }
  }

  pop() {
    while (!this.buckets[this.lowest].length) this.lowest++
    const bucket = this.buckets[this.lowest]
    this.topState = bucket.pop()!
    this.topCost = bucket.pop()!
    this.waiting--
  }
}

type Side = number
type Meeting = { cost: number; states: [number, number] }
export type Bank = { readonly points: readonly Point[]; readonly boxes: readonly Box[] }

const NOWHERE = -1

const opposite = (heading: number) => (heading + 2) & 3

const standing = (tile: Tile, i: number, j: number, k: number) => ((i | j) & 1 ? OFF_GRID : 0) + tile.cover[k]

class Front {
  readonly side: Side
  readonly owner: number
  readonly queue: Queue
  private readonly round: number
  private readonly meeting: Meeting | null
  private readonly priceOut: number
  private readonly aims: readonly (readonly [x0: number, y0: number, x1: number, y1: number])[]

  constructor(side: Side, owner: number, round: number, aims: readonly Box[], start: readonly Point[], meeting: Meeting | null = null, priceOut = 0) {
    this.side = side
    this.owner = owner
    this.round = round
    this.meeting = meeting
    this.priceOut = priceOut
    this.aims = (aims.length > MOST_AIMS ? [around(aims)] : aims).map((b) => [b.x / HALF_CELL, b.y / HALF_CELL, (b.x + b.w) / HALF_CELL, (b.y + b.h) / HALF_CELL])
    let nearest = Infinity
    if (this.aims.length) for (const p of start) nearest = Math.min(nearest, this.stillToGo(p.x / HALF_CELL, p.y / HALF_CELL))
    this.queue = new Queue(nearest === Infinity ? 0 : Math.floor(nearest / EAGERNESS))
  }

  get size() {
    return this.queue.size
  }

  get leastRank() {
    return this.queue.leastRank
  }

  reach(tile: Tile, i: number, j: number, k: number, heading: number, cost: number, previous: number) {
    if (cost === Infinity) return
    const reached = tile.reached[this.side]
    if (reached.round !== this.round) reached.startOver(this.round)
    const own = k * 4 + heading
    if (cost >= reached.best[own]) return
    reached.best[own] = cost
    reached.cameFrom[own] = previous
    this.queue.push(cost + this.stillToGo(i, j) + this.stillToPay(tile, k), cost, tile.index * STATES + own)
    if (this.meeting && tile.reached[1 - this.side].round === this.round) this.meet(this.meeting, tile, i, j, k, heading, cost, previous === NOWHERE)
  }

  private meet(meeting: Meeting, tile: Tile, i: number, j: number, k: number, heading: number, cost: number, isStart: boolean) {
    const other = tile.reached[1 - this.side]
    for (let from = 0; from < 4; from++) {
      const theirs = k * 4 + from
      if (cost + other.best[theirs] >= meeting.cost) continue
      const theyStart = other.cameFrom[theirs] === NOWHERE
      if (isStart && theyStart) continue
      const joined = isStart || theyStart ? 0 : from === heading ? Infinity : opposite(from) === heading ? passing(tile, k, heading, this.owner) - standing(tile, i, j, k) : TURN + stopping(tile, k, this.owner, false) - standing(tile, i, j, k)
      const total = cost + other.best[theirs] + joined
      if (total >= meeting.cost) continue
      meeting.cost = total
      meeting.states[this.side] = tile.index * STATES + k * 4 + heading
      meeting.states[1 - this.side] = tile.index * STATES + theirs
    }
  }

  private stillToPay(tile: Tile, k: number) {
    if (!this.priceOut) return 0
    const pocket = tile.reached[SIDES + 1 - this.side]
    return pocket.round === this.round ? Math.min(this.priceOut, pocket.leastAt(k)) : this.priceOut
  }

  private stillToGo(i: number, j: number) {
    if (!this.aims.length) return 0
    let least = Infinity
    for (const [x0, y0, x1, y1] of this.aims) {
      const far = (i < x0 ? x0 - i : i > x1 ? i - x1 : 0) + (j < y0 ? y0 - j : j > y1 ? j - y1 : 0)
      if (far < least) least = far
    }
    return least * STEP * EAGERNESS
  }
}

function straightened(path: readonly Point[]): Point[] {
  return path.filter((p, i) => {
    const [before, after] = [path[i - 1], path[i + 1]]
    return !before || !after || !((before.x === p.x && p.x === after.x) || (before.y === p.y && p.y === after.y))
  })
}

export const latticePointsOn = (line: Line): Point[] => [line.a, ...latticePointsInside(line), line.b]

const tileKey = (i: number, j: number) => (i + REACH) * 2 * REACH + (j + REACH)
const localOf = (i: number, j: number) => (j & (SIDE - 1)) * SIDE + (i & (SIDE - 1))

export class Crowd {
  private readonly tiles = new Map<number, Tile>()
  private readonly byIndex: Tile[] = []
  private readonly held = new Map<number, HeldPoint[]>()
  private readonly covers: readonly Cover[]
  private readonly laid = new Map<number, Set<Line>>()
  private round = NEVER

  constructor(held: readonly HeldPoint[], covers: readonly Cover[]) {
    this.covers = covers
    for (const point of held) {
      const key = tileKey((point.at.x / HALF_CELL) >> 5, (point.at.y / HALF_CELL) >> 5)
      const there = this.held.get(key)
      if (there) there.push(point)
      else this.held.set(key, [point])
    }
  }

  lay(owner: number, line: Line) {
    const own = this.laid.get(owner)
    if (own) own.add(line)
    else this.laid.set(owner, new Set([line]))
    this.stamp(owner, line, (i, j) => this.tiles.get(tileKey(i >> 5, j >> 5)))
  }

  lift(owner: number, lines: readonly Line[]) {
    const own = this.laid.get(owner)
    const lifted = lines.filter((line) => own?.delete(line))
    if (!own || !lifted.length) return
    for (const p of lifted.flatMap(latticePointsOn)) {
      const i = p.x / HALF_CELL
      const j = p.y / HALF_CELL
      const tile = this.tiles.get(tileKey(i >> 5, j >> 5))
      if (!tile) continue
      const k = localOf(i, j)
      if (tile.across[k] === owner) tile.across[k] = 0
      if (tile.down[k] === owner) tile.down[k] = 0
      if (tile.slanted[k] === owner) tile.slanted[k] = 0
    }
    for (const other of own) this.stamp(owner, other, (i, j) => this.tiles.get(tileKey(i >> 5, j >> 5)))
  }

  ownersMet(owner: number, line: Line): Map<number, Point[]> {
    const met = new Map<number, Point[]>()
    const points = latticePointsOn(line)
    const level = isHorizontal(line)
    const slanted = isDiagonal(line)
    points.forEach((p, n) => {
      const vertex = n === 0 || n === points.length - 1
      const tile = this.tileOver(p.x / HALF_CELL, p.y / HALF_CELL)
      const k = localOf(p.x / HALF_CELL, p.y / HALF_CELL)
      const across = tile.across[k]
      const down = tile.down[k]
      const there = vertex ? [across, down, tile.slanted[k]] : slanted ? [across === down ? across : 0] : [level ? across : down]
      if (tile.holding[k] !== FREE && (vertex || tile.holding[k] !== SOCKET)) there.push(tile.heldBy[k])
      for (const other of new Set(there)) {
        if (!other || other === owner) continue
        const at = met.get(other)
        if (at) at.push(p)
        else met.set(other, [p])
      }
    })
    return met
  }

  isOverAnIdleSocket(owner: number, p: Point): boolean {
    const tile = this.tileOver(p.x / HALF_CELL, p.y / HALF_CELL)
    const k = localOf(p.x / HALF_CELL, p.y / HALF_CELL)
    return tile.holding[k] === SOCKET && tile.heldBy[k] !== owner
  }

  isCovered(p: Point): boolean {
    return this.tileOver(p.x / HALF_CELL, p.y / HALF_CELL).cover[localOf(p.x / HALF_CELL, p.y / HALF_CELL)] > OPEN_GROUND
  }

  press(points: readonly Point[]) {
    for (const p of points) this.tileOver(p.x / HALF_CELL, p.y / HALF_CELL).pressure[localOf(p.x / HALF_CELL, p.y / HALF_CELL)] += PRESSURE
  }

  way(owner: number, from: Bank, to: Bank, allowance: number, searchFrom: SearchFrom = "both ends"): Way {
    const isOneEnded = searchFrom === "one end"
    const round = ++this.round
    const pockets = [from, to].map((bank, side) => this.pocketOf(new Front(SIDES + side, owner, round, [], bank.points), bank.points))
    const meeting: Meeting = { cost: Infinity, states: [NOWHERE, NOWHERE] }
    const fronts = [
      this.started(new Front(FROM, owner, round, to.boxes, from.points, meeting, pockets[TO].priceOut), from.points),
      this.started(new Front(TO, owner, round, from.boxes, to.points, meeting, pockets[FROM].priceOut), to.points),
    ] as const
    let visited = pockets[FROM].visited + pockets[TO].visited
    while (fronts[FROM].size && fronts[TO].size && meeting.cost > (isOneEnded ? fronts[FROM].leastRank : Math.max(fronts[FROM].leastRank, fronts[TO].leastRank))) {
      if (visited >= allowance) return { path: null, visited, walledIn: false }
      if (this.advanced(!isOneEnded && fronts[TO].size < fronts[FROM].size ? fronts[TO] : fronts[FROM])) visited++
    }
    if (meeting.cost === Infinity) return { path: null, visited, walledIn: true }
    const [there, back] = [this.cornersTo(meeting.states[FROM], FROM), this.cornersTo(meeting.states[TO], TO)]
    return { path: straightened([...there, ...back.reverse().slice(1)]), visited, walledIn: false }
  }

  private pocketOf(front: Front, start: readonly Point[]): { priceOut: number; visited: number } {
    const isOpen = (p: Point) => this.tileOver(p.x / HALF_CELL, p.y / HALF_CELL).cover[localOf(p.x / HALF_CELL, p.y / HALF_CELL)] <= OPEN_GROUND
    if (start.some(isOpen)) return { priceOut: 0, visited: 0 }
    this.started(front, start)
    let visited = 0
    while (front.size) {
      const { state, cost } = front.queue.next()
      if (this.byIndex[Math.floor(state / STATES)].cover[(state % STATES) >> 2] <= OPEN_GROUND) return { priceOut: cost, visited }
      if (this.advanced(front)) visited++
    }
    return { priceOut: 0, visited }
  }

  private started(front: Front, start: readonly Point[]): Front {
    for (const p of start) {
      const [i, j] = [p.x / HALF_CELL, p.y / HALF_CELL]
      const tile = this.tileOver(i, j)
      const k = localOf(i, j)
      const cost = stopping(tile, k, front.owner, true)
      if (cost < Infinity) for (let heading = 0; heading < 4; heading++) front.reach(tile, i, j, k, heading, cost, NOWHERE)
    }
    return front
  }

  private advanced(front: Front): boolean {
    const { side, owner, queue } = front
    queue.pop()
    const state = queue.topState
    const cost = queue.topCost
    const tile = this.byIndex[Math.floor(state / STATES)]
    const own = state % STATES
    const reached = tile.reached[side]
    if (cost > reached.best[own]) return false
    const heading = own & 3
    const k = own >> 2
    const arrived = reached.cameFrom[own] !== NOWHERE
    const i = tile.i * SIDE + (k & (SIDE - 1))
    const j = tile.j * SIDE + (k >> 5)
    for (let next = 0; next < 4; next++) {
      if (next !== heading && (!arrived || opposite(next) === heading)) continue
      const here = !arrived ? 0 : next !== heading ? TURN + stopping(tile, k, owner, false) : passing(tile, k, heading, owner)
      if (here === Infinity) continue
      const ni = i + ACROSS[next]
      const nj = j + DOWN[next]
      const there = ni >> 5 === tile.i && nj >> 5 === tile.j ? tile : this.tileOver(ni, nj)
      const nk = localOf(ni, nj)
      front.reach(there, ni, nj, nk, next, cost + here + STEP + standing(there, ni, nj, nk), state)
    }
    return true
  }

  private cornersTo(last: number, side: Side): Point[] {
    const pointAt = (state: number): Point => {
      const tile = this.byIndex[Math.floor(state / STATES)]
      const k = (state % STATES) >> 2
      return { x: (tile.i * SIDE + (k & (SIDE - 1))) * HALF_CELL, y: (tile.j * SIDE + (k >> 5)) * HALF_CELL }
    }
    const corners = [pointAt(last)]
    for (let state = last; ; ) {
      const before = this.byIndex[Math.floor(state / STATES)].reached[side].cameFrom[state % STATES]
      if (before === NOWHERE) {
        corners.push(pointAt(state))
        return corners.reverse()
      }
      if ((before & 3) !== (state & 3)) corners.push(pointAt(before))
      state = before
    }
  }

  private tileOver(i: number, j: number): Tile {
    const key = tileKey(i >> 5, j >> 5)
    const known = this.tiles.get(key)
    if (known) return known
    const tile = new Tile(this.byIndex.length, i >> 5, j >> 5)
    this.tiles.set(key, tile)
    this.byIndex.push(tile)
    for (const { at, owner, holding } of this.held.get(key) ?? []) {
      const k = localOf(at.x / HALF_CELL, at.y / HALF_CELL)
      if (tile.holding[k] >= HOLDING[holding]) continue
      tile.holding[k] = HOLDING[holding]
      tile.heldBy[k] = owner
    }
    for (const { box, price } of this.covers) this.coverIn(tile, box, price)
    for (const [owner, lines] of this.laid) for (const line of lines) if (meets(tile, line)) this.stamp(owner, line, (x, y) => (x >> 5 === tile.i && y >> 5 === tile.j ? tile : undefined), partOver(tile, line))
    return tile
  }

  private coverIn(tile: Tile, box: Box, price: number) {
    const left = tile.i * SIDE
    const top = tile.j * SIDE
    const x1 = Math.min(left + SIDE - 1, Math.ceil((box.x + box.w) / HALF_CELL) - 1)
    const y1 = Math.min(top + SIDE - 1, Math.ceil((box.y + box.h) / HALF_CELL) - 1)
    for (let i = Math.max(left, Math.floor(box.x / HALF_CELL) + 1); i <= x1; i++)
      for (let j = Math.max(top, Math.floor(box.y / HALF_CELL) + 1); j <= y1; j++) {
        const k = localOf(i, j)
        if (tile.cover[k] < price) tile.cover[k] = price
      }
  }

  private stamp(owner: number, line: Line, tileAt: (i: number, j: number) => Tile | undefined, points = latticePointsOn(line)) {
    const level = isHorizontal(line)
    const slanted = isDiagonal(line)
    points.forEach((p) => {
      const i = p.x / HALF_CELL
      const j = p.y / HALF_CELL
      const tile = tileAt(i, j)
      if (!tile) return
      const k = localOf(i, j)
      const vertex = samePoint(p, line.a) || samePoint(p, line.b)
      if (vertex || (!slanted && level)) tile.across[k] = owner
      if (vertex || (!slanted && !level)) tile.down[k] = owner
      if (slanted && !vertex) tile.slanted[k] = owner
    })
  }
}

function partOver(tile: Tile, line: Line): Point[] {
  if (isDiagonal(line)) return latticePointsOn(line)
  const within = (at: number, first: number) => Math.min(Math.max(at, first * SIDE * HALF_CELL), (first * SIDE + SIDE - 1) * HALF_CELL)
  const [a, b] = [line.a, line.b].map((p): Point => ({ x: within(p.x, tile.i), y: within(p.y, tile.j) }))
  return samePoint(a, b) ? [a] : latticePointsOn({ a, b })
}

function meets(tile: Tile, { a, b }: Line): boolean {
  const left = tile.i * SIDE * HALF_CELL
  const top = tile.j * SIDE * HALF_CELL
  const size = (SIDE - 1) * HALF_CELL
  return Math.max(a.x, b.x) >= left && Math.min(a.x, b.x) <= left + size && Math.max(a.y, b.y) >= top && Math.min(a.y, b.y) <= top + size
}

export function around(boxes: readonly Box[]): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y, w, h } of boxes) {
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x + w)
    y1 = Math.max(y1, y + h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const displacing = (tile: Tile, k: number, other: number) => (other === UNMOVABLE ? Infinity : DISPLACING + tile.pressure[k])

function passing(tile: Tile, k: number, heading: number, owner: number): number {
  const level = (heading & 1) === 0
  const along = level ? tile.across[k] : tile.down[k]
  const athwart = level ? tile.down[k] : tile.across[k]
  let cost = 0
  if (along && along !== owner) cost += displacing(tile, k, along)
  if (athwart && athwart !== owner && athwart !== along) cost += CROSSING
  if (tile.slanted[k] && tile.slanted[k] !== owner) cost += CROSSING
  const holding = tile.holding[k]
  if (holding === FREE) return cost
  if (holding === SOCKET) return cost + OVER_A_SOCKET
  return holding === SOLID && tile.heldBy[k] === owner ? cost : Infinity
}

function stopping(tile: Tile, k: number, owner: number, atAnEnd: boolean): number {
  const across = tile.across[k]
  const down = tile.down[k]
  const slanted = tile.slanted[k]
  let cost = 0
  if (across && across !== owner) cost += displacing(tile, k, across)
  if (down && down !== owner && down !== across) cost += displacing(tile, k, down)
  if (slanted && slanted !== owner) cost += displacing(tile, k, slanted)
  const holding = tile.holding[k]
  if (holding === FREE) return cost
  if (tile.heldBy[k] !== owner) return Infinity
  return holding === END && !atAnEnd ? Infinity : cost
}
