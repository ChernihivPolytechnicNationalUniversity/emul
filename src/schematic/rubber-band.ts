import { editedObjects } from "./pin-index"
import { splicedAt } from "./splice"
import { GRID, objectRect, snap, type FlipAxis, type Rect, type RoutedWire, type Turn } from "./geometry"
import { flipLine, flipSelection, landedInPlace, type InPlace, selectionStep, turnedAbout, turnedSelection, turnPivot } from "./orient"
import { designatorRects, footprint } from "./placement"
import { getDef } from "./registry"
import { BoxIndex, SpatialIndex } from "./spatial"
import { bodiesOf, bodyRefusal, crossable, crossedBody, leftUnderTheBody, segmentBox, shiftedBody, spliceSpan, staysThrough, type Body, type Touched } from "./body-crossing"
import { coverRefusal } from "./covered-posts"
import type { ComponentDef, PlacedObject, Point, Schematic } from "./types"
import { keepSheet, detachedMove, moved, pinsOf, reoriented, travellingIn, travellingWires, viewOf, wiringOf, withSegments, type NewId, type Wiring } from "./wire-edits"
import { normalOffset, planDrag, translate, type DragBox, type DragCommit, type DragConflict, type DragFrame, type DragMove, type DragPlan } from "./wires/drag"
import { pinPartition, WireGraph, type WireNets } from "./wires/graph"
import { entersBox, HALF_CELL, isDiagonal, samePoint, type WirePin, type WireSegment } from "./wires/segment"
import { WireSheet } from "./wires/sheet"
import { laidPastSockets, laidRoundWhatIsThere, type PastSockets } from "./wires/past-sockets"
import { rejoined, relaid } from "./wires/rejoin"

export type Carried = { readonly objects: ReadonlySet<string>; readonly wires?: ReadonlySet<string> }

export type Unlaid = { readonly at: Point; readonly net: string; readonly pin?: string; readonly kept: boolean }

export type Landed = { readonly doc: Schematic; readonly unlaid: readonly Unlaid[]; readonly at: Point; readonly refused?: readonly DragConflict[]; readonly crowded?: true }

export type DragOptions = { readonly detach?: boolean; readonly index?: SpatialIndex }

export type SegmentDragOptions = { readonly detach?: boolean; readonly selection?: ReadonlySet<string> }

const randomId: NewId = () => crypto.randomUUID()

export const UNLAID = { title: "wire left where it was", why: "Laying it to the new place would have touched another net's wire or pin, so nothing was joined: the wire stays where it was and the pin is open. Draw it again or move the part." }

export const WIRES_REFUSED = { title: "Not done: the wires could not follow", why: "Laying them again would have joined another net or deleted a wire, so nothing changed. Move the part to a clearer spot first." }

export const CONTACT_OPENED = { title: "contact opened", why: "No wire could join those pins again without touching another net, so they are open now. Draw the wire or move the part." }

export const TURN_REFUSED = { title: "Not turned", why: "Turning or mirroring it would lay a wire through a part's body or put a pin on a crossing or another net's wire, so nothing changed." }

export const TURN_CROWDED = { title: "Not turned", why: "Turned there it would lie on another part, and no free spot is near enough to move it to, so nothing changed. Make room around it first." }

export const WIRE_MOVE_REFUSED = { title: "Wire not moved", why: "There it would cross a part's body, lie along another net's wire or end on another net's pin, so it stayed where it was." }

export const DRAG_REFUSED = { title: "Nowhere clean to put it", why: "The drop would lay a wire through a part's body, put a pin on a crossing or lay a wire along another net's wire, so nothing changed." }

const ZERO: Point = { x: 0, y: 0 }

const EMPTY_FRAME: DragFrame = { pieces: [], replaced: new Set(), pins: new Map(), blocked: false, conflicts: [], reroutes: [], joins: [] }

const touchedBy = (edit: DragCommit["edit"], objects: ReadonlySet<string>, coversChecked: boolean): Touched => ({ wires: edit.add ?? [], objects, coversChecked })

function auditedLanding(before: Schematic, result: Landed, touched?: Touched): Landed {
  const refusal = bodyRefusal(before, result.doc, touched) ?? coverRefusal(before, result.doc)
  return refusal ? { doc: before, unlaid: [], at: ZERO, refused: [{ at: refusal.at, reason: refusal.refused, piece: refusal.nets[0], nets: refusal.nets }] } : result
}

function rejoinedLanding(before: Schematic, wiring: () => Wiring, result: Landed, touched: Touched, newId: NewId): Landed {
  const landed = auditedLanding(before, result, touched)
  const lost = landed.unlaid.flatMap((u) => (u.pin ? [u.pin] : []))
  if (landed.refused || !lost.length) return landed
  const { doc, pins } = rejoined(wiring(), landed.doc, lost, newId)
  if (!pins.size) return landed
  const netsWithPins = new Set(landed.unlaid.flatMap((u) => (u.pin ? [u.net] : [])))
  const openNets = new Set(landed.unlaid.flatMap((u) => (u.pin && !pins.has(u.pin) ? [u.net] : [])))
  const stillOpen = landed.unlaid.filter((u) => openNets.has(u.net) || !netsWithPins.has(u.net))
  const again = auditedLanding(before, { ...landed, doc, unlaid: splitsANet(wiring(), doc) ? stillOpen : [] })
  return again.refused ? landed : again
}

