import { isDeepStrictEqual } from "node:util"
import type { PlacedObject, Point, Schematic } from "@/schematic/types"
import { switchPosition } from "@/schematic/switch-position"
import type { SchematicCode } from "./code"
import type { Saved } from "./documents"
import { hasMovedPins, isBoard } from "./editor"
import { cheaperTree, costOf, TURN, type Field } from "./way-round"
import { namesListed, untrueNotes } from "./notes"
import { plugsOver, type Plugs } from "./plugs"
import { differenceOf, topologyOf, wiringIn, type Topology } from "./topology"

export type Finding = { property: string; detail: string; across?: string[] }
export type Checked = { findings: Finding[]; ms: number; notes: string[]; rewired: string[]; old: Schematic | null; now: Schematic | null; plugs?: Plugs | null }

export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function frozen<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(frozen)
  }
  return value
}

type Side = { code: SchematicCode; doc: Schematic; byId: ReadonlyMap<string, PlacedObject>; topology: Topology } & ReturnType<typeof wiringIn>

function sideOf(code: SchematicCode, doc: Schematic): Side {
  return { code, doc, byId: new Map(doc.objects.map((o) => [o.id, o])), topology: topologyOf(code, doc), ...wiringIn(code, doc) }
}

type Case = {
  saved: Saved
  old: Side
  now: Side
  joinedAsSaved: readonly string[][]
  netsAreAsSaved: boolean
  notes: string[]
  rewired: string[]
  boards: PlacedObject[]
  inContact: ReadonlyMap<string, ReadonlySet<string>>
  movedParts: PlacedObject[]
  say: (property: string, detail: string, across?: string[]) => void
}

const objectOf = (key: string) => key.slice(0, key.indexOf(":"))
const pinOf = (key: string) => key.slice(key.indexOf(":") + 1)
const spot = ({ x, y }: Point) => `${x},${y}`
const nameIn = ({ code, doc, byId }: Side, id: string) => {
  const o = byId.get(id)
  return o ? o.props?.ref || code.withLibrary(doc.library, () => code.getDef(o.def))?.name || o.def : id
}
const pinNameIn = (side: Side, key: string) => `${nameIn(side, objectOf(key))} ${pinOf(key)}`
const boxIn = ({ code, doc }: Side, o: PlacedObject) => code.withLibrary(doc.library, () => code.objectRect(o, code.GRID))

type Box = { x: number; y: number; w: number; h: number }
const gapBetween = (a: Box, b: Box) => Math.max(a.x - b.x - b.w, b.x - a.x - a.w, a.y - b.y - b.h, b.y - a.y - a.h)

function partsInContact({ pins, doc }: Side): Map<string, ReadonlySet<string>> {
  const at = new Map<string, string[]>()
  for (const p of pins) at.set(spot(p.at), [...(at.get(spot(p.at)) ?? []), objectOf(p.key)])
  const groups = new Map<string, ReadonlySet<string>>(doc.objects.map((o) => [o.id, new Set([o.id])]))
  for (const ids of at.values()) {
    const together = new Set(ids.flatMap((id) => [...groups.get(id)!]))
    for (const id of together) groups.set(id, together)
  }
  return groups
}

const sameNet = (a: readonly string[]) => (b: readonly string[]) => a.join(" ") === b.join(" ")

function connections({ old, now, joinedAsSaved, netsAreAsSaved, notes, rewired, say }: Case) {
  const alreadySo = differenceOf(joinedAsSaved, old.topology.joined)
  const since = differenceOf(joinedAsSaved, now.topology.joined)
  const lost = since.lost.filter((net) => !alreadySo.lost.some(sameNet(net)))
  const made = since.made.filter((net) => !alreadySo.made.some(sameNet(net)))
  const named = (net: readonly string[], sign: string) => net.map((key) => pinNameIn(now, key)).join(sign)
  if (lost.length) say("connection lost", lost.slice(0, 4).map((net) => named(net, " // ")).join("; "))
  if (made.length) say("connection made", made.slice(0, 4).map((net) => named(net, " ++ ")).join("; "))
  const lostBefore = since.lost.filter((net) => alreadySo.lost.some(sameNet(net)))
  const madeBefore = since.made.filter((net) => alreadySo.made.some(sameNet(net)))
  if (lostBefore.length) say("connection lost, as in the last release", lostBefore.slice(0, 4).map((net) => named(net, " // ")).join("; "))
  if (madeBefore.length) say("connection made, as in the last release", madeBefore.slice(0, 4).map((net) => named(net, " ++ ")).join("; "))
  const text = notes.join("\n")
  const unsaid = lost.filter((net) => net.filter((key) => text.includes(pinNameIn(now, key))).length < net.length - 1)
  if (unsaid.length) say("loss not reported", `${unsaid.slice(0, 3).map((net) => named(net, " // ")).join("; ")} | ${text.slice(0, 200)}`)
  if (made.length && !text) say("loss not reported", `${made.slice(0, 3).map((net) => named(net, " ++ ")).join("; ")} | no note`)
  const unconnected = new Set(now.pins.filter((p) => p.kind === "nc").map((p) => p.key))
  const matesOf = (nets: readonly string[][]) => new Map(nets.map((net) => net.filter((key) => !unconnected.has(key))).flatMap((net) => (net.length > 1 ? net.map((key) => [key, net.join(" ")] as const) : [])))
  const before = matesOf(joinedAsSaved)
  const changedIn = (nets: readonly string[][]) => {
    const after = matesOf(nets)
    return new Set([...before.keys(), ...after.keys()].filter((key) => before.get(key) !== after.get(key)).map((key) => nameIn(now, objectOf(key))))
  }
  const [changed, changedBefore] = [changedIn(now.topology.joined), changedIn(old.topology.joined)]
  const missing = [...changed].filter((name) => !rewired.includes(name) && !changedBefore.has(name))
  const invented = rewired.filter((name) => !changed.has(name))
  if (missing.length) say("rewired part not listed", missing.join(", "))
  if (invented.length && netsAreAsSaved) say("false report", `listed as rewired, is not: ${invented.join(", ")}`)
}

