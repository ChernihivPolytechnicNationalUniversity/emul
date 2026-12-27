import { bodiesOf, crossable, runsThrough, type Body } from "../body-crossing"
import type { Rect } from "../geometry"
import { GRID } from "../grid"
import type { Point } from "../types"
import type { Wiring } from "../wire-edits"
import { facesIn, overBoards } from "./board-face"
import type { HeaderSide } from "./headers"
import { alongOut } from "./headers"
import { alongOutline, wiresTouching, type Context } from "./router"
import { contains, entersBox, HALF_CELL, isDiagonal, passesAlongItsRow, samePoint, segmentsMeet } from "./segment"

const BEND = 40
const CROSSING = 60
const BEND_ON_NAMES = 30
const AMONG_SOCKETS = 80
const ALONG_A_BODY = 200

type Pace = { readonly step: number; readonly halfTrack: number; readonly contact: number; readonly backPastItsRow: number; readonly overABoard: number; readonly overAPart: number }

const DIRECT: Pace = { step: 2, halfTrack: 3, contact: 0, backPastItsRow: AMONG_SOCKETS, overABoard: 0, overAPart: 0 }
const CLEAR_OF_CONTACTS: Pace = { step: 4, halfTrack: 0.5, contact: 240, backPastItsRow: 0, overABoard: 3, overAPart: 2 }

const WINDOWS_CELLS = [8, 24]
const MOST_STATES = 400_000
const START = 4

const DIRS: readonly Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }]

type Node = { readonly blocked: boolean; readonly straightOnly: boolean; readonly crossed: number }

export type HeaderEnd = { readonly at: Point; readonly out?: Point; readonly header?: HeaderSide | null }

const isWholeCell = (v: number) => Number.isInteger(v / GRID)

const touchesALead = (a: Point, b: Point, body: Body) => body.leads.some(([pin, inner]) => !samePoint(pin, a) && !samePoint(pin, b) && segmentsMeet({ a, b }, { a: pin, b: inner }))

const near = ({ box }: Body, p: Point) => p.x > box.x - GRID && p.x < box.x + box.w + GRID && p.y > box.y - GRID && p.y < box.y + box.h + GRID

class Track {
  private readonly nodes = new Map<number, Node>()
  private readonly edges = new Map<number, boolean>()
  private readonly bodies: readonly Body[]
  private readonly fields: readonly Rect[]
  readonly columns: number
  readonly rows: number
  readonly context: Context
  private readonly wiring: Wiring
  private readonly ends: readonly HeaderEnd[]
  private readonly x: number
  private readonly y: number

  constructor(context: Context, ends: readonly HeaderEnd[], x: number, y: number, x1: number, y1: number) {
    this.ends = ends
    this.context = context
    this.wiring = context.wiring
    this.x = x
    this.y = y
    this.columns = Math.round((x1 - x) / HALF_CELL) + 1
    this.rows = Math.round((y1 - y) / HALF_CELL) + 1
    const box = { x, y, w: x1 - x, h: y1 - y }
    this.bodies = bodiesOf(this.wiring.index.spatial.query(box)).filter(crossable)
    this.fields = context.ignoreFields ? [] : this.wiring.index.fieldsWithin(box)
  }

  cellOf(p: Point): number {
    const i = (p.x - this.x) / HALF_CELL
    const j = (p.y - this.y) / HALF_CELL
    return Number.isInteger(i) && Number.isInteger(j) && i >= 0 && j >= 0 && i < this.columns && j < this.rows ? j * this.columns + i : -1
  }

  pointOf(cell: number): Point {
    return { x: this.x + (cell % this.columns) * HALF_CELL, y: this.y + Math.floor(cell / this.columns) * HALF_CELL }
  }

  node(cell: number, step: number): Node {
    const key = cell * 2 + (step % 2)
    const known = this.nodes.get(key)
    if (known) return known
    const at = this.pointOf(cell)
    const found = this.look(at, step)
    this.nodes.set(key, found)
    return found
  }

  private look(at: Point, step: number): Node {
    const blocked = { blocked: true, straightOnly: true, crossed: 0 }
    if (this.context.stops.some((p) => samePoint(p, at))) return blocked
    const touching = wiresTouching(this.context, at)
    if (touching.some((s) => samePoint(s.a, at) || samePoint(s.b, at))) return blocked
    const pins = this.wiring.index.at(at)
    const ahead = { a: at, b: { x: at.x + DIRS[step].x, y: at.y + DIRS[step].y } }
    if (pins.some((pin) => this.context.taken.has(pin.key) || !passesAlongItsRow(pin, ahead))) return blocked
    return { blocked: false, straightOnly: pins.length > 0 || touching.length > 0, crossed: touching.length }
  }