function splitsANet(before: Wiring, after: Schematic): boolean {
  const nets = viewOf(after)
  return pinPartition(before.view).some((group) => group.length > 1 && group.some((pin) => nets.netOfPin(pin) === undefined || nets.netOfPin(pin) !== nets.netOfPin(group[0])))
}

type Settling = { readonly before: Schematic; readonly wiring: () => Wiring; readonly ids: ReadonlySet<string>; readonly commit: DragCommit; readonly mayJoin: boolean; readonly onItsOwnWire?: boolean; readonly relay: () => Landed | null }

function relaidLanding(before: Schematic, wiring: Wiring, ids: ReadonlySet<string>, placed: Schematic, at: Point, newId: NewId): Landed | null {
  const fits = (doc: Schematic) => !auditedLanding(before, { doc, unlaid: [], at }).refused
  const doc = relaid(before, wiring, placed, new Set(carriedPins(before, ids).map((p) => p.key)), fits, newId)
  return doc && { doc, unlaid: [], at }
}

function settledLanding({ before, wiring, commit, mayJoin, onItsOwnWire, ids, relay }: Settling, result: Landed, touched: Touched, newId: NewId): Landed {
  const landed = rejoinedLanding(before, wiring, result, touched, newId)
  if (landed.refused) return relay() ?? landed
  if (!landed.unlaid.length && !commit.joins.length && !onItsOwnWire) return landed
  const base = wiring()
  const lost = landed.unlaid.some((u) => u.pin) || (landed.unlaid.length > 0 && splitsANet(base, landed.doc))
  const joined = newJoins(base, viewOf(landed.doc), pinsOf(before.objects))
  const shorted = joined.some(([a, b]) => objectOf(a) === objectOf(b) && ids.has(objectOf(a)))
  if (!lost && !shorted && !onItsOwnWire && (mayJoin || !joined.length)) return landed
  return relaidLanding(before, base, ids, landed.doc, landed.at, newId) ?? landed
}

function newJoins(before: Wiring, after: WireNets, pins: readonly WirePin[]): [string, string][] {
  const firstOf = new Map<string, string>()
  const joins: [string, string][] = []
  for (const { key } of pins) {
    const net = after.netOfPin(key)
    if (net === undefined) continue
    const first = firstOf.get(net)
    if (first === undefined) firstOf.set(net, key)
    else if (before.view.netOfPin(first) === undefined || before.view.netOfPin(first) !== before.view.netOfPin(key)) joins.push([first, key])
  }
  return joins
}

const objectOf = (key: string) => key.slice(0, key.indexOf(":"))

function isCurrent(doc: Schematic, wiring: Wiring | undefined): wiring is Wiring {
  if (!wiring || wiring.source.objects !== doc.objects || wiring.source.wires !== doc.wires) return false
  try {
    void wiring.view.nets
    return true
  } catch {
    return false
  }
}

export const currentWiring = (doc: Schematic, wiring?: Wiring): Wiring => (isCurrent(doc, wiring) ? wiring : wiringOf(new WireGraph(), doc))

const axisAligned = (p: Point | undefined) => (p && (p.x === 0) !== (p.y === 0) ? p : undefined)

const otherEnd = (s: WireSegment, p: Point) => (samePoint(s.a, p) ? s.b : s.a)

type Hanging = { readonly pin: WirePin; readonly segments: readonly WireSegment[] }

function hangingChains(sheet: WireSheet, pins: readonly WirePin[]): Hanging[] {
  const out: Hanging[] = []
  for (const pin of pins)
    for (const first of sheet.endsAt(pin.at)) {
      const chain = [first]
      let at = otherEnd(first, pin.at)
      let through = first
      for (;;) {
        if (sheet.pinsAt(at).length) break
        const ends = sheet.endsAt(at)
        if (ends.length === 1) {
          out.push({ pin, segments: chain })
          break
        }
        if (ends.length !== 2) break
        through = ends[0] === through ? ends[1] : ends[0]
        if (chain.includes(through)) break
        chain.push(through)
        at = otherEnd(through, at)
      }
    }
  return out
}

function attachedRuns(sheet: WireSheet, pins: readonly WirePin[]): Set<string> {
  const out = new Set<string>()
  for (const pin of pins)
    for (const first of sheet.endsAt(pin.at)) {
      let at = otherEnd(first, pin.at)
      let through = first
      out.add(first.id)
      while (!sheet.pinsAt(at).length) {
        const ends = sheet.endsAt(at)
        if (ends.length !== 2) break
        through = ends[0] === through ? ends[1] : ends[0]
        if (out.has(through.id)) break
        out.add(through.id)
        at = otherEnd(through, at)
      }
    }
  return out
}

function stayingRoutes(doc: Schematic, sheet: WireSheet, ids: ReadonlySet<string>, carriedWires: ReadonlySet<string>): RoutedWire[] {
  const leaving = attachedRuns(sheet, carriedPins(doc, ids))
  return doc.wires.filter((w) => !leaving.has(w.id) && !carriedWires.has(w.id)).map((w) => ({ id: w.id, pts: [w.a, w.b], owner: [] }))
}

const pointKey = (p: Point) => `${p.x},${p.y}`

const SYMMETRIC_ELEMENTS = new Set(["R", "C", "L", "SW"])

function endsInterchangeable(def: ComponentDef): boolean {
  if (def.pins.length !== 2 || def.pins.some((pin) => pin.label || pin.kind === "node")) return false
  const ends = new Set(def.pins.map((pin) => pin.id))
  return (def.model ?? []).every((element) => SYMMETRIC_ELEMENTS.has(element.kind) && "a" in element && "b" in element && ends.has(String(element.a)) && ends.has(String(element.b)) && element.a !== element.b)
}