function notesAreTrue({ saved, old, now, joinedAsSaved, netsAreAsSaved, notes, movedParts, boards, say }: Case) {
  const moved = new Set([...movedParts, ...boards.filter((b) => boardMoved(old, now, b))].map((o) => o.id))
  const asNoted = (side: Side) => {
    const colours = coloursIn(side)
    return { doc: side.doc, pins: side.pins, topology: side.topology, nameOf: (id: string) => nameIn(side, id), coloursAt: (key: string) => colours.get(key) ?? new Set<string>() }
  }
  for (const { property, detail } of untrueNotes({ saved, old: asNoted(old), now: asNoted(now), joinedAsSaved, netsAreAsSaved, notes, hasMoved: (id) => moved.has(id) })) say(property, detail)
}

function drawnAnewIn(old: Side, now: Side): PlacedObject[] {
  const outlineIn = ({ code, doc }: Side, o: PlacedObject) =>
    code.withLibrary(doc.library, () => {
      const alone = { ...o, x: 0, y: 0 }
      return JSON.stringify([code.objectRect(alone, code.GRID), code.bodiesOf([alone]).map((body) => body.contour)])
    })
  return old.doc.objects.filter((o) => hasMovedPins(o) || outlineIn(old, o) !== outlineIn(now, o))
}

const extentIn = (side: Side, o: PlacedObject): Box =>
  side.code.withLibrary(side.doc.library, () => {
    const outline = side.code.bodiesOf([o]).flatMap((body) => body.contour.flat())
    const { x, y, w, h } = boxIn(side, o)
    const [xs, ys] = [[x, x + w, ...outline.map((p) => p.x)], [y, y + h, ...outline.map((p) => p.y)]]
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
  })

function shiftOf(old: Side, now: Side, o: PlacedObject): Point {
  const after = now.byId.get(o.id)!
  const placesNow = new Map(now.pins.filter((p) => objectOf(p.key) === o.id).map((p) => [p.key, p.at]))
  const shifts = old.pins.filter((p) => placesNow.has(p.key)).map((p) => ({ x: placesNow.get(p.key)!.x - p.at.x, y: placesNow.get(p.key)!.y - p.at.y }))
  const furthest = shifts.sort((a, b) => Math.max(Math.abs(b.x), Math.abs(b.y)) - Math.max(Math.abs(a.x), Math.abs(a.y)))[0]
  return furthest ?? { x: after.x - o.x, y: after.y - o.y }
}

function boardMoved(old: Side, now: Side, board: PlacedObject): boolean {
  const alone = now.code.upgraded({ ...old.doc, objects: [board], wires: [], parts: {} }).doc.objects[0]
  const stands = now.byId.get(board.id)
  return !!stands && (stands.x !== alone.x || stands.y !== alone.y)
}

function hangingWires({ old, now, say }: Case) {
  const present = new Set(now.pins.map((p) => p.key))
  const both = [...new Set([...old.topology.wired, ...now.topology.wired])].filter((key) => present.has(key))
  const single = (side: Side) => new Set(side.topology.joined.flat())
  const [inNetBefore, inNetNow] = [single(old), single(now)]
  const alone = both.filter((key) => !inNetBefore.has(key) && !inNetNow.has(key))
  const off = alone.filter((key) => old.topology.wired.has(key) && !now.topology.wired.has(key))
  const on = alone.filter((key) => !old.topology.wired.has(key) && now.topology.wired.has(key))
  if (off.length) say("hanging wire off its pin", off.slice(0, 4).map((key) => pinNameIn(now, key)).join(", "))
  if (on.length) say("hanging wire on a foreign pin", on.slice(0, 4).map((key) => pinNameIn(now, key)).join(", "))
  const counted = both.filter((key) => (old.topology.openEnds.get(key) ?? 0) !== (now.topology.openEnds.get(key) ?? 0) && !off.includes(key) && !on.includes(key))
  if (counted.length) say("open ends", counted.slice(0, 4).map((key) => `${pinNameIn(now, key)}: ${old.topology.openEnds.get(key) ?? 0} -> ${now.topology.openEnds.get(key) ?? 0}`).join(", "))
  if (old.topology.loose !== now.topology.loose) say("wires on no pin", `open ends of each: [${old.topology.loose}] -> [${now.topology.loose}]`)
}

