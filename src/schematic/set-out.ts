import { extentOf, type Scene } from "./board-places"
import { coversOf } from "./board-wires"
import { segmentBox } from "./body-crossing"
import { GRID, unionOf } from "./geometry"
import { pinsForObject, pinsOf } from "./pin-index"
import { netsIn, type Net } from "./topology"
import type { PlacedObject, Point } from "./types"
import { refOf } from "./upgrade-names"
import type { Box } from "./wires/pressed-route"
import { loopIn, Relay, type Strand, type Terminal } from "./wires/relay"
import { exactPointCode, HALF_CELL, type PointCode, type WirePin, type WireSegment } from "./wires/segment"

export type Reached = { readonly objects: readonly PlacedObject[]; readonly wires: readonly WireSegment[] }
export type SetOut = Reached & { readonly moved: ReadonlySet<string>; readonly unfinished: ReadonlySet<Net>; readonly spent: number }

const MARGIN = 4 * GRID
const PRICE_BELOW = 2000
const JOINS_PER_TERMINAL = 24
const STEEP = 3

const ownerOf = (key: string) => refOf(key).object
const onGrid = (at: number) => Math.ceil(at / GRID) * GRID

function connectedWith(broken: ReadonlySet<string>, nets: readonly Net[]): { objects: ReadonlySet<string>; nets: readonly Net[] } {
  const netsAt = new Map<string, Net[]>()
  for (const net of nets) for (const id of new Set(net.pins.map(ownerOf))) netsAt.set(id, [...(netsAt.get(id) ?? []), net])
  const objects = new Set([...broken].map(ownerOf))
  const reached = new Set<Net>()
  for (const id of objects)
    for (const net of netsAt.get(id) ?? []) {
      if (reached.has(net)) continue
      reached.add(net)
      for (const key of net.pins) objects.add(ownerOf(key))
    }
  return { objects, nets: nets.filter((net) => reached.has(net) && net.pins.length + net.wires.length > 1) }
}

const staysOnItsObject = ({ pins, openEnds }: Net) => pins.length > 1 && !openEnds.length && pins.every((key) => ownerOf(key) === ownerOf(pins[0]))

type Leg = { readonly net: Net; readonly pins: readonly WirePin[]; readonly x: number }
type Foot = Omit<Leg, "x"> & { readonly at: Point }

function feetOf(o: PlacedObject, netOf: ReadonlyMap<string, Net>): Foot[] {
  const at = new Map<PointCode, WirePin[]>()
  for (const pin of pinsForObject(o)) if (netOf.has(pin.key)) at.set(exactPointCode(pin.at), [...(at.get(exactPointCode(pin.at)) ?? []), pin])
  return [...at.values()].map((pins) => ({ net: netOf.get(pins[0].key)!, pins, at: pins[0].at }))
}

function bySide(feet: readonly Foot[], { x, y, w, h }: Box) {
  const placed = feet.map((foot) => ({ foot, across: (foot.at.x - x) / (w || GRID) - 0.5, down: (foot.at.y - y) / (h || GRID) - 0.5 }))
  const isBelow = ({ across, down }: (typeof placed)[number]) => down > 0 && down >= STEEP * Math.abs(across)
  const fromTheTop = ({ across, down }: (typeof placed)[number]) => Math.atan2(Math.abs(across), -down)
  const outermostFirst = (side: typeof placed) => side.sort((a, b) => fromTheTop(a) - fromTheTop(b) || b.foot.at.x - a.foot.at.x).map(({ foot }) => foot)
  return {
    left: outermostFirst(placed.filter((p) => !isBelow(p) && p.across < 0)),
    below: placed.filter(isBelow).map(({ foot }) => foot).sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y),
    right: outermostFirst(placed.filter((p) => !isBelow(p) && p.across >= 0)),
  }
}

function straightDown(feet: readonly Foot[]): number[] {
  let next = -Infinity
  const columns = feet.map(({ at }) => (next = Math.max(next + GRID, onGrid(at.x))))
  const drift = Math.floor(Math.max(0, ...feet.map(({ at }, i) => columns[i] - at.x)) / 2 / GRID) * GRID
  return columns.map((x) => x - drift)
}

function columnsRound(o: PlacedObject, netOf: ReadonlyMap<string, Net>) {
  const extent = extentOf(o)
  const { left, below, right } = bySide(feetOf(o, netOf), extent)
  const under = straightDown(below)
  const first = Math.min(onGrid(extent.x) - GRID, ...under) - GRID
  const last = Math.max(onGrid(extent.x + extent.w), ...under) + GRID
  const legs: Leg[] = [
    ...left.map((foot, i) => ({ ...foot, x: first - (left.length - 1 - i) * GRID })),
    ...below.map((foot, i) => ({ ...foot, x: under[i] })),
    ...right.map((foot, i) => ({ ...foot, x: last + (right.length - 1 - i) * GRID })),
  ]
  const sideways = Math.max(0, ...below.map(({ at }, i) => Math.abs(under[i] - at.x)))
  return { legs, from: first - left.length * GRID, to: last + right.length * GRID, bottom: extent.y + extent.h + sideways }
}