function pinsThatMove(doc: Schematic, pins: readonly WirePin[], after: ReadonlyMap<string, WirePin>): readonly WirePin[] {
  const pointsOf = (list: Iterable<WirePin>, id: string) => [...list].filter((p) => objectOf(p.key) === id).map((p) => pointKey(p.at)).sort().join(" ")
  const swapped = new Set(
    [...new Set(pins.map((p) => objectOf(p.key)))].flatMap((id) => doc.objects.find((o) => o.id === id) ?? []).filter((o) => {
      const def = getDef(o.def)
      return def && endsInterchangeable(def) && pointsOf(pins, o.id) !== "" && pointsOf(pins, o.id) === pointsOf(after.values(), o.id)
    }).map((o) => o.id),
  )
  return swapped.size ? pins.filter((p) => !swapped.has(objectOf(p.key))) : pins
}

const hangingRuns = (sheet: WireSheet, pins: readonly WirePin[]): Set<string> => new Set(hangingChains(sheet, pins).flatMap((h) => h.segments.map((s) => s.id)))

function joinsNoOtherPin(sheet: WireSheet, pins: readonly WirePin[]): boolean {
  const loose = hangingRuns(sheet, pins)
  return [...attachedRuns(sheet, pins)].every((id) => loose.has(id))
}

function freeChain(sheet: WireSheet, first: WireSegment): WireSegment[] | null {
  const chain = [first]
  for (const start of [first.a, first.b]) {
    let at = start
    let through = first
    for (;;) {
      if (sheet.pinsAt(at).length) return null
      const ends = sheet.endsAt(at)
      if (ends.length === 1) break
      if (ends.length !== 2) return null
      through = ends[0] === through ? ends[1] : ends[0]
      if (chain.includes(through)) return null
      chain.push(through)
      at = otherEnd(through, at)
    }
  }
  return chain
}

function selectedSegments(sheet: WireSheet, selection: ReadonlySet<string>): WireSegment[] {
  return [...selection].flatMap((id) => sheet.segment(id) ?? [])
}

function withWholeFreeChains(sheet: WireSheet, wires: ReadonlySet<string>): ReadonlySet<string> {
  if (!wires.size) return wires
  const whole = new Set(wires)
  for (const id of wires) {
    const segment = sheet.segment(id)
    const chain = segment && freeChain(sheet, segment)
    if (chain) for (const s of chain) whole.add(s.id)
  }
  return whole
}

const drawnBody = (o: PlacedObject): Rect => footprint(o, GRID)?.box ?? objectRect(o, GRID)

const crosses = (a: Point, b: Point, r: Rect) => entersBox({ a, b }, r)

const middleOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })

class BodyGuard {
  private objects: SpatialIndex | undefined
  private wires: BoxIndex<WireSegment> | undefined
  private readonly carried: readonly Body[]
  private readonly doc: Schematic
  private readonly carriedIds: ReadonlySet<string>
  private readonly index: SpatialIndex | undefined

  constructor(doc: Schematic, carriedIds: ReadonlySet<string>, index?: SpatialIndex) {
    this.doc = doc
    this.carriedIds = carriedIds
    this.index = index
    this.carried = bodiesOf(doc.objects.filter((o) => carriedIds.has(o.id))).filter(crossable)
  }

  judged(frame: DragFrame, move: Point): DragFrame {
    if (frame.blocked) return frame
    const conflict = this.crossing(frame, move)
    return conflict ? { ...frame, blocked: true, conflicts: [...frame.conflicts, conflict] } : frame
  }

  private staticNear(box: Rect): Body[] {
    this.objects ??= this.index ?? new SpatialIndex(this.doc.objects, GRID)
    return bodiesOf(this.objects.query(box).filter((o) => !this.carriedIds.has(o.id)))
  }

  private crossing(frame: DragFrame, move: Point): DragConflict | null {
    const moved = this.carried.map((b) => shiftedBody(b, move.x, move.y))
    for (const piece of frame.pieces) {
      const body = crossedBody(piece, [...this.staticNear(segmentBox(piece)), ...moved], leftUnderTheBody)
      if (body) return { at: middleOf(body.box), reason: "body", piece: piece.id, nets: [piece.net, body.object.id] }
    }
    if (!moved.length) return null
    this.wires ??= new BoxIndex(this.doc.wires, segmentBox, 16 * GRID)
    for (const body of moved) {
      const near: WireSegment[] = []
      this.wires.some(body.box, (s) => !frame.replaced.has(s.id) && near.push(s) < 0)
      const span = spliceSpan(body, near)
      const covered = near.find((s) => staysThrough(s, body, span))
      if (covered) return { at: middleOf(body.box), reason: "body", piece: covered.id, part: body.object.id, nets: [covered.id, body.object.id] }
    }
    return null
  }
}

class Surroundings {
  private index: SpatialIndex | undefined
  private readonly objects: readonly PlacedObject[]
  private readonly carried: ReadonlySet<string>
  private readonly extra: readonly Rect[]

  constructor(doc: Schematic, carried: ReadonlySet<string>, extra: readonly Rect[] = [], index?: SpatialIndex) {
    this.index = index
    this.objects = doc.objects
    this.carried = carried
    this.extra = extra
  }

  private query(box: Rect): PlacedObject[] {
    this.index ??= new SpatialIndex(this.objects, GRID)
    return this.index.query(box).filter((o) => !this.carried.has(o.id))
  }