function objectsKept({ old, now, say }: Case) {
  if (!isDeepStrictEqual(old.doc.objects.map((o) => o.id), now.doc.objects.map((o) => o.id))) say("part gone", `${old.doc.objects.length} -> ${now.doc.objects.length}`)
  for (const before of old.doc.objects) {
    const after = now.byId.get(before.id)
    if (!after) continue
    const { x: _x, y: _y, ...was } = before
    const { x: _nx, y: _ny, ...is } = after
    if (!isDeepStrictEqual(was, is)) say("part changed", `${nameIn(old, before.id)}: ${JSON.stringify(was).slice(0, 160)} -> ${JSON.stringify(is).slice(0, 160)}`)
  }
  const { objects: _o, wires: _w, parts: _p, version: _v, ...others } = old.doc as Saved
  const { objects: _no, wires: _nw, parts: _np, version: _nv, ...othersNow } = now.doc as Saved
  if (!isDeepStrictEqual(others, othersNow)) say("document changed", Object.keys({ ...others, ...othersNow }).join(", "))
  const pinsNow = new Set(now.pins.map((p) => p.key))
  const gone = old.pins.filter((p) => !pinsNow.has(p.key))
  if (gone.length) say("pin gone", gone.slice(0, 5).map((p) => pinNameIn(old, p.key)).join(", "))
}

function statesKept({ old, now, say, notes }: Case) {
  const stateIn = ({ code, doc }: Side, o: PlacedObject, part: string) => doc.parts[`${o.id}:${part}`] ?? code.withLibrary(doc.library, () => code.partInitial(code.getDef(o.def)!, part))
  for (const o of old.doc.objects) {
    const def = old.code.withLibrary(old.doc.library, () => old.code.getDef(o.def))
    if (!def || !now.byId.has(o.id)) continue
    for (const { id } of def.parts) {
      const [was, is] = [stateIn(old, o, id), stateIn(now, o, id)]
      const pluggedIn = id === "DC" && is.on && notes.some((note) => note.startsWith(`${nameIn(old, o.id)}: the JACK pin is gone, the DC plug is plugged in`))
      const kept = pluggedIn || (o.def === "open746i-c" && id === "SW1" ? switchPosition(is, 3) === (was.on ? 2 : 0) : isDeepStrictEqual(was, is))
      if (!kept) say("switch or jumper changed", `${nameIn(old, o.id)} ${id}: ${JSON.stringify(was)} -> ${JSON.stringify(is)}`)
    }
  }
}

const NEAR_CELLS = 6
const FAR_CELLS = 25

const FAR_CELLS_TO_SPARE = 4

function nearerFreePlace(old: Side, now: Side, o: PlacedObject, group: readonly PlacedObject[], reach: number): Point | null {
  const { GRID } = now.code
  const [landed, shift] = [now.byId.get(o.id)!, shiftOf(old, now, o)]
  const [own, ids] = [group.map((member) => boxIn(now, now.byId.get(member.id)!)), new Set(group.map(({ id }) => id))]
  const taken: Box[] = [old, now].flatMap((side) => [
    ...side.doc.objects.filter((other) => !ids.has(other.id)).map((other) => boxIn(side, other)),
    ...side.doc.wires.map(({ a, b }) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })),
  ])
  const isFree = (x: number, y: number) => own.every((mine) => taken.every((box) => gapBetween({ ...mine, x: mine.x + x - landed.x, y: mine.y + y - landed.y }, box) > GRID))
  for (let ring = 1; ring < reach; ring++)
    for (let i = -ring; i <= ring; i++)
      for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]]) {
        const at = { x: landed.x - Math.round(shift.x / GRID) * GRID + dx * GRID, y: landed.y - Math.round(shift.y / GRID) * GRID + dy * GRID }
        if (isFree(at.x, at.y)) return at
      }
  return null
}