function inARow(objects: readonly PlacedObject[], netOf: ReadonlyMap<string, Net>, from: Point) {
  const legs: Leg[] = []
  let x = from.x
  let bottom = from.y
  const placed = objects.map((o) => {
    const aside = columnsRound(o, netOf)
    const stands = { ...o, x: o.x + onGrid(x - aside.from), y: o.y + onGrid(from.y - extentOf(o).y) }
    const round = columnsRound(stands, netOf)
    legs.push(...round.legs)
    bottom = Math.max(bottom, round.bottom)
    x = round.to + MARGIN
    return stands
  })
  return { placed, legs, base: onGrid(bottom) + MARGIN, end: x }
}

function rowOf(net: Net, columns: readonly number[], base: number, y: number, ends: number, newId: () => string): { wires: WireSegment[]; end: number } {
  const colour = net.wires[0]?.color
  const drawn = (a: Point, b: Point): WireSegment => ({ id: newId(), a, b, ...(colour && { color: colour }) })
  const above = y - HALF_CELL
  const open = net.openEnds.map((_, i) => ends + i * GRID)
  const wires = [...columns.map((x) => drawn({ x, y: base }, { x, y })), ...open.map((x) => drawn({ x, y: above }, { x, y }))]
  const loop = columns.length + open.length === 1 && loopIn(net.wires) ? [ends, ends + HALF_CELL] : []
  if (loop.length) wires.push(...loop.map((x) => drawn({ x, y }, { x, y: above })), drawn({ x: loop[0], y: above }, { x: loop[1], y: above }))
  const xs = [...columns, ...open, ...loop]
  const [first, last] = [Math.min(...xs), Math.max(...xs)]
  if (first < last) wires.push(drawn({ x: first, y }, { x: last, y }))
  return { wires, end: Math.max(ends, last) + GRID }
}

export function setOut(scene: Scene, reached: Reached, broken: ReadonlySet<string>, statesFor: (pins: number) => number, newId: () => string): SetOut {
  const { objects: ids, nets } = connectedWith(broken, scene.nets)
  const staying = reached.objects.filter((o) => !ids.has(o.id))
  const strays = netsIn(reached.wires, pinsOf(reached.objects)).filter((net) => !net.pins.some((key) => ids.has(ownerOf(key)))).flatMap((net) => net.wires)
  const taken = [...staying.map(extentOf), ...strays.map(segmentBox)]
  const beside = taken.length ? unionOf(taken) : { x: 0, y: 0, w: 0, h: 0 }
  const [short, long] = [true, false].map((is) => nets.filter((net) => staysOnItsObject(net) === is))
  const netOf = new Map(long.flatMap((net) => net.pins.map((key) => [key, net] as const)))
  const leaving = scene.before.filter((o) => ids.has(o.id)).map((o) => scene.stands.get(o.id)!)
  const { placed, legs, base, end } = inARow(leaving, netOf, { x: onGrid(beside.x + beside.w) + MARGIN, y: onGrid(beside.y) })
  const columnsOf = new Map(long.map((net) => [net, [] as number[]]))
  for (const leg of legs) columnsOf.get(leg.net)!.push(leg.x)

  let ends = end
  const rows = new Map(long.map((net, i) => {
    const row = rowOf(net, columnsOf.get(net)!, base, base + (i + 1) * GRID, ends, newId)
    ends = row.end
    return [net, row.wires] as const
  }))
  const objects = new Map([...staying, ...placed].map((o) => [o.id, o]))
  const inOrder = scene.before.map((o) => objects.get(o.id)!)
  const pins = pinsOf(inOrder)
  const pinAt = new Map(pins.map((p) => [p.key, p]))
  const strandOf = (net: Net, held: readonly WirePin[], down: readonly Terminal[] = []): [Strand, Net] => {
    const colour = net.wires[0]?.color
    return [{ wires: [], cameBy: null, terminals: [...held.map((p): Terminal => ({ key: p.key, at: p.at, holding: p.socket ? "socket" : "solid", colour })), ...down] }, net]
  }
  const strands = new Map([
    ...short.map((net) => strandOf(net, net.pins.map((key) => pinAt.get(key)!))),
    ...legs.map(({ net, pins: held, x }) => strandOf(net, held, [{ key: `${held[0].key} down`, at: { x, y: base }, holding: "end", colour: net.wires[0]?.color }])),
  ])
  const below = { box: { x: beside.x + beside.w, y: base, w: ends - beside.x - beside.w, h: (long.length + 2) * GRID }, price: PRICE_BELOW }
  const laid = new Relay([...strands.keys()], { pins, strays, covers: [...coversOf(placed), below], newlyOverASocket: () => false, newlyCovered: () => false, allowance: statesFor(nets.reduce((sum, net) => sum + net.pins.length, 0)), joinsPerTerminal: JOINS_PER_TERMINAL, searchFrom: "one end", newId }).run()
  const unfinished = new Set([...laid.unfinished].map((strand) => strands.get(strand)!))
  return { objects: inOrder, wires: [...laid.wires, ...long.flatMap((net) => (unfinished.has(net) ? [] : rows.get(net)!))], moved: ids, unfinished, spent: laid.spent }
}