  open(from: Point, to: Point): boolean {
    const edge = this.edgeOf(from, to)
    const known = this.edges.get(edge)
    if (known !== undefined) return known
    const open = this.isClear(from, to)
    this.edges.set(edge, open)
    return open
  }

  private isClear(from: Point, to: Point): boolean {
    if (this.fields.some((box) => entersBox({ a: from, b: to }, box))) return false
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
    if (this.wiring.sheet.alongSegment({ a: from, b: to }).some((s) => !this.context.ignore.has(s.id) && !isDiagonal(s) && contains(s, middle))) return false
    if (this.context.extra.some((s) => contains(s, middle))) return false
    return !this.bodies.some((body) => near(body, middle) && (runsThrough(this.fromItsPin(from, to), body) || touchesALead(from, to, body)))
  }

  private fromItsPin(from: Point, to: Point): { a: Point; b: Point } {
    for (const { at, out } of this.ends) {
      if (!out) continue
      const ahead = (p: Point) => (p.x - at.x) * out.x + (p.y - at.y) * out.y
      const aside = (p: Point) => (p.x - at.x) * out.y - (p.y - at.y) * out.x
      if (aside(from) || aside(to) || ahead(from) < 0 || ahead(to) < 0) continue
      const reach = Math.max(GRID, ahead(from), ahead(to))
      return { a: at, b: { x: at.x + out.x * reach, y: at.y + out.y * reach } }
    }
    return { a: from, b: to }
  }

  priceOfFaces(pace: Pace): Uint8Array | null {
    if (!pace.overABoard && !pace.overAPart) return null
    const prices = new Uint8Array(this.columns * this.rows * 2)
    const window = { x: this.x, y: this.y, w: (this.columns - 1) * HALF_CELL, h: (this.rows - 1) * HALF_CELL }
    for (const { board, printed } of facesIn(this.wiring, window)) {
      this.cover(prices, board, pace.overABoard)
      for (const part of printed) this.cover(prices, part, pace.overABoard + pace.overAPart)
    }
    return prices
  }

  private cover(prices: Uint8Array, { x, y, w, h }: Rect, price: number) {
    const [left, right, top, bottom] = [(x - this.x) / HALF_CELL, (x + w - this.x) / HALF_CELL, (y - this.y) / HALF_CELL, (y + h - this.y) / HALF_CELL]
    for (let j = Math.max(0, Math.floor(top)); j < Math.min(this.rows, bottom); j++)
      for (let i = Math.max(0, Math.floor(left)); i < Math.min(this.columns, right); i++) {
        const edge = (j * this.columns + i) * 2
        if (j > top && i + 1 > left) prices[edge] = price
        if (i > left && j + 1 > top) prices[edge + 1] = price
      }
  }

  edgeOf(from: Point, to: Point): number {
    return this.cellOf(to.x > from.x || to.y > from.y ? from : to) * 2 + (from.y === to.y ? 0 : 1)
  }

  hugs(from: Point, to: Point): boolean {
    return this.bodies.some((body) => near(body, from) && alongOutline(body, from, to))
  }
}

const turnsOnNames = (at: Point, { header }: HeaderEnd) => {
  if (!header) return false
  const ahead = alongOut(at, header.out)
  return ahead > header.outerAt && ahead < header.clearAt
}

const amongSocketsPrice = (from: Point, to: Point, { header }: HeaderEnd, pace: Pace): number => {
  if (!header) return 0
  const [before, after] = [alongOut(from, header.out), alongOut(to, header.out)]
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
  const across = (middle.x * header.across.x + middle.y * header.across.y) / GRID
  if (before > header.outerAt || across <= header.from - 1 || across >= header.to + 1) return 0
  if (after < before) return pace.backPastItsRow
  return after === before && !Number.isInteger(before) ? AMONG_SOCKETS : 0
}

const leavesOver = (at: Point, end: HeaderEnd): boolean => {
  if (!end.header) return false
  const { out, across, outerAt } = end.header
  const aside = (at.x - end.at.x) * across.x + (at.y - end.at.y) * across.y
  const ahead = alongOut(at, out)
  return aside === 0 && ahead > alongOut(end.at, out) && ahead <= outerAt
}

