import { boardLayoutOf } from "./boards/seal"
import { formerBoard } from "./former-boards"
import { GRID, objectIndex } from "./geometry"
import { seatedCaps } from "./jumper"
import { pinsForObject, pinsOf } from "./pin-index"
import { contactCheck, nearestFreeWithin, placementCheck, ringsToClear } from "./placement"
import { getDef, partInitial, withStandIns } from "./registry"
import { redrawnWithWires } from "./rubber-band"
import { partKey, pinKey, type ComponentDef, type PartState, type PlacedObject, type Point, type Schematic } from "./types"
import { listed, nameOf, pinName, refOf } from "./upgrade-names"
import { connectPins, inNormalForm, withSegments, type NewId } from "./wire-edits"
import { Conductors } from "./wires/conductors"
import { pinPartition, wireNets, type WireNets } from "./wires/graph"
import { contains, samePoint, seededIds, type WireSegment } from "./wires/segment"

const ANCHORS: Record<string, string> = {
  "arduino-uno": "IOL-1",
  "arduino-nano": "J2-1",
  "weact-blackpill-f411": "P1-1",
  "weact-blackpill-f401ce": "P1-1",
  "weact-blackpill-f401cc": "P1-1",
  "stm32f4-discovery": "P1-1",
  "nucleo-f429zi": "CN8-1",
  "olimex-stm32-h405": "EXT1-1",
  "netduino-plus-2": "D0",
  "open746i-c": "P20-1",
}

const FORMER = "former:"
const NOTHING: ReadonlySet<string> = new Set()
const MOST_STARTS = 8
const MOST_TURNS_PER_NET = 12

function formersOf(objects: readonly PlacedObject[], idOf: (id: string) => string): Map<string, ComponentDef> {
  return new Map([...new Set(objects.map((o) => o.def))].flatMap((id) => {
    const def = getDef(id)
    const former = def && formerBoard(def)
    return former ? [[idOf(id), former] as const] : []
  }))
}

export const underFormerBoards = <T>(objects: readonly PlacedObject[], run: () => T): T => withStandIns(formersOf(objects, (id) => id), run)

const partition = (doc: Pick<Schematic, "objects" | "wires">) => pinPartition(wireNets(doc.wires, pinsOf(doc.objects))).map((net) => [...net].sort())

const pointsOf = (o: PlacedObject) => new Map(pinsForObject(o).map((p) => [p.key, p.at]))

const pointKey = (p: Point) => `${p.x},${p.y}`

function onItsAnchor(before: PlacedObject, board: PlacedObject): PlacedObject {
  const key = pinKey(board.id, ANCHORS[board.def])
  const was = pointsOf(before).get(key)!
  const now = pointsOf(board).get(key)!
  return { ...board, x: board.x + was.x - now.x, y: board.y + was.y - now.y }
}

function touchingPins(objects: readonly PlacedObject[]): string[][] {
  const at = new Map<string, string[]>()
  for (const p of pinsOf(objects)) at.set(pointKey(p.at), [...(at.get(pointKey(p.at)) ?? []), p.key])
  return [...at.values()].filter((keys) => new Set(keys.map((k) => refOf(k).object)).size > 1)
}

function dockedShifts(before: readonly PlacedObject[], boards: ReadonlyMap<string, PlacedObject>, touching: readonly string[][]): Map<string, Point> {
  const was = new Map(pinsOf(before).map((p) => [p.key, p.at]))
  const now = new Map([...boards.values()].flatMap((b) => [...pointsOf(b)]))
  const shifts = new Map<string, Point>()
  for (let settled = false; !settled; ) {
    settled = true
    const votes = new Map<string, Map<string, { shift: Point; count: number }>>()
    for (const keys of touching)
      for (const key of keys) {
        const { object } = refOf(key)
        if (boards.has(object) || shifts.has(object)) continue
        for (const other of keys) {
          const holder = refOf(other).object
          const to = now.get(other)
          const from = was.get(other)!
          const shift = to ? { x: to.x - from.x, y: to.y - from.y } : shifts.get(holder)
          if (!shift || holder === object) continue
          const cast = votes.get(object) ?? new Map()
          cast.set(pointKey(shift), { shift, count: (cast.get(pointKey(shift))?.count ?? 0) + 1 })
          votes.set(object, cast)
        }
      }
    for (const [object, cast] of votes) {
      shifts.set(object, [...cast.values()].sort((a, b) => b.count - a.count || Math.hypot(a.shift.x, a.shift.y) - Math.hypot(b.shift.x, b.shift.y))[0].shift)
      settled = false
    }
  }
  return shifts
}