  private near(a: Point, b: Point): readonly PlacedObject[] {
    const x = Math.min(a.x, b.x) - 3 * GRID
    const y = Math.min(a.y, b.y) - 3 * GRID
    return this.query({ x, y, w: Math.abs(a.x - b.x) + 6 * GRID, h: Math.abs(a.y - b.y) + 6 * GRID })
  }

  avoid = (a: Point, b: Point): boolean => {
    for (const o of this.near(a, b)) if (crosses(a, b, drawnBody(o)) || designatorRects(o, GRID).some((r) => crosses(a, b, r))) return true
    return this.extra.some((r) => crosses(a, b, r))
  }

  solid = (box: DragBox): readonly DragBox[] => [...this.query(box).map(drawnBody), ...this.extra]
}

function carriedPins(doc: Schematic, objects: ReadonlySet<string>): WirePin[] {
  return pinsOf(doc.objects.filter((o) => objects.has(o.id)))
}

function unlaidOf(commit: DragCommit, pinAt: (at: Point) => string | undefined): Unlaid[] {
  return commit.unlaid.map((u) => {
    const pin = pinAt(u.at)
    return { at: u.at, net: u.net, kept: u.kept, ...(pin && { pin }) }
  })
}

function committed(doc: Schematic, objects: PlacedObject[], commit: DragCommit, newId: NewId): Schematic {
  const { add = [], remove = [], points = [] } = commit.edit
  return withSegments({ ...doc, objects: editedObjects(doc.objects, objects, objects.flatMap((o, i) => o === doc.objects[i] ? [] : [o.id])) }, add, remove, points, newId)
}

const DROP_REACH_CELLS = 4

function nearestWhere(offset: Point, clean: (at: Point) => boolean, reach = DROP_REACH_CELLS, axis?: "x" | "y"): Point | null {
  const candidates: { at: Point; rank: number }[] = []
  for (let dx = -reach; dx <= reach; dx++)
    for (let dy = -reach; dy <= reach; dy++) {
      if ((axis === "x" && dy) || (axis === "y" && dx)) continue
      const at = { x: offset.x + dx * GRID, y: offset.y + dy * GRID }
      candidates.push({ at, rank: (dx * dx + dy * dy) * 1e9 + Math.hypot(at.x, at.y) })
    }
  candidates.sort((p, q) => p.rank - q.rank)
  return candidates.find(({ at }) => clean(at))?.at ?? null
}

export class PartDrag {
  private readonly doc: Schematic
  private readonly wiring: Wiring
  private readonly from: ReadonlyMap<string, Point>
  private readonly plan: DragPlan | null
  private readonly relaying: () => DragPlan
  private readonly detach: boolean
  private readonly whole: boolean
  private readonly mayRelay: boolean = false
  private readonly guard: BodyGuard
  private last: { key: string; frame: DragFrame } | null = null

  constructor(doc: Schematic, wiring: Wiring | undefined, carried: Carried, options: DragOptions = {}) {
    this.doc = doc
    this.guard = new BodyGuard(doc, carried.objects, options.index)
    this.wiring = currentWiring(doc, wiring)
    this.from = new Map(doc.objects.filter((o) => carried.objects.has(o.id)).map((o) => [o.id, { x: o.x, y: o.y }] as const))
    this.detach = !!options.detach
    this.whole = this.from.size === doc.objects.length && !carried.wires?.size
    if (this.detach || this.whole || !this.from.size) {
      this.plan = null
      this.relaying = () => {
        throw new Error("this drag lays no wires")
      }
      return
    }
    const sheet = this.wiring.sheet
    const pins = carriedPins(doc, carried.objects)
    this.mayRelay = !carried.wires?.size && !joinsNoOtherPin(sheet, pins)
    const wires = new Set([...travellingWires(doc, carried.objects, this.wiring), ...(carried.wires ?? []), ...hangingRuns(sheet, pins)])
    const rects = new Map(doc.objects.filter((o) => carried.objects.has(o.id)).map((o) => [o.id, objectRect(o, GRID)] as const))
    const around = new Surroundings(doc, carried.objects, [], options.index)
    const request = {
      pins: pins.map((p) => p.key),
      wires,
      heading: (key: string) => axisAligned(sheet.pin(key)?.out),
      body: (key: string) => rects.get(objectOf(key)),
      avoid: around.avoid,
      solid: around.solid,
    }
    this.plan = planDrag(sheet, this.wiring.view, request)
    let relaying: DragPlan | null = null
    this.relaying = () => (relaying ??= planDrag(sheet, this.wiring.view, { ...request, rerouteConflicts: true }))
  }

  get stale(): boolean {
    return !!this.plan && !isCurrent(this.doc, this.wiring)
  }

  get touched(): ReadonlySet<string> {
    return this.plan?.reach ?? new Set()
  }

  frame(dx: number, dy: number): DragFrame {
    if (!this.plan || this.stale) return EMPTY_FRAME
    const key = `${dx},${dy}`
    if (this.last?.key !== key) this.last = { key, frame: this.guard.judged(this.plan.frame({ x: dx, y: dy }), { x: dx, y: dy }) }
    return this.last.frame
  }

  blocked(dx: number, dy: number): boolean {
    return this.frame(dx, dy).blocked
  }

  private liesOnItsOwnWire(settled: Schematic, id: string): boolean {
    const view = viewOf(settled)
    const pins = carriedPins(this.doc, new Set([id])).map((p) => p.key)
    const [first, second] = pins
    if (pins.length !== 2 || view.netOfPin(first) === undefined || view.netOfPin(first) !== view.netOfPin(second)) return false
    return pins.some((pin) => this.wiring.sheet.endsAt(this.wiring.sheet.pin(pin)!.at).length > 0)
  }

