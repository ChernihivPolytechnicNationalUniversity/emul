import { bodiesOf, runsThrough, segmentBox } from "./body-crossing"
import { shiftedBy, type Scene } from "./board-places"
import { coveredBy, outlinesOf, partsOver } from "./covering"
import { GRID, objectRect } from "./geometry"
import { pinsOf } from "./pin-index"
import { nearestFreeWithin } from "./placement"
import { getDef } from "./registry"
import { BoxIndex } from "./spatial"
import type { Net } from "./topology"
import type { PlacedObject, Point } from "./types"
import { refOf } from "./upgrade-names"
import { latticePointsOn, type Box, type Cover } from "./wires/pressed-route"
import { loopIn, Relay, type Strand, type Terminal } from "./wires/relay"
import { contains, exactPointCode, HALF_CELL, samePoint, segmentsMeet, type PointCode, type WirePin, type WireSegment } from "./wires/segment"

const BUCKET = 16 * GRID
const PRICE_IN_A_BOARD = 1
const PRICE_IN_A_PART = 120
const LEAD_WIDTH = HALF_CELL / 2
const FURTHEST_CELLS = 64

export type Wiring = {
  readonly wires: readonly WireSegment[]
  readonly crowded: readonly Point[]
  readonly spent: number
}

const grown = ({ x, y, w, h }: Box, by: number): Box => ({ x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by })

const takesWiresOnItsFace = (o: PlacedObject) => !!getDef(o.def)?.pinsAreSockets

export function coversOf(objects: readonly PlacedObject[]): Cover[] {
  const parts = objects.filter((o) => !takesWiresOnItsFace(o))
  const leads = bodiesOf(parts).flatMap((body) => body.leads.map(([a, b]) => grown(segmentBox({ a, b }), LEAD_WIDTH)))
  return [
    ...objects.filter(takesWiresOnItsFace).map((o) => ({ box: objectRect(o, GRID), price: PRICE_IN_A_BOARD })),
    ...[...outlinesOf(parts).map((q) => q.box), ...leads].map((box) => ({ box, price: PRICE_IN_A_PART })),
  ]
}

const moved = (w: WireSegment, by: Point): WireSegment => ({ ...w, a: shiftedBy(w.a, by), b: shiftedBy(w.b, by) })

function* ring(around: Point, cells: number): Generator<Point> {
  for (let i = -cells; i <= cells; i++)
    for (const [dx, dy] of Math.abs(i) === cells ? Array.from({ length: 2 * cells + 1 }, (_, k) => [i, k - cells]) : [[i, -cells], [i, cells]]) yield { x: around.x + dx * GRID, y: around.y + dy * GRID }
}

class LooseWires {
  private readonly pins: ReadonlySet<PointCode>
  private readonly wires: BoxIndex<{ net: Net; wire: WireSegment }>
  private readonly covered: (p: Point, was: Point) => boolean
  private readonly underAPart: (p: Point) => boolean
  private readonly acrossAPart: (w: WireSegment) => boolean
  private readonly settled: WireSegment[] = []
  private readonly ends = new Set<PointCode>()
  private pinIndex: BoxIndex<WirePin>

  constructor(pins: readonly WirePin[], drawn: readonly { net: Net; wire: WireSegment }[], covered: (p: Point, was: Point) => boolean, underAPart: (p: Point) => boolean, acrossAPart: (w: WireSegment) => boolean) {
    this.pins = new Set(pins.map((p) => exactPointCode(p.at)))
    this.pinIndex = new BoxIndex(pins, (p) => ({ ...p.at, w: 0, h: 0 }), BUCKET)
    this.wires = new BoxIndex(drawn, ({ wire }) => segmentBox(wire), BUCKET)
    this.covered = covered
    this.underAPart = underAPart
    this.acrossAPart = acrossAPart
  }

  settle(net: Net): Point {
    const by = this.fits(net, { x: 0, y: 0 }, false)
      ? { x: 0, y: 0 }
      : nearestFreeWithin([(dx, dy) => !this.fits(net, { x: dx, y: dy }, true)], GRID, { x: 0, y: 0 }, () => FURTHEST_CELLS) ?? { x: 0, y: 0 }
    const wires = net.wires.map((w) => moved(w, by))
    this.settled.push(...wires)
    return by
  }

  endFits(net: Net, at: Point, was = at): boolean {
    const code = exactPointCode(at)
    if (this.pins.has(code) || this.ends.has(code) || this.covered(at, was) || this.settled.some((w) => contains(w, at))) return false
    const spot = { x: at.x, y: at.y, w: 0, h: 0 }
    return !this.wires.some(spot, ({ net: other, wire }) => contains(wire, at) && (other !== net || !(samePoint(wire.a, at) || samePoint(wire.b, at)) || !net.openEnds.some((p) => samePoint(p, at))))
  }

  endNear(net: Net, at: Point): Point {
    if (this.endFits(net, at) && !this.underAPart(at)) return at
    for (let cells = 1; cells <= FURTHEST_CELLS; cells++) {
      const free = [...ring(at, cells)].filter((p) => this.endFits(net, p) && !this.underAPart(p)).sort((p, q) => Math.hypot(p.x - at.x, p.y - at.y) - Math.hypot(q.x - at.x, q.y - at.y))
      if (free.length) return free[0]
    }
    return at
  }

  hold(at: Point) {
    this.ends.add(exactPointCode(at))
  }