function partsStay({ old, now, notes, boards, inContact, movedParts, say }: Case) {
  const { GRID } = now.code
  const text = notes.join("\n")
  const setInRow = new Set(notes.flatMap((note) => {
    const names = /^(.+) moved to a free place, in a row beside the drawing/.exec(note)?.[1]
    return names ? namesListed(names, old.doc.objects.map((o) => nameIn(old, o.id))) : []
  }))
  const onABoard = old.doc.objects.filter((o) => hasMovedPins(o) || [...inContact.get(o.id)!].some((id) => isBoard(old.byId.get(id)!)))
  const boxes = [...new Set([...onABoard, ...drawnAnewIn(old, now)])].flatMap((b) => [extentIn(old, b), extentIn(now, now.byId.get(b.id) ?? b)])
  for (const o of movedParts) {
    const shift = shiftOf(old, now, o)
    const by = Math.max(Math.abs(shift.x), Math.abs(shift.y)) / GRID
    const group = [...inContact.get(o.id)!].map((id) => old.byId.get(id)!)
    const name = nameIn(old, o.id)
    if (group.some(hasMovedPins)) continue
    if (!text.includes(name)) say("move not reported", `${name} by ${by} cells`)
    if (setInRow.has(name)) {
      say("set in a row beside the drawing", `${name} by ${by} cells`)
      continue
    }
    if (!group.some((member) => boxes.some((box) => gapBetween(boxIn(old, member), box) < NEAR_CELLS * GRID))) say("moved though far from any board", `${name} by ${by} cells`)
    if (by <= FAR_CELLS) continue
    const nearer = nearerFreePlace(old, now, o, group, by - FAR_CELLS_TO_SPARE)
    if (!nearer) continue
    if (crowdedIn(old).has(o.id) && text.includes(name)) say(FAR_OUT_OF_A_CROWD, `${name} by ${by} cells`, [o.def])
    else say("moved far", `${name} by ${by} cells, though ${spot(nearer)} is free`)
  }
  const travelsOnABoard = (b: PlacedObject) => !isBoard(b) && [...inContact.get(b.id)!].some((id) => id !== b.id && isBoard(old.byId.get(id)!))
  for (const b of boards) if (now.byId.has(b.id) && !travelsOnABoard(b) && boardMoved(old, now, b) && !text.includes(nameIn(old, b.id))) say("move not reported", nameIn(old, b.id))
}

const overlapOf = (a: Box, b: Box) => Math.min(a.x + a.w - b.x, b.x + b.w - a.x, a.y + a.h - b.y, b.y + b.h - a.y)

function nothingCovered({ old, now, boards, movedParts, inContact, say }: Case) {
  const pluggedAndBarelyOver = (a: PlacedObject, b: PlacedObject) => inContact.get(a.id)!.has(b.id) && overlapOf(extentIn(now, now.byId.get(a.id)!), extentIn(now, now.byId.get(b.id)!)) <= now.code.GRID / 2
  const covers = ({ code, doc }: Side, under: PlacedObject, over: PlacedObject) => code.withLibrary(doc.library, () => code.placementCheck({ objects: [under], routes: [], grid: code.GRID }, [over])(0, 0))
  const newly = (a: PlacedObject, b: PlacedObject) => {
    const [an, bn] = [now.byId.get(a.id), now.byId.get(b.id)]
    return !!an && !!bn && covers(now, an, bn) && !covers(old, a, b) && !pluggedAndBarelyOver(a, b)
  }
  for (const board of boards)
    for (const o of old.doc.objects) {
      if (o === board || (hasMovedPins(o) && o.id < board.id) || !newly(board, o)) continue
      say(hasMovedPins(o) ? "boards overlap" : "part covered", `${nameIn(old, o.id)} on ${nameIn(old, board.id)}`)
    }
  for (const o of movedParts) for (const other of old.doc.objects) if (other !== o && !hasMovedPins(other) && newly(other, o)) say("part covered", `${nameIn(old, o.id)} on ${nameIn(old, other.id)}`)
}

function pinsRunOver({ doc, pins, view }: Side): Set<string> {
  const over = new Set<string>()
  for (const { id, a, b } of doc.wires)
    for (const p of pins) {
      const { x, y } = p.at
      if (spot(p.at) === spot(a) || spot(p.at) === spot(b)) continue
      if (x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x) || y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y)) continue
      if (Math.abs((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) > 1e-6) continue
      const alongItsRow = p.socket && p.out && !p.shunt && (a.y === b.y ? p.out.x !== 0 : a.x === b.x && p.out.y !== 0)
      if (!alongItsRow && (view.netOfPin(p.key) === undefined || view.netOfPin(p.key) !== view.netOfSegment(id))) over.add(p.key)
    }
  return over
}

function partsStackedIn({ code, doc }: Side): Set<string> {
  return code.withLibrary(doc.library, () => {
    const boxes = doc.objects.map((o) => ({ id: o.id, box: code.objectRect(o, code.GRID) }))
    const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
    return new Set(boxes.filter(({ id, box }) => boxes.some((other) => other.id !== id && overlap(box, other.box))).map(({ id }) => id))
  })
}

export const LEFT_UNDER_A_NEW_OUTLINE = "loose wire left under a new outline"
export const LEFT_UNDER_NEW_PINS = "loose wire left under a module with new pin places"

type Wire = Schematic["wires"][number]