function groupsInContact(objects: readonly PlacedObject[], touching: readonly string[][]): PlacedObject[][] {
  const groupOf = new Map(objects.map((o) => [o.id, new Set([o])]))
  for (const keys of touching) {
    const met = [...new Set(keys.map((key) => groupOf.get(refOf(key).object)).filter((group) => group !== undefined))]
    const together = new Set(met.flatMap((group) => [...group]))
    for (const o of together) groupOf.set(o.id, together)
  }
  return [...new Set(groupOf.values())].map((group) => [...group])
}

function clearOfBoards(before: readonly PlacedObject[], after: readonly PlacedObject[], fixed: ReadonlySet<string>, touching: readonly string[][]): Map<string, Point> {
  const moves = new Map<string, Point>()
  const among = (objects: readonly PlacedObject[], held: boolean) => ({ objects: objects.filter((o) => fixed.has(o.id) === held), routes: [], grid: GRID })
  const stood = among(before, true)
  const boards = among(after, true)
  let objects = after
  for (const group of groupsInContact(among(after, false).objects, touching)) {
    const onContacts = contactCheck(boards, group)(0, 0)
    const covered = placementCheck(boards, group)(0, 0) && !placementCheck(stood, group)(0, 0)
    if (!onContacts && !covered) continue
    const scene = { objects, routes: [], grid: GRID }
    const home = { x: 0, y: 0 }
    const to = nearestFreeWithin([placementCheck(scene, group), contactCheck(scene, group)], GRID, home, () => ringsToClear(scene, group))
    if (!to) continue
    for (const o of group) moves.set(o.id, to)
    objects = objects.map((o) => (moves.get(o.id) === to ? { ...o, x: o.x + to.x, y: o.y + to.y } : o))
  }
  return moves
}

function oneCapPerPost(doc: Schematic, boards: readonly PlacedObject[]): { parts: Schematic["parts"]; notes: string[] } {
  const parts: Record<string, PartState> = { ...doc.parts }
  const notes: string[] = []
  for (const board of boards) {
    const def = getDef(board.def)!
    for (const p of boardLayoutOf(def)?.parts ?? []) {
      if (p.kind !== "Jumper") continue
      const fitted = p.links.flatMap((id, i) => ((parts[partKey(board.id, id)] ?? partInitial(def, id)).on ? [i + 1] : []))
      const seated = seatedCaps(p.pattern, fitted)
      const off = fitted.filter((position) => !seated.includes(position)).map((position) => p.links[position - 1])
      for (const id of off) parts[partKey(board.id, id)] = { ...parts[partKey(board.id, id)], on: false }
      if (off.length) notes.push(`${nameOf(board)}: ${listed(off)} ${off.length === 1 ? "is" : "are"} taken off, because another cap sits on the same post and a post holds one cap.`)
    }
  }
  return { parts: notes.length ? parts : doc.parts, notes }
}

type Rejoined = { doc: Schematic; apart: string[][] }

function overForeignPins(doc: Schematic, view: WireNets, movedIds: ReadonlySet<string>): Set<string> {
  const pins = pinsOf(doc.objects).filter((p) => movedIds.has(refOf(p.key).object))
  const nets = doc.wires.flatMap((w) => {
    const net = view.netOfSegment(w.id)
    return net !== undefined && pins.some((p) => contains(w, p.at) && view.netOfPin(p.key) !== net) ? [net] : []
  })
  return new Set(nets)
}

type Torn = { net: readonly string[]; from: string; to: string }

function tornIn(doc: Schematic, wanted: readonly string[][]): Torn[] {
  const groups = new Map(partition(doc).flatMap((group, i) => group.map((key) => [key, i] as const)))
  const groupOf = (key: string) => groups.get(key) ?? key
  return wanted.flatMap((net) => {
    const firstOfEach = net.filter((key, i) => net.findIndex((other) => groupOf(other) === groupOf(key)) === i)
    return firstOfEach.slice(1).map((to) => ({ net, from: firstOfEach[0], to }))
  })
}

const wiresOfNet = (view: WireNets, net: readonly string[]) => [...new Set(net.flatMap((key) => view.segmentsOf(view.netOfPin(key) ?? "")))]

