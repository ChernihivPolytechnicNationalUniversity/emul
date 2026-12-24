import { colourNote, withColoursKept, type ColourGone } from "./colours-kept"
import { contactsIn, placesFor, shiftedBy, type Plan, type Scene } from "./board-places"
import { rewired } from "./board-wires"
import { boardLayoutOf } from "./boards/seal"
import { formerPart, VERSION_5_PARTS } from "./former-boards"
import { GRID, objectIndex, objectPins, objectRect, unionOf } from "./geometry"
import { seatedCaps } from "./jumper"
import { pinsOf } from "./pin-index"
import { contourOf } from "./placement"
import { getDef, partInitial, withStandIns } from "./registry"
import { setOut } from "./set-out"
import { differenceOf, isSame, netsIn, type Difference, type Net } from "./topology"
import { positionCount, stateAt, switchPosition } from "./switch-position"
import { partKey, pinKey, type ComponentDef, type PlacedObject, type Point, type Schematic } from "./types"
import { listed, nameOf, pinName, refOf } from "./upgrade-names"
import { inNormalForm } from "./wire-edits"
import type { Box } from "./wires/pressed-route"
import { exactPointCode, samePoint, seededIds, type PointCode, type WireSegment } from "./wires/segment"

const FORMER = "former:"
const STATES_PER_NET = 40_000
const STATES_TO_SPARE = 1_000_000
const MOST_STATES = 16_000_000
const STATES_PER_PIN_SET_OUT = 100_000

const OUTLINE_CELLS = 0.02

const outlineOf = (def: ComponentDef): Box => unionOf([...contourOf(def)])

const isRearranged = (former: ComponentDef, def: ComponentDef) =>
  former.width !== def.width || former.height !== def.height || former.pins.length !== def.pins.length || former.pins.some((was) => !def.pins.some((pin) => pin.id === was.id && pin.x === was.x && pin.y === was.y))

function outgrew(former: ComponentDef, def: ComponentDef): boolean {
  const [was, is] = [outlineOf(former), outlineOf(def)]
  return is.w > was.w + OUTLINE_CELLS || is.h > was.h + OUTLINE_CELLS
}

function hasOutlineOf(former: ComponentDef, def: ComponentDef): boolean {
  const [was, is] = [outlineOf(former), outlineOf(def)]
  return ([was.x - is.x, was.y - is.y, was.x + was.w - is.x - is.w, was.y + was.h - is.y - is.h]).every((by) => Math.abs(by) <= OUTLINE_CELLS)
}

function formersOf(objects: readonly PlacedObject[]): Map<string, ComponentDef> {
  return new Map([...new Set(objects.map((o) => o.def))].flatMap((id) => {
    const def = getDef(id)
    const former = def && formerPart(def)
    return former ? [[id, former] as const] : []
  }))
}

const isRedrawn = (former: ComponentDef, def: ComponentDef) => isRearranged(former, def) || !hasOutlineOf(former, def)

export const underFormerParts = <T>(objects: readonly PlacedObject[], run: () => T): T => withStandIns(formersOf(objects), run)

const centreOf = ({ x, y, w, h }: Box): Point => ({ x: x + w / 2, y: y + h / 2 })

const keepsItsPinsTogether = (before: PlacedObject, pinsNow: ReadonlyMap<string, Point>, held: { key: string; point: Point }) =>
  objectPins(before, GRID).every(({ key, point }) => {
    const [now, heldNow] = [pinsNow.get(key), pinsNow.get(held.key)!]
    return !!now && samePoint({ x: now.x - heldNow.x, y: now.y - heldNow.y }, { x: point.x - held.point.x, y: point.y - held.point.y })
  })

function whereItStood(before: PlacedObject, board: PlacedObject): PlacedObject {
  const pinsNow = new Map(objectPins(board, GRID).map((p) => [p.key, p.point]))
  const { anchor } = VERSION_5_PARTS[board.def]
  const held = objectPins(before, GRID).find((p) => (anchor ? p.key === pinKey(board.id, anchor) : pinsNow.has(p.key)))!
  const now = pinsNow.get(held.key)!
  if (anchor || keepsItsPinsTogether(before, pinsNow, held)) return shiftedBy(board, { x: held.point.x - now.x, y: held.point.y - now.y })
  const [was, is] = [centreOf(objectRect(before, GRID)), centreOf(objectRect(board, GRID))]
  const inStep = (from: number, to: number, by: number) => to - from + Math.round((by - to + from) / GRID) * GRID
  return shiftedBy(board, { x: inStep(now.x, held.point.x, was.x - is.x), y: inStep(now.y, held.point.y, was.y - is.y) })
}