  landed(dx: number, dy: number, newId: NewId = randomId): Landed {
    const plan = this.plan
    if (this.detach) return auditedLanding(this.doc, { doc: splicedAt(detachedMove(this.doc, this.from, dx, dy, newId), this.from.keys(), newId), unlaid: [], at: { x: dx, y: dy } })
    if (!plan) return auditedLanding(this.doc, { doc: moved(this.doc, this.from, dx, dy, newId, this.wiring), unlaid: [], at: { x: dx, y: dy } })
    if (this.stale) return { doc: this.doc, unlaid: [], at: ZERO, refused: [] }
    const asked = { x: dx, y: dy }
    const clean = this.blocked(dx, dy) ? nearestWhere(asked, (p) => !this.blocked(p.x, p.y) && !this.frame(p.x, p.y).joins.length) : asked
    const at = clean ?? asked
    if (!at.x && !at.y) return { doc: this.doc, unlaid: [], at }
    const commit = clean ? plan.commit(translate(at), newId, { keepUnlaid: true }) : this.relaying().commit(translate(at), newId, { keepUnlaid: true })
    const ids = new Set(this.from.keys())
    const objects = this.doc.objects.map((o) => {
      const p = this.from.get(o.id)
      return p ? { ...o, x: p.x + at.x, y: p.y + at.y } : o
    })
    const relay = () => (this.mayRelay ? relaidLanding(this.doc, this.wiring, ids, { ...this.doc, objects }, at, newId) : null)
    if (!commit) return relay() ?? { doc: this.doc, unlaid: [], at: ZERO, refused: this.frame(dx, dy).conflicts }
    const targets = new Map(commit.pins.map((p) => [`${p.at.x},${p.at.y}`, p.key] as const))
    const settled = committed(this.doc, objects, commit, newId)
    const land = (doc: Schematic, onItsOwnWire = false) => settledLanding({ before: this.doc, wiring: () => this.wiring, ids, commit, mayJoin: true, onItsOwnWire, relay }, { doc, unlaid: unlaidOf(commit, (p) => targets.get(`${p.x},${p.y}`)), at }, touchedBy(commit.edit, ids, !!clean), newId)
    const onItsOwnWire = [...ids].filter((id) => this.liesOnItsOwnWire(settled, id))
    if (onItsOwnWire.length) {
      const beside = land(splicedAt(settled, [...ids].filter((id) => !onItsOwnWire.includes(id)), newId), true)
      if (!beside.refused && !onItsOwnWire.some((id) => this.liesOnItsOwnWire(beside.doc, id))) return beside
    }
    return land(splicedAt(settled, ids, newId))
  }
}

type LaidAround = PastSockets & { readonly at: Point }

const joinsNothing = (frame: DragFrame) => !frame.blocked && !frame.joins.length

export class SegmentDrag {
  private readonly doc: Schematic
  private readonly segment: WireSegment | undefined
  private readonly plan: DragPlan | null
  private readonly free: boolean
  private readonly guard: BodyGuard
  private last: { key: string; frame: DragFrame } | null = null

  private readonly detach: boolean
  private lastAround: { frame: DragFrame; found: LaidAround | null } | null = null

  private readonly wiring: Wiring

  get stale(): boolean {
    return !isCurrent(this.doc, this.wiring)
  }

  get touched(): ReadonlySet<string> {
    return this.plan?.reach ?? new Set()
  }

  constructor(doc: Schematic, wiring: Wiring | undefined, segment: string, index?: SpatialIndex, options: SegmentDragOptions = {}) {
    this.doc = doc
    this.guard = new BodyGuard(doc, new Set(), index)
    const current = currentWiring(doc, wiring)
    this.wiring = current
    const sheet = current.sheet
    this.segment = sheet.segment(segment)
    const detach = !!options.detach
    this.detach = detach
    const group = this.segment && options.selection?.has(segment) ? selectedSegments(sheet, options.selection) : null
    const chain = !this.segment ? null : group ?? (detach ? [this.segment] : freeChain(sheet, this.segment))
    this.free = chain !== null
    const around = new Surroundings(doc, new Set(), [], index)
    const wires = chain ? chain.map((s) => s.id) : [segment]
    this.plan = this.segment ? planDrag(sheet, current.view, { pins: [], wires, detach, heading: (key) => axisAligned(sheet.pin(key)?.out), avoid: around.avoid, solid: around.solid }) : null
  }

  offsetOf(dx: number, dy: number): Point {
    if (!this.segment) return ZERO
    return this.free ? { x: snap(dx, GRID), y: snap(dy, GRID) } : normalOffset(this.segment, { x: dx, y: dy })
  }

  frame(dx: number, dy: number): DragFrame {
    if (!this.plan || this.stale) return EMPTY_FRAME
    const offset = this.offsetOf(dx, dy)
    const key = `${offset.x},${offset.y}`
    if (this.last?.key !== key) this.last = { key, frame: this.guard.judged(this.plan.frame(offset), offset) }
    return this.last.frame
  }

  shown(dx: number, dy: number): DragFrame {
    return this.laidAround(dx, dy)?.frame ?? this.frame(dx, dy)
  }