const liesOn = ({ x, y }: Point, { a, b }: Wire) =>
  x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y) && Math.abs((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) <= 1e-6

function piecesJoinedTo(wire: Wire, wires: readonly Wire[]): Wire[] {
  const meet = (one: Wire, other: Wire) => [other.a, other.b].some((end) => liesOn(end, one)) || [one.a, one.b].some((end) => liesOn(end, other))
  const joined = new Set([wire])
  for (const piece of joined) for (const other of wires) if (!joined.has(other) && meet(piece, other)) joined.add(other)
  return [...joined]
}

const looksOf = (pieces: readonly Wire[]) => pieces.map(({ a, b, ...rest }) => `${[spot(a), spot(b)].sort().join(" ")} ${JSON.stringify({ ...rest, id: undefined })}`).sort()

function leftUnder(old: Side, now: Side, part: string): string | null {
  const standsWith = (side: Side) => side.pins.filter((p) => objectOf(p.key) === part).map((p) => `${p.key} ${spot(p.at)}`).sort().join(" ")
  if (standsWith(old) === standsWith(now)) return LEFT_UNDER_A_NEW_OUTLINE
  const module = old.byId.get(part)
  return module && hasMovedPins(module) && !boardMoved(old, now, module) ? LEFT_UNDER_NEW_PINS : null
}

function isLooseAsDrawn(old: Side, now: Side, wire: Wire): boolean {
  const asDrawn = old.doc.wires.find((w) => looksOf([w])[0] === looksOf([wire])[0])
  if (!asDrawn) return false
  const [before, after] = [piecesJoinedTo(asDrawn, old.doc.wires), piecesJoinedTo(wire, now.doc.wires)]
  const isOnNoPin = ({ pins, view }: Side, pieces: readonly Wire[]) => pieces.every((piece) => !view.pinsOf(view.netOfSegment(piece.id) ?? "").length && !pins.some((p) => liesOn(p.at, piece)))
  return isDeepStrictEqual(looksOf(before), looksOf(after)) && isOnNoPin(old, before) && isOnNoPin(now, after)
}

const isLeftAsDrawn = (old: Side, now: Side, part: string, wire: Wire) => drawnAnewIn(old, now).some((o) => o.id === part) && isLooseAsDrawn(old, now, wire)

export const ACROSS_A_CROWDED_PART = "connected wire across a part of a crowd"
export const LOOSE_ACROSS_A_CHANGED_MODULE = "loose wire under or across a module drawn anew"
export const ACROSS_A_PART_OUTSIDE_A_CROWD = "connected wire across a part outside a crowd"
export const ACROSS_AN_LCD_WITH_A_WAY_ROUND = "connected wire across an LCD despite a cheaper way round"
export const ACROSS_THE_CHARGER_WITH_A_WAY_ROUND = "connected wire across the charger module despite a cheaper way round"
export const LOOSE_UNDER_A_MOVED_PART = "loose wire under a part that made room"
export const ACROSS_A_PART_WITH_A_WAY_ROUND = "connected wire across a part of a crowd despite a cheaper way round"
export const FAR_OUT_OF_A_CROWD = "moved far out of a crowd, reported"
export const THROUGH_A_PART = "wire through a part"
export const KNOWN_LOOKS = [LOOSE_ACROSS_A_CHANGED_MODULE, ACROSS_A_PART_OUTSIDE_A_CROWD, ACROSS_AN_LCD_WITH_A_WAY_ROUND, ACROSS_THE_CHARGER_WITH_A_WAY_ROUND, LOOSE_UNDER_A_MOVED_PART, ACROSS_A_PART_WITH_A_WAY_ROUND, FAR_OUT_OF_A_CROWD]
export const COUNTED_LOOKS = [LEFT_UNDER_A_NEW_OUTLINE, LEFT_UNDER_NEW_PINS, ACROSS_A_CROWDED_PART, ...KNOWN_LOOKS]
const LCDS = ["lcd7-f", "lcd-1602", "lcd-1602-i2c"]
const CROWDED_CELLS = 3
const PRICE_IN_A_PART = 120

export function crowdedParts(released: SchematicCode, saved: Saved): ReadonlySet<string> {
  const side = sideOf(released, released.upgraded(copy(saved)).doc)
  return crowdedIn(side)
}

function crowdedIn(side: Side): ReadonlySet<string> {
  const boxes = side.doc.objects.map((o) => ({ id: o.id, box: extentIn(side, o) }))
  const reach = CROWDED_CELLS * side.code.GRID
  return new Set(boxes.filter(({ id, box }) => boxes.some((other) => other.id !== id && gapBetween(box, other.box) <= reach)).map(({ id }) => id))
}

function touchedBefore(old: Side, part: string): boolean {
  const box = extentIn(old, old.byId.get(part)!)
  const isTouching = (at: Point) => gapBetween(box, { ...at, w: 0, h: 0 }) <= 0
  return old.doc.objects.some((o) => o.id !== part && gapBetween(box, extentIn(old, o)) <= 0) || old.pins.some((p) => objectOf(p.key) !== part && isTouching(p.at))
}

const LEAD_HALF_WIDTH = 6

function drawnBoxesIn(side: Side, o: PlacedObject): Box[] {
  const boxOf = (points: readonly Point[], by: number): Box => {
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)]
    const [x, y] = [Math.min(...xs) - by, Math.min(...ys) - by]
    return { x, y, w: Math.max(...xs) + by - x, h: Math.max(...ys) + by - y }
  }
  const bodies = side.code.withLibrary(side.doc.library, () => side.code.bodiesOf([o]))
  return bodies.flatMap(({ contour, leads }) => [...contour.map((line) => boxOf(line, 0)), ...leads.map((line) => boxOf(line, LEAD_HALF_WIDTH))])
}

