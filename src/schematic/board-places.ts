import { bodiesOf } from "./body-crossing"
import { coveredBy } from "./covering"
import { GRID, objectRect, unionOf, type RoutedWire } from "./geometry"
import { pinsForObject, pinsOf } from "./pin-index"
import { contactCheck, footprints, nearestFreeWithin, pinOnWireCheck, placementCheck, ringsToClear, wireCheck, type Refuse } from "./placement"
import { BoxIndex } from "./spatial"
import type { PlacedObject, Point } from "./types"
import type { Net } from "./topology"
import { refOf } from "./upgrade-names"
import type { Box } from "./wires/pressed-route"
import { exactPointCode, HALF_CELL, samePoint, type PointCode, type WirePin } from "./wires/segment"

export type Scene = {
  readonly before: readonly PlacedObject[]
  readonly stands: ReadonlyMap<string, PlacedObject>
  readonly boards: ReadonlyMap<string, PlacedObject>
  readonly nets: readonly Net[]
}

export type Plan = { readonly toFreeSpace: ReadonlySet<string>; readonly crowded: readonly Point[] }

const HOME: Point = { x: 0, y: 0 }
const BREATHING_ROOM = 3 * GRID
const CHANNEL_CELLS = 8
const WIDEST_CHANNEL_CELLS = 48
const NETS_PER_CHANNEL_CELL = 5
const NEIGHBOURS_WITHIN = 64 * GRID

export const shiftedBy = <T extends Point>(o: T, by: Point | undefined): T => (by && (by.x || by.y) ? { ...o, x: o.x + by.x, y: o.y + by.y } : o)

export const extentOf = (o: PlacedObject) => unionOf([objectRect(o, GRID), ...bodiesOf([o]).map((body) => body.box)])
const meet = (a: Box, b: Box) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h
const centreOf = ({ x, y, w, h }: Box): Point => ({ x: x + w / 2, y: y + h / 2 })
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const sceneOf = (objects: readonly PlacedObject[], routes: readonly RoutedWire[] = []) => ({ objects, routes, grid: GRID })
const ownerOf = (key: string) => refOf(key).object

function pinsByPoint(objects: readonly PlacedObject[]): WirePin[][] {
  const at = new Map<PointCode, WirePin[]>()
  for (const pin of pinsOf(objects)) {
    const there = at.get(exactPointCode(pin.at))
    if (there) there.push(pin)
    else at.set(exactPointCode(pin.at), [pin])
  }
  return [...at.values()]
}

export const contactsIn = (objects: readonly PlacedObject[]): string[][] =>
  pinsByPoint(objects).map((pins) => pins.map((p) => p.key)).filter((keys) => keys.some((key) => ownerOf(key) !== ownerOf(keys[0])))

type Docked = { readonly shift: Point; readonly board: string }

function dockedParts({ before, boards }: Scene, contacts: readonly string[][]): Map<string, Docked> {
  const was = new Map(pinsOf(before).map((p) => [p.key, p.at]))
  const now = new Map([...boards.values()].flatMap((b) => pinsForObject(b).map((p) => [p.key, p.at] as const)))
  const contactsOf = new Map<string, string[][]>()
  for (const keys of contacts)
    for (const object of new Set(keys.map(ownerOf))) {
      const own = contactsOf.get(object)
      if (own) own.push(keys)
      else contactsOf.set(object, [keys])
    }
  const docked = new Map<string, Docked>()
  const heldAt = (key: string): Docked | undefined => {
    const owner = ownerOf(key)
    if (!boards.has(owner)) return docked.get(owner)
    const to = now.get(key)
    return to && { shift: minus(to, was.get(key)!), board: owner }
  }
  for (let frontier = [...boards.keys()]; frontier.length; ) {
    const votes = new Map<string, Map<string, Docked & { count: number }>>()
    for (const holder of frontier)
      for (const keys of contactsOf.get(holder) ?? [])
        for (const key of keys) {
          if (ownerOf(key) !== holder) continue
          const held = heldAt(key)
          if (!held) continue
          for (const object of new Set(keys.map(ownerOf))) {
            if (boards.has(object) || docked.has(object)) continue
            const cast = votes.get(object) ?? new Map<string, Docked & { count: number }>()
            const vote = `${held.board} ${held.shift.x},${held.shift.y}`
            cast.set(vote, { ...held, count: (cast.get(vote)?.count ?? 0) + 1 })
            votes.set(object, cast)
          }
        }
    for (const [object, cast] of votes) {
      const [winner] = [...cast.values()].sort((a, b) => b.count - a.count || Math.hypot(a.shift.x, a.shift.y) - Math.hypot(b.shift.x, b.shift.y))
      docked.set(object, { shift: winner.shift, board: winner.board })
    }
    frontier = [...votes.keys()]
  }
  return docked
}