  private laidAround(dx: number, dy: number): LaidAround | null {
    const raw = this.frame(dx, dy)
    if (!raw.blocked || !this.plan || !this.segment || this.free || this.detach || isDiagonal(this.segment)) return null
    if (this.lastAround?.frame !== raw) this.lastAround = { frame: raw, found: this.wayAround(this.plan, this.segment, this.offsetOf(dx, dy), raw) }
    return this.lastAround.found
  }

  private wayAround(plan: DragPlan, segment: WireSegment, asked: Point, raw: DragFrame): LaidAround | null {
    const clean = (past: PastSockets | null, at: Point) => (past && !bodyRefusal(this.doc, past.doc) ? { ...past, at } : null)
    const past = clean(laidPastSockets(this.doc, this.wiring, segment, asked, raw, randomId), asked)
    if (past || this.nearestClean(plan, segment, asked)) return past
    let found: LaidAround | null = null
    nearestWhere(asked, (at) => this.goesTheWayAsked(asked, at) && !!(found = clean(laidRoundWhatIsThere(this.doc, this.wiring, segment, at, raw, randomId), at)), DROP_REACH_CELLS, asked.x ? "x" : "y")
    return found
  }

  private goesTheWayAsked(asked: Point, p: Point): boolean {
    return p.x * asked.x + p.y * asked.y > 0
  }

  private nearestClean(plan: DragPlan, segment: WireSegment, asked: Point): Point | null {
    const axis = this.free || isDiagonal(segment) ? undefined : asked.x ? "x" : "y"
    return nearestWhere(asked, (p) => this.goesTheWayAsked(asked, p) && joinsNothing(this.frameAt(plan, p)), DROP_REACH_CELLS, axis)
  }

  private frameAt(plan: DragPlan, at: Point): DragFrame {
    return this.guard.judged(plan.frame(at), at)
  }

  landed(dx: number, dy: number, newId: NewId = randomId): Landed {
    const plan = this.plan
    const asked = this.offsetOf(dx, dy)
    if (!plan || !this.segment || (!asked.x && !asked.y)) return { doc: this.doc, unlaid: [], at: ZERO }
    if (this.stale) return { doc: this.doc, unlaid: [], at: ZERO, refused: [] }
    const around = this.laidAround(dx, dy)
    if (around) return { doc: around.doc, unlaid: [], at: around.at }
    const at = this.frame(dx, dy).blocked ? this.nearestClean(plan, this.segment, asked) : asked
    if (!at) return { doc: this.doc, unlaid: [], at: ZERO, refused: this.frame(dx, dy).conflicts }
    const commit = plan.commit(at, newId, { keepUnlaid: true })
    if (!commit) return { doc: this.doc, unlaid: [], at: ZERO, refused: plan.frame(at).conflicts }
    const doc = committed(this.doc, this.doc.objects, commit, newId)
    return auditedLanding(this.doc, { doc, unlaid: unlaidOf(commit, () => undefined), at }, touchedBy(commit.edit, new Set(), true))
  }
}

const onHalfCell = (p: Point): Point => ({ x: snap(p.x, HALF_CELL), y: snap(p.y, HALF_CELL) })

const wholeWirings = new WeakMap<Schematic, Wiring>()

function wholeWiring(doc: Schematic): Wiring {
  const known = wholeWirings.get(doc)
  if (known) return known
  const wiring = wiringOf(new WireGraph(), doc)
  wholeWirings.set(doc, wiring)
  return wiring
}

type Base = { readonly view: WireNets; readonly sheet: WireSheet }

type Shape = { readonly degrees?: number; readonly wires?: ReadonlySet<string>; readonly relays?: boolean }

function reshaped(base: Schematic, wiring: Base, ids: ReadonlySet<string>, target: Schematic, point: (at: Point) => Point, newId: NewId, index?: SpatialIndex, shape: Shape = {}): Landed {
  const sheet = wiring.sheet
  const after = new Map(pinsOf(target.objects.filter((o) => ids.has(o.id))).map((p) => [p.key, p] as const))
  const carried = carriedPins(base, ids)
  const pins = shape.degrees === undefined ? carried : pinsThatMove(base, carried, after)
  const square = shape.degrees === undefined || shape.degrees % 90 === 0
  const hanging = hangingChains(sheet, pins)
  const tail = new Map<string, Point>()
  for (const { pin, segments } of hanging) {
    const to = after.get(pin.key)?.at ?? pin.at
    const d = { x: to.x - pin.at.x, y: to.y - pin.at.y }
    for (const s of segments) for (const p of [s.a, s.b]) tail.set(`${p.x},${p.y}`, { x: p.x + d.x, y: p.y + d.y })
  }
  const wires = new Set([...(square ? travellingIn(base, ids, wiring.view) : []), ...hanging.flatMap((h) => h.segments.map((s) => s.id)), ...(shape.wires ?? [])])
  const targetRects = target.objects.filter((o) => ids.has(o.id)).map(drawnBody)
  const around = new Surroundings(base, ids, targetRects, index)
  const request = {
    pins: pins.map((p) => p.key),
    wires,
    heading: (key: string) => axisAligned(sheet.pin(key)?.out),
    avoid: around.avoid,
    solid: around.solid,
    rerouteConflicts: true,
  }
  const move: DragMove = {
    pin: (key, at) => after.get(key)?.at ?? at,
    point: (at) => tail.get(`${at.x},${at.y}`) ?? onHalfCell(point(at)),
    heading: (key, heading) => axisAligned(after.get(key)?.out) ?? heading,
  }
  const plan = planDrag(sheet, wiring.view, request)
  const commit = plan.commit(move, newId, { keepUnlaid: true }) ?? planDrag(sheet, wiring.view, { ...request, keepFarEnds: true }).commit(move, newId, { keepUnlaid: true })
  const known = () => wholeWiring(base)
  const relay = () => (shape.relays ? relaidLanding(base, known(), ids, target, ZERO, newId) : null)
  if (!commit) return relay() ?? { doc: base, unlaid: [], at: ZERO, refused: plan.frame(move).conflicts }
  const targets = new Map(commit.pins.map((p) => [`${p.at.x},${p.at.y}`, p.key] as const))
  const doc = committed(base, target.objects, commit, newId)
  return settledLanding({ before: base, wiring: known, ids, commit, mayJoin: false, relay }, { doc, unlaid: unlaidOf(commit, (p) => targets.get(`${p.x},${p.y}`)), at: ZERO }, touchedBy(commit.edit, ids, false), newId)
}