function pressedThrough(doc: Schematic, { net, from, to }: Torn, yielding: readonly (readonly string[])[], color: WireSegment["color"], newId: NewId): { doc: Schematic; displaced: (readonly string[])[] } | null {
  const view = wireNets(doc.wires, pinsOf(doc.objects))
  const lifted = new Map(yielding.flatMap((other) => wiresOfNet(view, other).map((id) => [id, other] as const)))
  const cleared = lifted.size ? withSegments(doc, [], doc.wires.filter((w) => lifted.has(w.id)), [], newId) : doc
  const pinsBetween = [net.filter((key) => view.netOfPin(key) === view.netOfPin(from)), net.filter((key) => view.netOfPin(key) === view.netOfPin(to))].map((keys, i) => (keys.length ? keys : [[from, to][i]]).slice(0, MOST_STARTS))
  for (const start of pinsBetween[0])
    for (const end of pinsBetween[1]) {
      const joined = connectPins(cleared, refOf(start), refOf(end), [], color, newId)
      if (joined === cleared) continue
      if (!lifted.size) return { doc: joined, displaced: [] }
      const joinedView = wireNets(joined.wires, pinsOf(joined.objects))
      const own = wiresOfNet(joinedView, net).map((id) => joinedView.segment(id)!)
      const conductors = new Conductors()
      const waiting = doc.wires.filter((w) => lifted.has(w.id))
      waiting.forEach((w, i) => conductors.lay(i, w.id, [w.a, w.b]))
      const displaced = new Set(own.flatMap((w) => [...conductors.clashes(NOTHING, [w.a, w.b]).wires]).map((i) => lifted.get(waiting[i].id)!))
      return { doc: withSegments(joined, waiting.filter((w) => !displaced.has(lifted.get(w.id)!)), [], [], newId), displaced: [...displaced] }
    }
  return null
}

function everyNetJoined(doc: Schematic, wanted: readonly string[][], colours: ReadonlyMap<readonly string[], WireSegment["color"]>, newId: NewId): Rejoined {
  const timesDisplaced = new Map<readonly string[], number>()
  const times = (net: readonly string[]) => timesDisplaced.get(net) ?? 0
  let now = doc
  let best = { doc, torn: tornIn(doc, wanted) }
  for (let turn = 0; best.torn.length && turn < MOST_TURNS_PER_NET * wanted.length; turn++) {
    const torn = tornIn(now, wanted)
    if (torn.length < best.torn.length) best = { doc: now, torn }
    if (!torn.length) break
    let laid: ReturnType<typeof pressedThrough> = null
    for (const next of torn.sort((a, b) => times(b.net) - times(a.net))) {
      const others = wanted.filter((net) => net !== next.net)
      const byPatience = others.toSorted((a, b) => times(a) - times(b))
      const levels = [...new Set(byPatience.map(times))].map((most) => byPatience.filter((net) => times(net) <= most))
      for (const yielding of [[], ...byPatience.map((net) => [net]), ...levels]) {
        laid = pressedThrough(now, next, yielding, colours.get(next.net), newId)
        if (laid) break
      }
      if (laid) break
    }
    if (!laid) break
    for (const net of laid.displaced) timesDisplaced.set(net, times(net) + 1)
    now = laid.doc
  }
  return { doc: best.doc, apart: best.torn.map(({ from, to }) => [from, to]) }
}

function withoutRemnants(doc: Schematic, base: Schematic, wanted: readonly string[][], newId: NewId): Schematic {
  const saved = wireNets(base.wires, pinsOf(base.objects))
  const now = wireNets(doc.wires, pinsOf(doc.objects))
  const wantedNet = new Map(wanted.flatMap((net) => net.map((key) => [key, net] as const)))
  const joinsAPair = (pins: readonly string[]) => {
    const nets = pins.map((key) => wantedNet.get(key)).filter((net) => net !== undefined)
    return new Set(nets).size < nets.length
  }
  const drawnLoose = new Set(base.wires.filter((w) => saved.pinsOf(saved.netOfSegment(w.id) ?? "").length < 2).map((w) => w.id))
  const remnants = doc.wires.filter((w) => !joinsAPair(now.pinsOf(now.netOfSegment(w.id) ?? "")) && !drawnLoose.has(w.id))
  return remnants.length ? withSegments(doc, [], remnants, [], newId) : doc
}