function groupsOf(objects: readonly PlacedObject[], contacts: readonly string[][]): PlacedObject[][] {
  const byId = new Map(objects.map((o) => [o.id, o]))
  const contactsOf = new Map<string, Set<string>>()
  for (const keys of contacts) {
    const met = [...new Set(keys.map(ownerOf))].filter((id) => byId.has(id))
    for (const id of met) {
      const near = contactsOf.get(id) ?? new Set()
      near.add(met[0])
      contactsOf.set(id, near)
      contactsOf.set(met[0], (contactsOf.get(met[0]) ?? new Set()).add(id))
    }
  }
  const seen = new Set<string>()
  return objects.flatMap((first) => {
    if (seen.has(first.id)) return []
    seen.add(first.id)
    const group = [first]
    for (const o of group)
      for (const id of contactsOf.get(o.id) ?? [])
        if (!seen.has(id)) {
          seen.add(id)
          group.push(byId.get(id)!)
        }
    return [group]
  })
}

export function placesFor(scene: Scene, plan: Plan): PlacedObject[] {
  const { before, stands, boards, nets } = scene
  const contacts = contactsIn(before)
  const formerly = new Map(before.map((o) => [o.id, o]))
  const netOf = new Map(nets.flatMap((net, i) => net.pins.map((key) => [key, i] as const)))
  const strangers = (a: string, b: string) => ownerOf(a) !== ownerOf(b) && (netOf.get(a) ?? a) !== (netOf.get(b) ?? b)
  const docked = dockedParts(scene, contacts)
  const now = new Map(before.map((o) => [o.id, shiftedBy(stands.get(o.id)!, docked.get(o.id)?.shift)]))
  const inDocument = (ids: ReadonlySet<string>) => before.filter((o) => ids.has(o.id)).map((o) => now.get(o.id)!)

  const overlap = (o: PlacedObject, other: PlacedObject) => placementCheck(sceneOf([other]), [o])(0, 0)
  const stoodUnder = (o: PlacedObject, other: PlacedObject) => overlap(o, other) && !barelyMeet(o, other)
  const newlyOverlap = (o: PlacedObject, other: PlacedObject) => meet(extentOf(o), extentOf(other)) && overlap(o, other) && !stoodUnder(formerly.get(o.id)!, formerly.get(other.id)!)
  const isNewlyUnderABoard = (id: string) => [...boards].some(([board, at]) => overlap(now.get(id)!, at) && !stoodUnder(formerly.get(id)!, formerly.get(board)!))

  const isRedrawn = (o: PlacedObject) => o.def !== formerly.get(o.id)!.def

  const evicted = new Set<string>()
  const evict = (ids: Iterable<string>) => {
    for (const id of ids) {
      docked.delete(id)
      evicted.add(id)
      now.set(id, stands.get(id)!)
    }
  }
  evict([...docked.keys()].filter(isNewlyUnderABoard))
  evict(pushedTogether(inDocument(new Set(docked.keys())), (a, b) => (isRedrawn(a) || isRedrawn(b) || !samePoint(docked.get(a.id)!.shift, docked.get(b.id)!.shift)) && newlyOverlap(a, b)))
  for (;;) {
    const held = inDocument(new Set([...boards.keys(), ...docked.keys()]))
    const wrong = new Set(pinsByPoint(held).flatMap((pins) => pins.filter((p) => pins.some((q) => strangers(p.key, q.key))).map((p) => ownerOf(p.key))).filter((id) => docked.has(id)))
    if (!wrong.size) break
    evict(wrong)
  }

  const unitOf = (board: string) => inDocument(new Set([board, ...[...docked].flatMap(([id, d]) => (d.board === board ? [id] : []))]))
  const move = (group: readonly PlacedObject[], by: Point) => {
    if (!by.x && !by.y) return
    for (const o of group) now.set(o.id, shiftedBy(now.get(o.id)!, by))
  }

  const joinsStrangers = (group: readonly PlacedObject[], settled: ReadonlyMap<PointCode, readonly string[]>) =>
    pinsOf(group).some((p) => settled.get(exactPointCode(p.at))?.some((key) => strangers(p.key, key)))
  const newlyCovers = (group: readonly PlacedObject[], others: readonly PlacedObject[]) => group.some((o) => others.some((other) => newlyOverlap(o, other)))
  const settled: PlacedObject[] = []
  const settledPins = new Map<PointCode, string[]>()
  const settle = (group: readonly PlacedObject[]) => {
    for (const o of group.map((g) => now.get(g.id)!)) {
      settled.push(o)
      for (const p of pinsForObject(o)) settledPins.set(exactPointCode(p.at), [...(settledPins.get(exactPointCode(p.at)) ?? []), p.key])
    }
  }

  for (const board of boards.keys()) {
    if (plan.toFreeSpace.has(board)) continue
    const unit = unitOf(board)
    if (settled.length && (joinsStrangers(unit, settledPins) || newlyCovers(unit, settled))) {
      const among = sceneOf(settled)
      move(unit, nearestFreeWithin(standsFree(among, unit), GRID, HOME, () => ringsToClear(among, unit)) ?? HOME)
    }
    settle(unit)
  }
  if (plan.toFreeSpace.size) {
    const leaving = [...boards.keys()].filter((id) => plan.toFreeSpace.has(id)).map(unitOf)
    const gone = new Set(leaving.flat().map((o) => o.id))
    const staying = [...now.values()].filter((o) => !gone.has(o.id)).map((o) => objectRect(o, GRID))
    const channel = GRID * Math.min(WIDEST_CHANNEL_CELLS, CHANNEL_CELLS + Math.ceil(nets.length / NETS_PER_CHANNEL_CELL))
    for (const [unit, by] of besideTheDrawing(leaving, staying, nets, channel)) {
      move(unit, by)
      settle(unit)
    }
  }

  const held = new Set(settled.map((o) => o.id))
  const loose = before.filter((o) => !held.has(o.id)).map((o) => now.get(o.id)!)
  if (loose.length) {
    const near = new BoxIndex(settled, extentOf, 32 * GRID)
    const wiredTo = new Map<string, Set<number>>()
    for (const [key, net] of netOf) wiredTo.set(ownerOf(key), (wiredTo.get(ownerOf(key)) ?? new Set()).add(net))
    const redrawn = (group: readonly PlacedObject[]) => group.some(isRedrawn)
    const grown: PlacedObject[] = []
    for (const group of redrawnFirst(groupsOf(loose, contacts), redrawn)) {
      const beside = [...new Set(group.flatMap((o) => [...found(near, extentOf(o)), ...grown.filter((other) => meet(extentOf(o), extentOf(other)))]))]
      const pins = pinsOf(group)
      const crowds = (dx: number, dy: number) => plan.crowded.some((at) => group.some((o) => distanceTo(shiftedRect(objectRect(o, GRID), dx, dy), at) < BREATHING_ROOM))
      const isWanted = pins.some((p) => plan.crowded.some((at) => samePoint(at, p.at)))
      const inTheWay = !isWanted && plan.crowded.length > 0 && crowds(0, 0)
      if (!group.some((o) => evicted.has(o.id)) && !inTheWay && !(beside.length && (joinsStrangers(group, settledPins) || newlyCovers(group, beside)))) {
        if (redrawn(group)) grown.push(...group)
        continue
      }
      const own = new Set(group.flatMap((o) => [...(wiredTo.get(o.id) ?? [])]))
      const routes = nets.flatMap((net, i) => (own.has(i) ? [] : net.wires.map((w): RoutedWire => ({ id: w.id, pts: [w.a, w.b] }) as RoutedWire)))
      const others = sceneOf([...now.values()].filter((o) => !group.some((g) => g.id === o.id)), routes)
      const must: Refuse[] = [...standsFree(others, group), ...(inTheWay ? [crowds] : [])]
      const reach = () => ringsToClear(others, group) + (inTheWay ? 2 * CHANNEL_CELLS : 0)
      move(group, nearestFreeWithin([...must, pinInABodyCheck(others.objects, group), wireCheck(others, group, false), pinOnWireCheck(others, group)], GRID, HOME, reach) ?? nearestFreeWithin(must, GRID, HOME, reach) ?? HOME)
      if (redrawn(group)) grown.push(...group.map((o) => now.get(o.id)!))
    }
  }
  return before.map((o) => now.get(o.id)!)
}