const keepsEveryWire = (landed: Landed) => !landed.refused && !landed.unlaid.length

type Turning = {
  readonly placed: (unclean?: (shifted: InPlace) => boolean) => InPlace | null
  readonly landedAt: (target: InPlace, newId: NewId, relays: boolean) => Landed
  readonly mayRelay: boolean
  readonly carriesItsOwnWires: boolean
}

const RELAYS_IN_A_SEARCH = 4

function settledTurn({ placed, landedAt, mayRelay, carriesItsOwnWires }: Turning, newId: NewId): Landed | null {
  const nearest = placed()
  if (!nearest) return null
  const relaysAtOnce = mayRelay && !carriesItsOwnWires
  const first = landedAt(nearest, newId, relaysAtOnce)
  if (keepsEveryWire(first)) return first
  let opensAContact: InPlace | null = null
  let relays = relaysAtOnce ? RELAYS_IN_A_SEARCH : 0
  const target = placed(withinTime((shifted) => {
    const landed = landedAt(shifted, probeIds(), relays-- > 0)
    if (!landed.refused) opensAContact ??= shifted
    return !keepsEveryWire(landed)
  }))
  if (target) return landedAt(target, newId, relaysAtOnce)
  if (mayRelay && !relaysAtOnce) {
    const relaid = landedAt(nearest, newId, true)
    if (keepsEveryWire(relaid)) return relaid
  }
  if (!first.refused) return first
  if (opensAContact) return landedAt(opensAContact, newId, relaysAtOnce)
  return first.refused.some((c) => c.reason === "body") ? null : first
}

function wiresOfTurn(doc: Schematic, base: Base, ids: ReadonlySet<string>, wires: ReadonlySet<string>): Pick<Turning, "mayRelay" | "carriesItsOwnWires"> {
  return { mayRelay: !wires.size && !joinsNoOtherPin(base.sheet, carriedPins(doc, ids)), carriesItsOwnWires: travellingIn(doc, ids, base.view).size > 0 }
}

export class TurnRun {
  private readonly start: Schematic
  private readonly live: Wiring | undefined
  private own: Base | null = null
  private readonly ids: ReadonlySet<string>
  private steps = 0
  private last: Landed

  private readonly index: SpatialIndex | undefined
  private readonly wires: ReadonlySet<string>

  constructor(doc: Schematic, wiring: Wiring | undefined, ids: ReadonlySet<string>, index?: SpatialIndex, wires: ReadonlySet<string> = new Set()) {
    this.start = doc
    this.live = wiring
    this.ids = ids
    this.index = index
    this.wires = withWholeFreeChains(this.wiring().sheet, wires)
    this.last = { doc, unlaid: [], at: ZERO }
  }

  private wiring(): Base {
    if (this.own) return this.own
    if (isCurrent(this.start, this.live)) return this.live
    const pins = pinsOf(this.start.objects)
    return (this.own = { view: new WireGraph().of(this.start.wires, pins), sheet: WireSheet.of(this.start.wires, pins) })
  }

  get base(): Schematic {
    return this.start
  }

  get doc(): Schematic {
    return this.last.doc
  }

  turned(turn: Turn, newId: NewId = randomId): Landed {
    const steps = this.steps + turn
    if (steps === 0) {
      this.steps = 0
      this.last = { doc: this.start, unlaid: [], at: ZERO }
      return this.last
    }
    const boxes = wireBoxes(this.start, this.wires)
    const pivot = turnPivot(this.start, this.ids, GRID, boxes)
    if (!pivot) return this.last
    const step = selectionStep(this.start, this.ids, this.wires.size > 0)
    const degrees = steps * step
    const landedAt = (target: InPlace, fresh: NewId, relays: boolean) => reshaped(this.start, this.wiring(), this.ids, target.doc, (at) => shiftedBy(turnedAbout(at, pivot, degrees), target.shift), fresh, this.index, { degrees, wires: this.wires, relays })
    const turned = turnedSelection(this.start, this.ids, steps, GRID, { pivot, step })
    const staying = stayingRoutes(this.start, this.wiring().sheet, this.ids, this.wires)
    const placed = (unclean?: (shifted: InPlace) => boolean) => landedInPlace(this.start, turned, this.ids, GRID, staying, unclean)
    const landed = settledTurn({ placed, landedAt, ...wiresOfTurn(this.start, this.wiring(), this.ids, this.wires) }, newId)
    if (!landed) {
      this.steps = steps
      return { ...this.last, refused: [], crowded: true }
    }
    if (landed.refused) {
      this.steps = steps
      return { ...this.last, refused: landed.refused }
    }
    if (!this.own && this.live && isCurrent(this.start, this.live)) {
      this.own = { view: this.live.graph.snapshot(), sheet: this.live.sheet.snapshot() }
      keepSheet(this.start.wires, this.own.sheet)
    }
    this.steps = steps
    this.last = landed
    return landed
  }
}