const contactsAt = (context: Context, at: Point, from: HeaderEnd, to: HeaderEnd): number =>
  leavesOver(at, from) || leavesOver(at, to) ? 0 : context.wiring.index.at(at).filter((pin) => pin.socket && !context.passable(pin)).length

export function contactsPassed(context: Context, points: readonly Point[], from: HeaderEnd, to: HeaderEnd): number {
  let passed = 0
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / HALF_CELL
    for (let k = i === 1 ? 1 : 0; k < steps; k++) passed += contactsAt(context, { x: a.x + ((b.x - a.x) / steps) * k, y: a.y + ((b.y - a.y) / steps) * k }, from, to)
  }
  return passed
}

const stepPrice = (at: Point, next: Point, turned: boolean, from: HeaderEnd, to: HeaderEnd, pace: Pace) =>
  pace.step +
  (isWholeCell(at.y === next.y ? next.y : next.x) ? 0 : pace.halfTrack) +
  (turned ? BEND + (turnsOnNames(at, from) || turnsOnNames(at, to) ? BEND_ON_NAMES : 0) : 0) +
  Math.max(amongSocketsPrice(at, next, from, pace), amongSocketsPrice(at, next, to, pace))

class Queue {
  private readonly heap: { key: number; state: number; cost: number }[] = []

  get size() {
    return this.heap.length
  }

  push(key: number, state: number, cost: number) {
    const heap = this.heap
    let at = heap.length
    const entry = { key, state, cost }
    heap.push(entry)
    while (at > 0) {
      const parent = (at - 1) >> 1
      if (heap[parent].key <= key) break
      heap[at] = heap[parent]
      at = parent
    }
    heap[at] = entry
  }

  pop() {
    const heap = this.heap
    const top = heap[0]
    const last = heap.pop()!
    if (!heap.length) return top
    let at = 0
    for (;;) {
      let child = 2 * at + 1
      if (child >= heap.length) break
      if (child + 1 < heap.length && heap[child + 1].key < heap[child].key) child++
      if (heap[child].key >= last.key) break
      heap[at] = heap[child]
      at = child
    }
    heap[at] = last
    return top
  }
}

function searched(track: Track, from: HeaderEnd, to: HeaderEnd, pace: Pace): Point[] | null {
  const start = track.cellOf(from.at)
  const goal = track.cellOf(to.at)
  if (start < 0 || goal < 0 || track.columns * track.rows * 5 > MOST_STATES) return null
  const costs = new Float64Array(track.columns * track.rows * 5).fill(Infinity)
  const parents = new Int32Array(costs.length).fill(-1)
  const queue = new Queue()
  const rest = (p: Point) => ((Math.abs(p.x - to.at.x) + Math.abs(p.y - to.at.y)) / HALF_CELL) * pace.step
  const facePrices = track.priceOfFaces(pace)
  costs[start * 5 + START] = 0
  queue.push(rest(from.at), start * 5 + START, 0)
  while (queue.size) {
    const { state, cost } = queue.pop()
    if (cost > costs[state]) continue
    const cell = Math.floor(state / 5)
    const heading = state % 5
    if (cell === goal) return bendsOf(track, parents, state)
    const at = track.pointOf(cell)
    for (let step = 0; step < 4; step++) {
      const turned = heading !== START && step !== heading
      if (heading !== START && step === (heading + 2) % 4) continue
      if (turned && track.node(cell, heading).straightOnly) continue
      const d = DIRS[step]
      if (heading === START && from.out && d.x * from.out.x + d.y * from.out.y < 0) continue
      const next = { x: at.x + d.x * HALF_CELL, y: at.y + d.y * HALF_CELL }
      const nextCell = track.cellOf(next)
      if (nextCell < 0 || nextCell === start) continue
      const arrives = nextCell === goal
      if (arrives && to.out && d.x * to.out.x + d.y * to.out.y > 0) continue
      const node = arrives ? null : track.node(nextCell, step)
      if (node?.blocked || !track.open(at, next)) continue
      const total = cost + (track.hugs(at, next) ? ALONG_A_BODY : 0) + stepPrice(at, next, turned, from, to, pace) + (node?.crossed ?? 0) * CROSSING + (arrives || !pace.contact ? 0 : contactsAt(track.context, next, from, to) * pace.contact) + (facePrices?.[track.edgeOf(at, next)] ?? 0)
      const nextState = nextCell * 5 + step
      if (total >= costs[nextState]) continue
      costs[nextState] = total
      parents[nextState] = state
      queue.push(total + rest(next), nextState, total)
    }
  }
  return null
}