  private fits(net: Net, by: Point, isMoving: boolean): boolean {
    return net.wires.every((w) => {
      const there = moved(w, by)
      const box = segmentBox(there)
      if (this.pinIndex.some(box, (p) => contains(there, p.at))) return false
      if (!isMoving) return true
      return !latticePointsOn(there).some(this.underAPart) && !this.acrossAPart(there) && !this.wires.some(box, ({ net: other, wire }) => other !== net && segmentsMeet(there, wire)) && !this.settled.some((other) => segmentsMeet(there, other))
    })
  }
}

function acrossAnyOf(objects: readonly PlacedObject[]) {
  const bodies = new BoxIndex(bodiesOf(objects), (body) => body.box, BUCKET)
  return (w: WireSegment) => bodies.some(segmentBox(w), (body) => runsThrough(w, body))
}

function socketsByPoint(pins: Iterable<WirePin>): Map<PointCode, string[]> {
  const at = new Map<PointCode, string[]>()
  for (const { key, at: point, socket } of pins) if (socket) at.set(exactPointCode(point), [...(at.get(exactPointCode(point)) ?? []), key])
  return at
}

export function rewired(scene: Scene, objects: readonly PlacedObject[], allowance: number, newId: () => string): Wiring {
  const covers = coveredBy(objects)
  const [over, wasOver] = [partsOver(objects), partsOver(scene.before)]
  const newlyCovered = (p: Point, was: Point) => {
    if (!covers(p)) return false
    const before = wasOver(was)
    return [...over(p)].some((id) => !before.has(id))
  }
  const was = new Map(pinsOf(scene.before).map((p) => [p.key, p]))
  const pins = pinsOf(objects)
  const now = new Map(pins.map((p) => [p.key, p]))
  const shiftOf = (key: string): Point => {
    const [from, to] = [was.get(key)!.at, now.get(key)?.at ?? was.get(key)!.at]
    return { x: to.x - from.x, y: to.y - from.y }
  }
  const shiftOfNet = (net: Net): Point | null => {
    const [first, ...rest] = net.pins.map(shiftOf)
    return rest.length && (first.x || first.y) && rest.every((s) => samePoint(s, first)) ? first : null
  }
  const wired = scene.nets.filter((net) => net.pins.length)
  const travelling = new Map(wired.flatMap((net) => { const by = shiftOfNet(net); return by ? [[net, by] as const] : [] }))
  const wiresOf = (net: Net) => { const by = travelling.get(net); return by ? net.wires.map((w) => moved(w, by)) : net.wires }

  const strays = scene.nets.filter((net) => !net.pins.length)
  const [stoodAt, standsAt] = [socketsByPoint(was.values()), socketsByPoint(pins)]
  const loose = new LooseWires(pins, scene.nets.flatMap((net) => wiresOf(net).map((wire) => ({ net, wire }))), newlyCovered, covers, acrossAnyOf(objects))
  const strayShifts = strays.map((net) => loose.settle(net))
  const strayWires = strays.flatMap((net, i) => net.wires.map((w) => moved(w, strayShifts[i])))

  const ends = new Map<Net, Point[]>()
  const unsettled: { net: Net; i: number; at: Point }[] = []
  for (const net of wired) {
    const by = travelling.get(net)
    const placed = net.openEnds.map((p) => shiftedBy(p, by))
    ends.set(net, placed)
    placed.forEach((at, i) => {
      if (loose.endFits(net, at, net.openEnds[i])) loose.hold(at)
      else unsettled.push({ net, i, at })
    })
  }
  for (const { net, i, at } of unsettled) {
    const holders = new Set(net.pins.map((key) => refOf(key).object))
    const followed = travelling.has(net) || holders.size !== 1 ? at : shiftedBy(at, shiftOf(net.pins[0]))
    const free = loose.endNear(net, followed)
    ends.get(net)![i] = free
    loose.hold(free)
  }

  const colourWhere = (net: Net, at: Point): Terminal["colour"] => {
    const wire = net.wires.find((w) => contains(w, at))
    return wire ? wire.color : null
  }
  const pinned = new Set(pins.map((p) => exactPointCode(p.at)))
  const loopOf = (net: Net): Terminal[] => {
    if (net.pins.length + net.openEnds.length !== 1) return []
    const at = loopIn(wiresOf(net), (p) => !pinned.has(exactPointCode(p)))
    return at ? [{ key: "loop", at, holding: "loop", colour: colourWhere(net, at) }] : []
  }
  const strandOf = (net: Net): Strand => ({
    wires: wiresOf(net),
    cameBy: travelling.get(net) ?? null,
    terminals: [
      ...loopOf(net),
      ...net.pins.flatMap((key): Terminal[] => {
        const pin = now.get(key)
        return pin ? [{ key, at: pin.at, holding: pin.socket ? "socket" : "solid", colour: colourWhere(net, was.get(key)!.at) }] : []
      }),
      ...ends.get(net)!.map((at, i): Terminal => ({ key: `end ${i}`, at, holding: "end", colour: colourWhere(net, net.openEnds[i]) })),
    ],
  })
  const strands = new Map(wired.map((net) => [strandOf(net), net] as const))
  const ground = {
    pins,
    strays: strayWires,
    covers: coversOf(objects),
    newlyOverASocket: (at: Point, was: Point) => !!standsAt.get(exactPointCode(at))?.some((key) => !stoodAt.get(exactPointCode(was))?.includes(key)),
    newlyCovered,
    allowance,
    newId,
  }
  const laid = new Relay([...strands.keys()], ground).run()
  return {
    wires: laid.wires,
    crowded: laid.blocked,
    spent: laid.spent,
  }
}