export function flippedWithWires(doc: Schematic, wiring: Wiring | undefined, ids: ReadonlySet<string>, axis: FlipAxis, newId: NewId = randomId, index?: SpatialIndex, wires: ReadonlySet<string> = new Set()): Landed {
  const base = currentWiring(doc, wiring)
  const whole = withWholeFreeChains(base.sheet, wires)
  const boxes = wireBoxes(doc, whole)
  const line = flipLine(doc, ids, axis, GRID, boxes)
  if (line === null) return { doc, unlaid: [], at: ZERO }
  const flipped = flipSelection(doc, ids, axis, GRID, boxes.length ? line : undefined)
  const staying = stayingRoutes(doc, base.sheet, ids, whole)
  const placed = (unclean?: (shifted: InPlace) => boolean) => landedInPlace(doc, flipped, ids, GRID, staying, unclean)
  const mirrored = (at: Point): Point => (axis === "horizontal" ? { x: line - at.x, y: at.y } : { x: at.x, y: line - at.y })
  const landedAt = (target: InPlace, fresh: NewId, relays: boolean) => reshaped(doc, base, ids, target.doc, (at) => shiftedBy(mirrored(at), target.shift), fresh, index, { wires: whole, relays })
  const turning = wiresOfTurn(doc, base, ids, whole)
  if (!turning.mayRelay) {
    const target = placed()
    if (target) return landedAt(target, newId, false)
  }
  return settledTurn({ placed, landedAt, ...turning }, newId) ?? { doc, unlaid: [], at: ZERO, refused: [], crowded: true }
}

const shiftedBy = (p: Point, d: Point): Point => ({ x: p.x + d.x, y: p.y + d.y })

const TRIES_BEFORE_CLOCK = 48
const SEARCH_MS = 1000

export function withinTime(rejects: (shifted: InPlace) => boolean, now: () => number = () => performance.now()): (shifted: InPlace) => boolean {
  const started = now()
  let tries = 0
  return (shifted) => (++tries > TRIES_BEFORE_CLOCK && now() - started > SEARCH_MS) || rejects(shifted)
}

function probeIds(): NewId {
  let n = 0
  return () => `\0probe:${n++}`
}

function aloneInPlace(doc: Schematic, after: Schematic, ids: ReadonlySet<string>, newId: NewId): Landed {
  const landedAt = (target: InPlace, fresh: NewId) => auditedLanding(doc, { doc: reoriented(doc, target.doc, ids, fresh), unlaid: [], at: target.shift })
  const staying = stayingRoutes(doc, WireSheet.of(doc.wires, pinsOf(doc.objects)), ids, new Set())
  const nearest = landedInPlace(doc, after, ids, GRID, staying)
  const first = nearest && landedAt(nearest, newId)
  if (first && !first.refused?.length) return first
  const target = landedInPlace(doc, after, ids, GRID, staying, withinTime((shifted) => !!landedAt(shifted, probeIds()).refused?.length))
  if (!target) return { doc, unlaid: [], at: ZERO, refused: [], crowded: true }
  return landedAt(target, newId)
}

export const turnedAlone = (doc: Schematic, ids: ReadonlySet<string>, turn: Turn, newId: NewId = randomId): Landed => aloneInPlace(doc, turnedSelection(doc, ids, turn, GRID), ids, newId)

export const flippedAlone = (doc: Schematic, ids: ReadonlySet<string>, axis: FlipAxis, newId: NewId = randomId): Landed => aloneInPlace(doc, flipSelection(doc, ids, axis, GRID), ids, newId)

function wireBoxes(doc: Schematic, wires: ReadonlySet<string>): Rect[] {
  if (!wires.size) return []
  return doc.wires.filter((s) => wires.has(s.id)).map((s) => ({ x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y), w: Math.abs(s.a.x - s.b.x), h: Math.abs(s.a.y - s.b.y) }))
}

export function wiresOn(doc: Schematic, wiring: Wiring | undefined, id: string): ReadonlySet<string> {
  return attachedRuns(currentWiring(doc, wiring).sheet, carriedPins(doc, new Set([id])))
}

export function wiredPins(doc: Schematic, wiring: Wiring | undefined, id: string): string[] {
  const sheet = currentWiring(doc, wiring).sheet
  const object = doc.objects.find((o) => o.id === id)
  const def = object && getDef(object.def)
  if (!def) return []
  const wired = new Set(carriedPins(doc, new Set([id])).filter((p) => sheet.endsAt(p.at).length).map((p) => p.key.slice(id.length + 1)))
  return def.pins.filter((p) => wired.has(p.id)).map((p) => p.label || p.id)
}

export function variantSwapped(doc: Schematic, wiring: Wiring | undefined, id: string, defId: string, props: Record<string, string> | undefined, rewires: boolean, newId: NewId = randomId): Schematic {
  const object = doc.objects.find((o) => o.id === id)
  if (!object || object.def === defId) return doc
  const objects = doc.objects.map((o) => (o.id === id ? { ...o, def: defId, props } : o))
  if (!rewires) return { ...doc, objects }
  const cut = wiresOn(doc, wiring, id)
  const points = pinsOf(doc.objects.filter((o) => o.id === id)).map((p) => p.at)
  return withSegments({ ...doc, objects }, [], doc.wires.filter((s) => cut.has(s.id)), points, newId)
}