function rejoined(doc: Schematic, wanted: readonly string[][], movedIds: ReadonlySet<string>, newId: NewId): Rejoined {
  const view = wireNets(doc.wires, pinsOf(doc.objects))
  const intact = new Set(partition(doc).map((net) => net.join(" ")))
  const covering = overForeignPins(doc, view, movedIds)
  const doomed = new Set(wanted.filter((net) => !intact.has(net.join(" ")) || covering.has(view.netOfPin(net[0]) ?? "")).flatMap((net) => wiresOfNet(view, net)))
  if (!doomed.size && intact.size === wanted.length) return { doc, apart: [] }
  const colours = new Map(wanted.map((net) => [net, wiresOfNet(view, net).map((id) => view.segment(id)?.color).find(Boolean)] as const))
  return everyNetJoined(withSegments(doc, [], doc.wires.filter((w) => doomed.has(w.id)), [], newId), wanted, colours, newId)
}

export function boardsAsLaidOut(doc: Schematic): { doc: Schematic; notes: string[] } {
  const boards = doc.objects.filter((o) => formersOf([o], (id) => id).size)
  if (!boards.length) return { doc, notes: [] }
  const boardIds = new Set(boards.map((o) => o.id))
  const newId = seededIds([...doc.objects.map((o) => o.id), ...doc.wires.map((w) => w.id)], new Set(doc.wires.map((w) => w.id)))
  return withStandIns(formersOf(boards, (id) => FORMER + id), () => {
    const base: Schematic = { ...doc, wires: [...doc.wires], objects: doc.objects.map((o) => (boardIds.has(o.id) ? { ...o, def: FORMER + o.def } : o)) }
    const byId = objectIndex(doc.objects)
    const nets = partition(base)
    const touching = touchingPins(base.objects)
    const placed = new Map(base.objects.filter((o) => boardIds.has(o.id)).map((o) => [o.id, onItsAnchor(o, { ...byId.get(o.id)! })]))
    const shifts = dockedShifts(base.objects, placed, touching)
    const caps = oneCapPerPost(doc, boards)
    const shifted = (objects: readonly PlacedObject[], by: ReadonlyMap<string, Point>) =>
      objects.map((o) => {
        const shift = by.get(o.id)
        return shift && (shift.x || shift.y) ? { ...o, x: o.x + shift.x, y: o.y + shift.y } : o
      })
    const docked = shifted(doc.objects.map((o) => placed.get(o.id) ?? o), shifts)
    const cleared = clearOfBoards(base.objects, docked, new Set([...boardIds, ...shifts.keys()]), touching)
    const target: Schematic = { ...doc, wires: base.wires, parts: caps.parts, objects: shifted(docked, cleared) }
    const movedIds = new Set([...boardIds, ...shifts.keys(), ...cleared.keys()])
    const landed = redrawnWithWires(base, target, movedIds, newId)
    const drawn = landed.refused ? target : { ...landed.doc, parts: target.parts }
    const { doc: laid, apart } = rejoined(inNormalForm(withoutRemnants(drawn, base, nets, newId)), nets, movedIds, newId)
    const out = inNormalForm(laid)
    const at = new Map(pinsOf(out.objects).map((p) => [p.key, p.at]))
    const torn = new Set(apart.map((pair) => pair[1]))
    const notes = [...caps.notes]
    if (cleared.size) notes.push(`${listed([...cleared.keys()].map((id) => nameOf(byId.get(id)!)).sort())} moved to make room: ${listed(boards.map(nameOf))} ${boards.length === 1 ? "is" : "are"} drawn larger now.`)
    for (const [a, b] of apart) notes.push(`The wire between ${pinName(a, byId)} and ${pinName(b, byId)} could not be laid to where the board's pins are now, so it is taken off: draw it again.`)
    for (const [first, ...rest] of touching)
      for (const key of rest) if (!samePoint(at.get(first)!, at.get(key)!) && !torn.has(first) && !torn.has(key)) notes.push(`${pinName(first, byId)} and ${pinName(key, byId)} touched where they stood before; a wire joins them now.`)
    const wanted = new Map(nets.flatMap((net) => net.map((key) => [key, net[0]] as const)))
    const merged = partition(out).filter((net) => new Set(net.map((key) => wanted.get(key) ?? key)).size > 1)
    if (merged.length) notes.push(`The circuit round ${listed([...new Set(merged.flat().map((key) => nameOf(byId.get(refOf(key).object)!)))].sort())} could not be kept exactly: check its connections.`)
    return { doc: out, notes }
  })
}