function wayRound(now: Side, part: string, wires: readonly Wire[]) {
  const net = now.view.netOfSegment(wires[0].id)
  const leg = piecesJoinedTo(wires[0], wires.filter((w) => now.view.netOfSegment(w.id) === net))
  const rest = now.doc.wires.filter((w) => !leg.includes(w) && now.view.netOfSegment(w.id) === net)
  const closed = drawnBoxesIn(now, now.byId.get(part)!)
  const outside = ({ x, y }: Point) => closed.every((box) => x <= box.x || x >= box.x + box.w || y <= box.y || y >= box.y + box.h)
  const banks: Wire[][] = []
  const ends = [...new Map(leg.flatMap((w) => [w.a, w.b]).map((end) => [spot(end), end])).values()]
  for (const end of ends) {
    const joined = rest.filter((w) => liesOn(end, w)).flatMap((w) => piecesJoinedTo(w, rest))
    const isOnAPin = now.pins.some((p) => spot(p.at) === spot(end))
    if (!joined.length && !isOnAPin) continue
    if (!banks.some((bank) => bank.some((w) => joined.includes(w) || liesOn(end, w)))) banks.push(joined.length ? [...new Set(joined)] : [{ id: "", a: end, b: end }])
  }
  if (banks.length < 2) return { cost: 0, path: [], instead: 0 }
  const field: Field = {
    halfCell: now.code.GRID / 2,
    priced: now.doc.objects.filter((o) => !isBoard(o)).flatMap((o) => drawnBoxesIn(now, o)).map((box) => ({ box, price: PRICE_IN_A_PART })),
    closed,
    foreignPins: new Set(now.pins.filter((p) => now.view.netOfPin(p.key) === undefined || now.view.netOfPin(p.key) !== net).map((p) => spot(p.at))),
    foreignWires: now.doc.wires.filter((w) => now.view.netOfSegment(w.id) !== net),
  }
  const cost = costOf(leg, field) + TURN * (leg.length + 1)
  return cheaperTree(banks, outside, field, cost)
}

function isDrawnOtherwise(old: Side, now: Side, part: string): boolean {
  const shapeIn = ({ code, doc, byId }: Side) =>
    code.withLibrary(doc.library, () => {
      const alone = { ...byId.get(part)!, x: 0, y: 0 }
      return JSON.stringify([code.objectRect(alone, code.GRID), code.bodiesOf([alone]).map((body) => body.contour), code.pinsOf([alone]).map((p) => [p.key, spot(p.at)]).sort()])
    })
  return shapeIn(old) !== shapeIn(now)
}

function freePlaceOneStepAway(now: Side, part: string): Point | null {
  const { code, doc, pins, view } = now
  const { GRID } = code
  const module = now.byId.get(part)!
  const others = doc.objects.filter((o) => o.id !== part)
  const own = pins.filter((p) => objectOf(p.key) === part)
  const ownNets = new Set(own.map((p) => view.netOfPin(p.key)))
  const foreignWires = doc.wires.filter((w) => !ownNets.has(view.netOfSegment(w.id)))
  const foreignPins = pins.filter((p) => objectOf(p.key) !== part)
  const steps = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => ({ x: dx * GRID, y: dy * GRID }))).filter(({ x, y }) => x || y)
  return (
    steps.find((step) => {
      const there = { ...module, x: module.x + step.x, y: module.y + step.y }
      const box = extentIn(now, there)
      const pinsThere = own.map((p) => ({ x: p.at.x + step.x, y: p.at.y + step.y }))
      const isClear = code.withLibrary(doc.library, () => code.bodiesOf([there]).every((body) => !foreignWires.some((w) => code.runsThrough(w, body))))
      return isClear && !others.some((o) => gapBetween(box, extentIn(now, o)) <= 0) && !foreignPins.some((p) => gapBetween(box, { ...p.at, w: 0, h: 0 }) <= 0) && !pinsThere.some((at) => foreignWires.some((w) => liesOn(at, w)))
    }) ?? null
  )
}

type Verdict = { property: string; reason: string }

function verdictsOn({ old, now, notes }: Case, part: string, wires: readonly Wire[], crowded: ReadonlySet<string>): Verdict[] {
  const fault = (reason: string): Verdict[] => [{ property: THROUGH_A_PART, reason: `, ${reason}` }]
  const isOverAPin = (w: Wire) => now.pins.some((p) => liesOn(p.at, w) && (objectOf(p.key) === part || now.view.netOfPin(p.key) !== now.view.netOfSegment(w.id)))
  const isConnected = (w: Wire) => now.view.pinsOf(now.view.netOfSegment(w.id) ?? "").length > 0
  const def = now.byId.get(part)!.def
  const [connected, loose] = [wires.filter(isConnected), wires.filter((w) => !isConnected(w))]
  if (wires.some(isOverAPin)) return fault("over a pin")
  const isAnew = isDrawnOtherwise(old, now, part)
  const shift = shiftOf(old, now, old.byId.get(part)!)
  const madeRoom = (shift.x !== 0 || shift.y !== 0) && notes.some((note) => note.includes(nameIn(now, part)))
  if (loose.length && !isAnew && !madeRoom) return fault("a wire connected to nothing")
  if (!loose.every((w) => isLooseAsDrawn(old, now, w))) return fault("a wire connected to nothing, not as it was drawn")
  const free = loose.length && isAnew ? freePlaceOneStepAway(now, part) : null
  if (free) return fault(`a wire connected to nothing, with a free place one step away at ${spot(free)}`)
  const verdicts: Verdict[] = loose.length ? [{ property: isAnew ? LOOSE_ACROSS_A_CHANGED_MODULE : LOOSE_UNDER_A_MOVED_PART, reason: "" }] : []
  if (!connected.length) return verdicts
  if (!crowded.has(part)) return [...verdicts, { property: ACROSS_A_PART_OUTSIDE_A_CROWD, reason: "" }]
  const way = touchedBefore(old, part) ? null : wayRound(now, part, connected)
  if (!way) return [...verdicts, { property: ACROSS_A_CROWDED_PART, reason: "" }]
  if (def === "lx-lcbst") return [...verdicts, { property: ACROSS_THE_CHARGER_WITH_A_WAY_ROUND, reason: "" }]
  return [...verdicts, { property: LCDS.includes(def) ? ACROSS_AN_LCD_WITH_A_WAY_ROUND : ACROSS_A_PART_WITH_A_WAY_ROUND, reason: "" }]
}