type Attempt = { doc: Schematic; coloursGone: readonly ColourGone[]; objects: readonly PlacedObject[]; crowded: readonly Point[]; spent: number; nets: readonly Net[]; difference: Difference; setOut?: ReadonlySet<string> }

const ASIDE: Plan = { toFreeSpace: new Set(), crowded: [] }

function attempted(doc: Schematic, scene: Scene, plan: Plan, allowance: number, newId: () => string): Attempt {
  const objects = placesFor(scene, plan)
  const { wires, crowded, spent } = rewired(scene, objects, allowance, newId)
  return { ...drawnWith(doc, scene, objects, wires, newId), objects, crowded, spent }
}

function drawnWith(doc: Schematic, scene: Scene, objects: readonly PlacedObject[], wires: readonly WireSegment[], newId: () => string): Pick<Attempt, "doc" | "nets" | "difference" | "coloursGone"> {
  const pins = pinsOf(objects)
  const drawn = inNormalForm({ ...doc, objects: [...objects], wires: [...wires] })
  const kept = withColoursKept(scene.nets, netsIn(drawn.wires, pins), pins, newId)
  const painted = kept.wires ? inNormalForm({ ...drawn, wires: [...kept.wires] }) : drawn
  const nets = netsIn(painted.wires, pins)
  return { doc: painted, nets, difference: differenceOf(scene.nets, nets), coloursGone: kept.gone }
}

const missing = ({ difference }: Attempt) => difference.pins.size + (difference.loose ? 1 : 0)

type Rung = (scene: Scene, after: Attempt | null) => Plan | null

export const LADDER = {
  asItStands: () => ASIDE,
  roomAroundTheBlocked: (_, after) => (after?.crowded.length ? { ...ASIDE, crowded: after.crowded } : null),
  strandedBoardsApart: ({ boards }, after) => {
    const stranded = new Set([...(after?.difference.pins ?? [])].map((key) => refOf(key).object).filter((id) => boards.has(id)))
    return stranded.size ? { ...ASIDE, toFreeSpace: stranded } : null
  },
  everyBoardApart: ({ boards }) => ({ ...ASIDE, toFreeSpace: new Set(boards.keys()) }),
} satisfies Record<string, Rung>

function setOutBeside(doc: Schematic, scene: Scene, reached: Attempt, statesToSetOut: Effort["statesToSetOut"], newId: () => string): Attempt {
  const { objects, wires, moved, spent } = setOut(scene, reached.doc, reached.difference.pins, statesToSetOut, newId)
  return { ...drawnWith(doc, scene, objects, wires, newId), objects, crowded: [], spent, setOut: moved }
}

export type LaidOut = { readonly doc: Schematic; readonly notes: string[]; readonly setOut: string[]; readonly spent: number }

export type Effort = { readonly ladder: readonly Rung[]; readonly statesFor: (nets: number) => number; readonly statesToSetOut: (pins: number) => number }

const statesFor = (nets: number) => Math.min(MOST_STATES, STATES_TO_SPARE + STATES_PER_NET * nets)

export const statesToSetOut = (pins: number) => STATES_TO_SPARE + STATES_PER_PIN_SET_OUT * pins

const EFFORT: Effort = { ladder: Object.values(LADDER), statesFor, statesToSetOut }

function bestAttempt(doc: Schematic, scene: Scene, { ladder, statesFor, statesToSetOut }: Effort, newId: () => string): Attempt {
  const allowance = statesFor(scene.nets.length)
  let left = allowance
  const attempt = (plan: Plan) => {
    const made = attempted(doc, scene, plan, left, newId)
    left = Math.max(0, left - made.spent)
    return made
  }
  let best: Attempt | null = null
  for (const rung of ladder) {
    if (best && (isSame(best.difference) || !left)) break
    const plan = rung(scene, best)
    if (!plan) continue
    const made = attempt(plan)
    if (!best || missing(made) < missing(best)) best = made
  }
  const reached = best ?? attempt(ASIDE)
  const spent = allowance - left
  if (!reached.difference.pins.size) return { ...reached, spent }
  const made = setOutBeside(doc, scene, reached, statesToSetOut, newId)
  return { ...(missing(made) < missing(reached) ? made : reached), spent: spent + made.spent }
}

function socketsFirst(boards: readonly PlacedObject[]): PlacedObject[] {
  const [sockets, plugs] = [true, false].map((is) => boards.filter((o) => !!getDef(o.def)!.pinsAreSockets === is))
  return [...sockets, ...plugs]
}