const deepEnough = (a: number, b: number) => Math.min(HALF_CELL, a / 2, b / 2)

const outlineBoxes = (o: PlacedObject) => bodiesOf([o]).flatMap((body) => body.contour.map((corners) => unionOf(corners.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })))))

function barelyMeet(o: PlacedObject, other: PlacedObject): boolean {
  const theirs = outlineBoxes(other)
  return !outlineBoxes(o).some((a) =>
    theirs.some((b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= deepEnough(a.w, b.w) && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= deepEnough(a.h, b.h)),
  )
}

const redrawnFirst = <T>(groups: readonly T[], redrawn: (group: T) => boolean): T[] => [...groups.filter(redrawn), ...groups.filter((group) => !redrawn(group))]

function pushedTogether(parts: readonly PlacedObject[], collide: (a: PlacedObject, b: PlacedObject) => boolean): Set<string> {
  const near = new BoxIndex(parts, extentOf, 32 * GRID)
  const leaving = new Set<string>()
  for (const o of parts) if (near.some(extentOf(o), (other) => other !== o && !leaving.has(other.id) && collide(o, other))) leaving.add(o.id)
  return leaving
}

type PlacedAmong = Parameters<typeof placementCheck>[0]

const standsFree = (among: PlacedAmong, group: readonly PlacedObject[]): Refuse[] => [bodyOnBodyCheck(among.objects, group), placementCheck(among, group), contactCheck(among, group)]

const SURELY_MET = 1

const isUpright = ({ corners, box }: { corners: readonly Point[]; box: Box }) => corners.every((p) => (p.x === box.x || p.x === box.x + box.w) && (p.y === box.y || p.y === box.y + box.h))

const uprightBodies = (objects: readonly PlacedObject[]): Box[] => bodiesOf(objects).flatMap(({ object }) => footprints(object, GRID)?.contour.filter(isUpright).map((q) => q.box) ?? [])

function bodyOnBodyCheck(others: readonly PlacedObject[], group: readonly PlacedObject[]): Refuse {
  const [theirs, own] = [uprightBodies(others), uprightBodies(group)]
  return (dx, dy) =>
    own.some((a) =>
      theirs.some((b) => Math.min(a.x + dx + a.w, b.x + b.w) - Math.max(a.x + dx, b.x) > SURELY_MET && Math.min(a.y + dy + a.h, b.y + b.h) - Math.max(a.y + dy, b.y) > SURELY_MET),
    )
}

function pinInABodyCheck(others: readonly PlacedObject[], group: readonly PlacedObject[]): Refuse {
  const [underOthers, underGroup] = [coveredBy(others), coveredBy(group)]
  const own = pinsOf(group).map((p) => p.at)
  const reach = grownBy(unionOf(group.map(extentOf)), GRID)
  const near = new BoxIndex(pinsOf(others), (p) => ({ ...p.at, w: 0, h: 0 }), 32 * GRID)
  return (dx, dy) =>
    own.some((p) => underOthers({ x: p.x + dx, y: p.y + dy })) || near.some(shiftedRect(reach, dx, dy), (p) => underGroup({ x: p.at.x - dx, y: p.at.y - dy }))
}

const grownBy = ({ x, y, w, h }: Box, by: number): Box => ({ x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by })

const shiftedRect = (r: Box, dx: number, dy: number) => ({ ...r, x: r.x + dx, y: r.y + dy })

const distanceTo = (r: Box, p: Point) => Math.max(r.x - p.x, p.x - r.x - r.w, r.y - p.y, p.y - r.y - r.h, 0)

function found<T>(index: BoxIndex<T>, r: Box): T[] {
  const out: T[] = []
  index.some(r, (item) => out.push(item) < 0)
  return out
}

type Moved = [unit: PlacedObject[], by: Point]

const wireBox = ({ a, b }: { a: Point; b: Point }): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })

function common(a: Box, b: Box): Box | null {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]
  const [w, h] = [Math.min(a.x + a.w, b.x + b.w) - x, Math.min(a.y + a.h, b.y + b.h) - y]
  return w < 0 || h < 0 ? null : { x, y, w, h }
}

const isSameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

function neighbourhoods(boxes: readonly Box[]): number[][] {
  const near = new BoxIndex(boxes.map((box, i) => ({ box, i })), ({ box }) => box, NEIGHBOURS_WITHIN)
  const seen = new Set<number>()
  return boxes.flatMap((_, first) => {
    if (seen.has(first)) return []
    seen.add(first)
    const group = [first]
    for (const i of group)
      for (const other of found(near, grownBy(boxes[i], NEIGHBOURS_WITHIN)))
        if (!seen.has(other.i)) {
          seen.add(other.i)
          group.push(other.i)
        }
    return [group]
  })
}

function besideTheDrawing(leaving: readonly PlacedObject[][], staying: readonly Box[], nets: readonly Net[], channel: number): Moved[] {
  const drawn = nets.flatMap((net) => net.wires.map(wireBox))
  const whole = staying.length + drawn.length ? unionOf([...staying, ...drawn]) : { x: 0, y: 0, w: 0, h: 0 }
  const stood = leaving.map((unit) => unionOf(unit.map(extentOf)))
  const taken = [...staying]
  const left: PlacedObject[][] = []
  const near: Moved[] = []
  for (const group of neighbourhoods([...stood, ...staying])) {
    const units = group.filter((i) => i < stood.length).map((i) => leaving[i])
    if (!units.length) continue
    const parts = group.filter((i) => i >= stood.length).map((i) => staying[i - stood.length])
    const around = grownBy(unionOf([...units.flatMap((unit) => unit.map(extentOf)), ...parts]), NEIGHBOURS_WITHIN)
    const local = [...parts, ...drawn.flatMap((box) => common(box, around) ?? [])]
    const beside = local.length ? unionOf(local) : null
    const moved = beside && !isSameBox(beside, whole) ? nearestRows(units, beside, taken, nets, channel) : null
    if (!moved) left.push(...units)
    else {
      near.push(...moved)
      taken.push(...moved.map(([unit, by]) => shiftedRect(unionOf(unit.map(extentOf)), by.x, by.y)))
    }
  }
  return [...near, ...inRows(left, near.length ? unionOf([whole, ...taken]) : whole, channel)]
}