function wiresKeepClear(found: Case) {
  const { saved, old, now, notes, movedParts, say } = found
  const [before, after] = [pinsRunOver(old), pinsRunOver(now)]
  const over = [...after].filter((key) => !before.has(key))
  if (after.size > before.size) say("wire over a foreign pin", over.slice(0, 5).map((key) => pinNameIn(now, key)).join(", "))
  const crossed = ({ code, doc, view, pins }: Side) =>
    code.withLibrary(doc.library, () => {
      const bodies = code.bodiesOf(doc.objects.filter((o) => !isBoard(o)))
      const ownNets = new Set(pins.map((p) => `${objectOf(p.key)} ${view.netOfPin(p.key)}`))
      const crossings = bodies.map((body) => [body.object.id, doc.wires.filter((w) => !ownNets.has(`${body.object.id} ${view.netOfSegment(w.id)}`) && code.runsThrough(w, body))] as const)
      return new Map(crossings.filter(([, wires]) => wires.length))
    })
  const [crossedBefore, stacked] = [crossed(old), partsStackedIn(old)]
  const newly = [...crossed(now)].filter(([id]) => !crossedBefore.has(id) && !stacked.has(id))
  const named = (crossings: typeof newly) => crossings.slice(0, 4).map(([id]) => nameIn(now, id)).join(", ")
  const crowded = newly.length ? crowdedIn(old) : new Set<string>()
  const judged = newly.flatMap((crossing) => {
    const [part, wires] = crossing
    const left = wires.every((w) => isLeftAsDrawn(old, now, part, w)) ? leftUnder(old, now, part) : null
    return (left ? [{ property: left, reason: "" }] : verdictsOn(found, part, wires, crowded)).map((verdict) => ({ crossing, ...verdict }))
  })
  for (const property of [...COUNTED_LOOKS, THROUGH_A_PART]) {
    const those = judged.filter((one) => one.property === property)
    if (those.length) say(property, named(those.map(({ crossing }) => crossing)) + those[0].reason, [...new Set(those.map(({ crossing: [part] }) => now.byId.get(part)!.def))].sort())
  }
  if (movedParts.length) return
  const placeOf = ({ a, b }: { a: Point; b: Point }) => [spot(a), spot(b)].sort().join(" ")
  const drawn = new Set(now.doc.wires.map(placeOf))
  const boxes = drawnAnewIn(old, now).flatMap((b) => [extentIn(old, b), extentIn(now, now.byId.get(b.id) ?? b)])
  const ofBoards = new Set(old.pins.filter((p) => old.byId.has(objectOf(p.key)) && hasMovedPins(old.byId.get(objectOf(p.key))!)).map((p) => old.view.netOfPin(p.key)))
  const boxOf = (w: { a: Point; b: Point }) => ({ x: Math.min(w.a.x, w.b.x), y: Math.min(w.a.y, w.b.y), w: Math.abs(w.a.x - w.b.x), h: Math.abs(w.a.y - w.b.y) })
  const near = new Set(old.doc.wires.filter((w) => boxes.some((b) => gapBetween(boxOf(w), b) < NEAR_CELLS * now.code.GRID)).map((w) => old.view.netOfSegment(w.id)))
  const laidAgain = notes.filter((note) => (saved.version ?? 1) < 4 && note.includes("it is laid again"))
  const saidAgain = (w: { id: string }) => old.view.pinsOf(old.view.netOfSegment(w.id) ?? "").some((key) => laidAgain.some((note) => note.includes(pinNameIn(now, key))))
  const redrawn = old.doc.wires.find((w) => !saidAgain(w) && !ofBoards.has(old.view.netOfSegment(w.id)) && !near.has(old.view.netOfSegment(w.id)) && !drawn.has(placeOf(w)))
  if (redrawn) say("wire redrawn though far from any board", placeOf(redrawn))
}