export function boardsAsLaidOut(saved: Schematic, effort: Partial<Effort> = {}): LaidOut {
  const formers = new Map([...formersOf(saved.objects)].filter(([id, former]) => isRedrawn(former, getDef(id)!)))
  if (!formers.size) return { doc: saved, notes: [], setOut: [], spent: 0 }
  const redrawn = saved.objects.filter((o) => formers.has(o.def))
  return withStandIns(new Map([...formers].map(([id, former]) => [FORMER + id, former])), () => {
    const byId = objectIndex(saved.objects)
    const base = inNormalForm({ ...saved, objects: saved.objects.map((o) => (formers.has(o.def) ? { ...o, def: FORMER + o.def } : o)) })
    const newId = seededIds([...base.objects.map((o) => o.id), ...base.wires.map((w) => w.id)], new Set(base.wires.map((w) => w.id)))
    const hasMovedPins = (o: PlacedObject) => formers.has(byId.get(o.id)!.def) && isRearranged(formers.get(byId.get(o.id)!.def)!, getDef(byId.get(o.id)!.def)!)
    const boards = new Map(socketsFirst(base.objects.filter(hasMovedPins)).map((o) => [o.id, whereItStood(o, byId.get(o.id)!)]))
    const stands = new Map(base.objects.map((o) => [o.id, boards.get(o.id) ?? byId.get(o.id)!]))
    const scene: Scene = { before: base.objects, stands, boards, nets: netsIn(base.wires, pinsOf(base.objects)) }
    const made = bestAttempt({ ...saved, parts: switchesAtTheirPositions(redrawn, saved.parts) }, scene, { ...EFFORT, ...effort }, newId)
    return { doc: made.doc, spent: made.spent, setOut: namesOf(made.setOut ?? [], byId), notes: [...redrawn.flatMap(capsOnOnePost(saved)), ...notesOn(scene, made, byId)] }
  })
}

function switchesAtTheirPositions(boards: readonly PlacedObject[], saved: Schematic["parts"]): Schematic["parts"] {
  const parts = { ...saved }
  for (const board of boards)
    for (const part of getDef(board.def)!.parts) {
      const key = partKey(board.id, part.id)
      if (part.type !== "switch" || !part.positions || !parts[key] || parts[key].position !== undefined) continue
      parts[key] = stateAt(switchPosition(parts[key], positionCount(part)), positionCount(part))
    }
  return parts
}

const capsOnOnePost = (doc: Schematic) => (board: PlacedObject): string[] => {
  const def = getDef(board.def)!
  return (boardLayoutOf(def)?.parts ?? []).flatMap((p) => {
    if (p.kind !== "Jumper") return []
    const fitted = p.links.flatMap((id, i) => ((doc.parts[partKey(board.id, id)] ?? partInitial(def, id)).on ? [i + 1] : []))
    const areAtOdds = (one: number, other: number) => p.links[one - 1] !== p.links[other - 1] && seatedCaps(p.pattern, [one, other]).length < 2
    const sharing = fitted.filter((one) => fitted.some((other) => areAtOdds(one, other))).map((position) => p.links[position - 1])
    return sharing.length ? [`${nameOf(board)}: ${listed(sharing)} are all on, as they were saved, but on the real board they share a post and a post holds one cap. Leave one of them on to match the board.`] : []
  })
}

const namesOf = (ids: Iterable<string>, byId: ReadonlyMap<string, PlacedObject>) => [...new Set([...ids].map((id) => nameOf(byId.get(id)!)))].sort()

const isAre = (names: readonly unknown[]) => (names.length === 1 ? "is" : "are")

function whatChanged({ before, stands }: Scene, named: (ids: Iterable<string>) => string[]): string {
  const redrawn = before.flatMap((o) => (o.def === stands.get(o.id)!.def ? [] : [{ id: o.id, former: getDef(o.def)!, def: getDef(stands.get(o.id)!.def)! }]))
  const larger = redrawn.filter(({ former, def }) => outgrew(former, def))
  const rearranged = redrawn.filter((part) => !larger.includes(part) && isRearranged(part.former, part.def))
  const others = redrawn.filter((part) => !larger.includes(part) && !rearranged.includes(part))
  const [largerNames, rearrangedNames, otherNames] = [larger, rearranged, others].map((parts) => named(parts.map(({ id }) => id)))
  return [
    ...(rearrangedNames.length ? [`the pins of ${listed(rearrangedNames)} are arranged differently`] : []),
    ...(largerNames.length ? [`${listed(largerNames)} ${isAre(largerNames)} drawn larger`] : []),
    ...(otherNames.length && !largerNames.length && !rearrangedNames.length ? [`${listed(otherNames)} ${isAre(otherNames)} drawn differently`] : []),
  ].join(" and ")
}