const SMALLEST_OPEN_SPACE = 900
const LOOK_AROUND_CELLS = 24

export function boxedIn(context: Context, end: HeaderEnd, other: HeaderEnd): boolean {
  const reach = LOOK_AROUND_CELLS * GRID
  const corner = { x: Math.floor(end.at.x / GRID) * GRID, y: Math.floor(end.at.y / GRID) * GRID }
  const track = new Track(context, [end, other], corner.x - reach, corner.y - reach, corner.x + reach, corner.y + reach)
  const start = track.cellOf(end.at)
  if (start < 0) return false
  const goal = track.cellOf(other.at)
  const seen = new Set([start * 5 + START])
  const open = [start * 5 + START]
  while (open.length) {
    if (seen.size > SMALLEST_OPEN_SPACE) return false
    const state = open.pop()!
    const cell = Math.floor(state / 5)
    const heading = state % 5
    const at = track.pointOf(cell)
    for (let step = 0; step < 4; step++) {
      if (heading !== START && (step === (heading + 2) % 4 || (step !== heading && track.node(cell, heading).straightOnly))) continue
      const d = DIRS[step]
      if (heading === START && end.out && d.x * end.out.x + d.y * end.out.y < 0) continue
      const next = { x: at.x + d.x * HALF_CELL, y: at.y + d.y * HALF_CELL }
      const nextCell = track.cellOf(next)
      if (nextCell < 0) return false
      if (seen.has(nextCell * 5 + step) || !track.open(at, next)) continue
      if (nextCell === goal) return false
      if (track.node(nextCell, step).blocked) continue
      seen.add(nextCell * 5 + step)
      open.push(nextCell * 5 + step)
    }
  }
  return true
}

const FAIR_DETOUR_CELLS = 8
const FAIR_DETOUR_BENDS = 4
const FURTHER_OVER_A_BOARD_CELLS = 2

const bendsIn = (points: readonly Point[]) => points.length - 2

const spanOf = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

const lengthOf = (points: readonly Point[]) => points.slice(1).reduce((sum, p, i) => sum + spanOf(p, points[i]), 0)

export const isALongWayRound = (points: readonly Point[]): boolean => lengthOf(points) > spanOf(points[0], points[points.length - 1]) + FAIR_DETOUR_CELLS * GRID

export function isAFairDetour(wiring: Wiring, points: readonly Point[], direct: readonly Point[]): boolean {
  if (lengthOf(points) > lengthOf(direct) + FAIR_DETOUR_CELLS * GRID || bendsIn(points) > Math.max(bendsIn(direct), FAIR_DETOUR_BENDS)) return false
  const [taken, spared] = [overBoards(wiring, points), overBoards(wiring, direct)]
  return taken.length <= spared.length + FURTHER_OVER_A_BOARD_CELLS * GRID && taken.printed <= spared.printed
}

export function priceOf(context: Context, points: readonly Point[], from: HeaderEnd, to: HeaderEnd): number {
  let price = 0
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    const steps = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / HALF_CELL
    const d = { x: (b.x - a.x) / steps, y: (b.y - a.y) / steps }
    for (let k = 0; k < steps; k++) {
      const at = { x: a.x + d.x * k, y: a.y + d.y * k }
      price += stepPrice(at, { x: at.x + d.x, y: at.y + d.y }, k === 0 && i > 1, from, to, DIRECT)
      if (k > 0) price += wiresTouching(context, at).length * CROSSING
    }
  }
  return price
}

function bendsOf(track: Track, parents: Int32Array, last: number): Point[] {
  const points: Point[] = []
  let heading = -1
  for (let state = last; state >= 0; state = parents[state]) {
    if (state % 5 !== heading) points.push(track.pointOf(Math.floor(state / 5)))
    heading = state % 5
  }
  return points.reverse()
}

export function routeOnHalfCells(context: Context, from: HeaderEnd, to: HeaderEnd, clearOfContacts = false): Point[] | null {
  for (const cells of WINDOWS_CELLS) {
    const low = (a: number, b: number) => Math.floor(Math.min(a, b) / GRID) * GRID - cells * GRID
    const high = (a: number, b: number) => Math.ceil(Math.max(a, b) / GRID) * GRID + cells * GRID
    const track = new Track(context, [from, to], low(from.at.x, to.at.x), low(from.at.y, to.at.y), high(from.at.x, to.at.x), high(from.at.y, to.at.y))
    const found = searched(track, from, to, clearOfContacts ? CLEAR_OF_CONTACTS : DIRECT)
    if (found) return found
  }
  return null
}