function nearestRows(units: readonly PlacedObject[][], beside: Box, taken: readonly Box[], nets: readonly Net[], channel: number): Moved[] | null {
  const rows = [...inRows(units, beside, channel)]
  const block = unionOf(rows.map(([unit, by]) => shiftedRect(unionOf(unit.map(extentOf)), by.x, by.y)))
  const stood = centreOf(unionOf(units.flatMap((unit) => unit.map(extentOf))))
  const own = new Set(units.flat().map((o) => o.id))
  const isOwn = (net: Net) => net.pins.some((key) => own.has(ownerOf(key)))
  const ofOthers = nets.filter((net) => !isOwn(net)).flatMap((net) => net.wires.map(wireBox))
  const every = nets.flatMap((net) => net.wires.map(wireBox))
  const onGrid = (by: number) => Math.round(by / GRID) * GRID
  const along = [0, channel, -channel, 2 * channel, -2 * channel]
  const sides = [1, 2, 4].flatMap((times) => {
    const gap = times * channel
    const [right, leftward] = [beside.x + beside.w + gap - block.x, beside.x - gap - block.w - block.x]
    const [below, above] = [beside.y + beside.h + gap - block.y, beside.y - gap - block.h - block.y]
    const [level, plumb] = [stood.y - block.y - block.h / 2, stood.x - block.x - block.w / 2]
    return along.flatMap((slide) => [right, leftward].map((x): Point => ({ x, y: level + slide })).concat([below, above].map((y): Point => ({ x: plumb + slide, y }))))
  })
  const farFrom = (by: Point) => Math.hypot(block.x + block.w / 2 + by.x - stood.x, block.y + block.h / 2 + by.y - stood.y)
  const nearest = sides.map(({ x, y }) => ({ x: onGrid(x), y: onGrid(y) })).sort((a, b) => farFrom(a) - farFrom(b))
  const isClear = (by: Point, wires: readonly Box[]) => {
    const room = grownBy(shiftedRect(block, by.x, by.y), channel / 2)
    return !taken.some((box) => meet(room, box)) && !wires.some((box) => meet(room, box))
  }
  const by = nearest.find((at) => isClear(at, every)) ?? nearest.find((at) => isClear(at, ofOthers))
  return by ? rows.map(([unit, to]) => [unit, { x: to.x + by.x, y: to.y + by.y }]) : null
}

function* inRows(units: readonly PlacedObject[][], beside: Box, channel: number): Generator<Moved> {
  const perRow = Math.ceil(Math.sqrt(units.length))
  let y = beside.y
  for (let first = 0; first < units.length; first += perRow) {
    let x = beside.x + beside.w + channel
    let tallest = 0
    for (const unit of units.slice(first, first + perRow)) {
      const r = unionOf(unit.map(extentOf))
      yield [unit, { x: Math.ceil((x - r.x) / GRID) * GRID, y: Math.ceil((y - r.y) / GRID) * GRID }]
      x += r.w + channel
      tallest = Math.max(tallest, r.h)
    }
    y += tallest + channel
  }
}