const looseKeys = (nets: readonly Net[]) => nets.filter((net) => !net.pins.length).map((net) => net.wires.flatMap((w) => [w.a, w.b]).map(exactPointCode).sort().join(" "))

function looseMoved(before: readonly Net[], after: readonly Net[]): number {
  const stay = new Set(looseKeys(after))
  return looseKeys(before).filter((key) => !stay.has(key)).length
}

function stillOnABoard(scene: Scene, at: ReadonlyMap<string, Point>): ReadonlySet<string> {
  const touching = new Map<string, Set<string>>()
  const touch = (a: string, b: string) => touching.set(a, (touching.get(a) ?? new Set()).add(b))
  for (const keys of contactsIn(scene.before)) {
    const known = keys.filter((key) => at.has(key))
    const groups = new Map<PointCode, string[]>()
    for (const key of known) groups.set(exactPointCode(at.get(key)!), [...(groups.get(exactPointCode(at.get(key)!)) ?? []), refOf(key).object])
    for (const [first, ...rest] of groups.values())
      for (const id of rest) {
        touch(first, id)
        touch(id, first)
      }
  }
  const reached = new Set(scene.boards.keys())
  for (const id of reached) for (const next of touching.get(id) ?? []) reached.add(next)
  return reached
}

function notesOn(scene: Scene, { objects, nets, difference, coloursGone, setOut = new Set() }: Attempt, byId: ReadonlyMap<string, PlacedObject>): string[] {
  const named = (ids: Iterable<string>) => namesOf(ids, byId)
  const because = `${whatChanged(scene, named)} now.`
  const at = new Map(pinsOf(objects).map((p) => [p.key, p.at]))
  const formerly = scene.stands
  const onABoard = stillOnABoard(scene, at)
  const leftTheirPlace = objects.filter((o) => !samePoint(o, formerly.get(o.id)!)).map((o) => o.id)
  const moved = leftTheirPlace.filter((id) => !setOut.has(id))
  const movedToTheRow = leftTheirPlace.filter((id) => setOut.has(id))
  const movedBoards = moved.filter((id) => scene.boards.has(id))
  const movedParts = moved.filter((id) => !onABoard.has(id))
  const movedAlong = moved.filter((id) => !scene.boards.has(id) && onABoard.has(id))
  const lost = scene.nets.filter((net) => net.pins.some((key) => difference.pins.has(key)))
  const moreLoose = looseMoved(scene.nets, nets)
  const notes: string[] = []
  if (movedBoards.length) notes.push(`${listed(named(movedBoards))} moved to a free place: ${because}`)
  if (movedParts.length) notes.push(`${listed(named(movedParts))} moved to make room: ${because}`)
  if (movedAlong.length) notes.push(`${listed(named(movedAlong))} moved too, to stay in contact: ${because}`)
  if (movedToTheRow.length) notes.push(`${listed(named(movedToTheRow))} moved to a free place, in a row beside the drawing: where they stood there was no room left for their wires.${lost.length ? "" : " Every connection between them is kept."}`)
  if (moreLoose) notes.push(`${moreLoose} loose wire${moreLoose === 1 ? "" : "s"} moved off the boards' pins: ${because}`)
  for (const net of lost) notes.push(untied(net, byId))
  for (const colour of coloursGone) if (!difference.pins.has(colour.pin)) notes.push(colourNote(colour, byId))
  const netOf = new Map(nets.flatMap((net) => net.pins.map((key) => [key, net] as const)))
  for (const [first, ...rest] of contactsIn(scene.before))
    for (const key of rest) {
      const [a, b] = [at.get(first), at.get(key)]
      if (a && b && !samePoint(a, b) && netOf.has(first) && netOf.get(first) === netOf.get(key)) notes.push(`${pinName(first, byId)} and ${pinName(key, byId)} touched where they stood before; a wire joins them now.`)
    }
  return notes
}

function untied(net: Net, byId: ReadonlyMap<string, PlacedObject>): string {
  const pins = net.pins.map((key) => pinName(key, byId))
  if (pins.length === 1) return `The wire with a free end at ${pins[0]} found no room beside the board as it is drawn now, so it is taken off.`
  return `The wire${pins.length > 2 ? "s" : ""} between ${listed(pins)} could not be laid to where the board's pins are now, so ${pins.length > 2 ? "they are" : "it is"} taken off: draw ${pins.length > 2 ? "them" : "it"} again.`
}