function coloursIn({ doc, view }: Side) {
  const colours = new Map<string, Set<string>>()
  for (const w of doc.wires) for (const key of view.pinsOf(view.netOfSegment(w.id) ?? "")) colours.set(key, (colours.get(key) ?? new Set()).add(w.color ?? "none"))
  return colours
}

type WireOfPins = { from?: { object?: string; pin?: string }; to?: { object?: string; pin?: string }; color?: string }

function coloursInTheFile(saved: Saved, { view }: Side) {
  const colours = new Map<string, Set<string>>()
  for (const { from, to, color } of [saved.wires ?? []].flat().filter(Boolean) as unknown as WireOfPins[])
    for (const end of [from, to]) {
      if (!end?.object || !end.pin) continue
      for (const key of view.pinsOf(view.netOfPin(`${end.object}:${end.pin}`) ?? "")) colours.set(key, (colours.get(key) ?? new Set()).add(color ?? "none"))
    }
  return colours
}

function coloursKept({ saved, old, now, notes, say }: Case) {
  const inTheFile = coloursInTheFile(saved, old)
  const saidGone = (key: string) => now.view.pinsOf(now.view.netOfPin(key) ?? "").some((mate) => notes.some((note) => / parts? of the wire at /.test(note) && note.includes(` at ${pinNameIn(now, mate)} is gone`)))
  const [before, after] = [coloursIn(old), coloursIn(now)]
  for (const [key, was] of before) {
    const is = after.get(key)
    if (!is) continue
    const [invented, lost] = [[...is].filter((c) => !was.has(c) && !inTheFile.get(key)?.has(c)), [...was].filter((c) => !is.has(c))]
    if (invented.length) return say("wire colour changed", `${pinNameIn(now, key)}: ${[...was]} -> ${[...is]}`)
    if (lost.length && !saidGone(key)) return say("wire colour lost", `${pinNameIn(now, key)}: ${[...was]} -> ${[...is]}`)
  }
}

function wellFormed({ old, now, say }: Case) {
  const { GRID } = now.code
  const wrong = now.doc.wires.find((w) => ![w.a.x, w.a.y, w.b.x, w.b.y].every((v) => Number.isInteger((v * 2) / GRID)) || spot(w.a) === spot(w.b))
  if (wrong && old.doc.wires.every((w) => [w.a.x, w.a.y, w.b.x, w.b.y].every((v) => Number.isInteger((v * 2) / GRID)))) say("wire off the grid", JSON.stringify(wrong))
  if (new Set(now.doc.wires.map((w) => w.id)).size < now.doc.wires.length) say("wire ids repeat", "")
}

export function check(released: SchematicCode, current: SchematicCode, saved: Saved, joined?: readonly (readonly string[])[]): Checked {
  const findings: Finding[] = []
  const say = (property: string, detail: string, across?: string[]) => void findings.push({ property, detail, ...(across && { across }) })
  const readByReleased = () => released.upgraded(copy(saved)).doc
  const input = frozen(copy(saved))
  const started = performance.now()
  let next: ReturnType<SchematicCode["upgraded"]>
  try {
    next = current.upgraded(input)
  } catch (error) {
    const ms = performance.now() - started
    try {
      readByReleased()
    } catch {
      return { findings, ms, notes: [], rewired: [], old: null, now: null }
    }
    say("does not open", String((error as Error).stack).split("\n").slice(0, 4).join(" | "))
    return { findings, ms, notes: [], rewired: [], old: null, now: null }
  }
  const ms = performance.now() - started
  const { notes, rewired } = next
  const [old, now] = [sideOf(released, readByReleased()), sideOf(current, copy(next.doc))]
  const movedParts = old.doc.objects.filter((o) => {
    if (!now.byId.has(o.id) || hasMovedPins(o)) return false
    const shift = shiftOf(old, now, o)
    return shift.x !== 0 || shift.y !== 0
  })
  const known = new Set(old.pins.map((p) => p.key))
  const joinedAsSaved = joined?.map((net) => net.filter((key) => known.has(key))).filter((net) => net.length > 1) ?? old.topology.joined
  const found: Case = { saved, old, now, joinedAsSaved, netsAreAsSaved: !!joined || saved.version === (old.doc as Saved).version, notes, rewired, boards: old.doc.objects.filter(hasMovedPins), inContact: partsInContact(old), movedParts, say }
  for (const property of [connections, notesAreTrue, hangingWires, objectsKept, statesKept, partsStay, nothingCovered, wiresKeepClear, coloursKept, wellFormed]) property(found)
  if (!isDeepStrictEqual(input, saved)) say("input changed", "")
  const again = current.upgraded(copy(saved))
  if (!isDeepStrictEqual(copy(again.doc), now.doc) || !isDeepStrictEqual(again.notes, notes)) say("differs from run to run", "")
  const twice = current.upgraded(copy(next.doc))
  if (!isDeepStrictEqual(copy(twice.doc), now.doc) || twice.notes.length || twice.rewired.length) say("changes on the second opening", twice.notes.join(" ").slice(0, 200))
  return { findings, ms, notes, rewired, old: old.doc, now: now.doc, plugs: plugsOver(released, old.doc, current, now.doc) }
}
