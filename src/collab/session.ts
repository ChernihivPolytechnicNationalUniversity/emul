import type * as Y from "yjs"
import { defIds } from "@/schematic/registry"
import type { Schematic } from "@/schematic/types"
import type { FollowedDoc, SinceThen } from "@/schematic/use-schematic"
import { join, read, split } from "./cells"
import { partsWiredByNobody } from "./crossed"
import { changesBetween, sameEntries, withChanges, type Changes, type Entries } from "./entries"
import { allOlderShelves, asDrawn, cellsIn, cellsOn, changedIn, drawn, dropOrphans, editedApart, editedByOlder, headOf, publish, stillAs, write, type Head, type LoadDefs, type Room, type Seen } from "./room"

export type Follow = (now: FollowedDoc) => FollowedDoc

export type Bench = {
  follow: (take: Follow) => void
  load: LoadDefs
  later: (run: () => void) => void
  leftBehind: (mine: Schematic) => void
  gaveWay: (project: Schematic) => void
  editedApart: (holds: string, copy: () => Promise<Schematic>) => void
  olderEdits: (missing: boolean) => void
  unreadable: (count: number) => void
  unsent: () => boolean
  crossed: (parts: string[]) => void
  detached: () => void
  failed: (e: unknown) => void
}

export type Arrival = { shows: Entries | null; brings?: Schematic; named?: Record<string, string> }

class TheirChanges implements SinceThen {
  private readonly changes: Changes
  private readonly places: Entries

  constructor(changes: Changes, places: Entries) {
    this.changes = changes
    this.places = places
  }

  and(later: SinceThen): SinceThen {
    const { changes, places } = later as TheirChanges
    return new TheirChanges(new Map([...this.changes, ...changes]), places)
  }

  in(doc: Schematic): Schematic {
    return asDrawn(join(withChanges(split(doc, this.places), this.changes)))
  }
}

type Shown = { holds: string; agreed: Entries; untouched: Entries | null; room: Entries }

const makesRoomForABus = (changes: Changes) => [...changes].some(([cell, raw]) => cell.startsWith("b:") && raw === null)

class Origin {
  readonly session: RoomSession
  readonly holds: string
  private agreed: Entries
  private untouched: Entries | null
  room: Entries
  sayWhatWent: (() => void) | undefined

  constructor(session: RoomSession, { holds, agreed, untouched, room }: Shown) {
    this.session = session
    this.holds = holds
    this.agreed = agreed
    this.untouched = untouched
    this.room = room
  }

  changesIn(doc: Schematic): Changes {
    const cells = split(doc, this.agreed)
    return this.untouched && sameEntries(this.untouched, cells) ? new Map() : changesBetween(this.agreed, cells)
  }

  agreeOn(changes: Changes) {
    this.agreed = withChanges(this.agreed, changes)
    this.untouched = this.agreed
    const back = new Set([...changes].filter(([cell, raw]) => cell.startsWith("o:") && raw !== null).map(([cell]) => cell.slice(2)))
    const makesRoom = makesRoomForABus(changes)
    const comesIntoView = (cell: string) => back.has(cell.slice(cell.indexOf(":") + 1)) || (makesRoom && cell.startsWith("b"))
    const room = withChanges(this.room, changes)
    if (back.size || makesRoom) for (const cell of [...room.keys()]) if (!this.agreed.has(cell) && comesIntoView(cell)) room.delete(cell)
    this.room = room
  }
}

const DRAWS_THE_CIRCUIT = /^(w|o(\.(at|def|rotation|mirror))?|w\.[ab]):/

const drawsTheCircuit = (cells: Iterable<string | null>) => [...cells].some((cell) => cell !== null && DRAWS_THE_CIRCUIT.test(cell))

export class RoomSession {
  private readonly room: Room
  private readonly bench: Bench
  private head: Head | null = null
  private hosted: string | null = null
  private readonly givenBack = new Set<string>()
  private readonly beforeMine = new Map<string, string | null>()
  private crossedWith: Set<string> | null = null
  private landed = false
  private closed = false
  private due = false
  private toldOfOlder = false
  private unwatch = () => {}

  constructor(room: Room, bench: Bench) {
    this.room = room
    this.bench = bench
  }

  get live() {
    return this.head !== null && !this.closed
  }

  drawing(): Schematic {
    return drawn(cellsIn(this.room))
  }

  enter(seen: Seen, { shows, brings, named }: Arrival): boolean {
    if (this.closed || !stillAs(this.room, seen)) return false
    if (seen.is === "new" && !brings) return false
    if (seen.is !== "current") publish(this.room, brings ?? (seen as { doc: Schematic }).doc, named)
    this.head = headOf(this.room)!
    if (seen.is === "new") this.hosted = this.head.holds
    this.watch()
    const unreadable = read(cellsIn(this.room)).unreadable.length
    if (unreadable) this.bench.unreadable(unreadable)
    this.checkOlder()
    this.checkApart()
    if (shows) this.goOnFrom({ holds: this.head.holds, agreed: shows, untouched: shows, room: shows })
    this.merge()
    return true
  }

  sent(doc: Schematic, origin: object | null) {
    if (!this.live) return
    if (!this.owns(origin)) {
      if (this.landed) this.bench.detached()
      return
    }
    this.landed = true
    origin.sayWhatWent?.()
    origin.sayWhatWent = undefined
    const changes = origin.changesIn(doc)
    if (!changes.size) return
    if (origin.holds !== this.head!.holds) {
      origin.agreeOn(changes)
      return this.bench.leftBehind(doc)
    }
    this.rememberWhatWasThere(changes, origin.room)
    origin.agreeOn(changes)
    write(this.room, origin.holds, changes)
    if (makesRoomForABus(changes) || [...changes].some(([cell, raw]) => cell.startsWith("o:") && raw !== null)) this.mergeSoon()
  }

  tidy() {
    if (this.live) dropOrphans(this.room)
  }

  leave() {
    this.closed = true
    this.unwatch()
  }

  private owns(origin: object | null): origin is Origin {
    return origin instanceof Origin && origin.session === this
  }

  private goOnFrom(shown: Shown) {
    this.bench.follow((now) => (this.live && !this.landed && !this.owns(now.origin) ? { doc: now.doc, origin: new Origin(this, shown) } : now))
  }

  private readonly take: Follow = (now) => {
    const from = this.owns(now.origin) ? now.origin : null
    if (!this.live || (!from && this.landed)) return now
    try {
      const { holds } = this.head!
      const room = cellsIn(this.room)
      const apart = from !== null && from.holds !== holds
      const own = from?.changesIn(now.doc) ?? new Map()
      if (from && !apart && sameEntries(from.room, room)) return now
      const { doc: joined, shown } = read(room)
      const next = own.size && !apart ? withChanges(shown, own) : shown
      const wanted = next === shown ? joined : join(next)
      const pending = this.bench.load(defIds(wanted))
      if (pending) {
        pending.then(() => this.merge(), (e: unknown) => this.bench.failed(e))
        return now
      }
      const drawing = asDrawn(wanted)
      const cells = split(drawing, next)
      const isShown = sameEntries(cells, split(now.doc, next))
      const doc = isShown ? now.doc : drawing
      const origin = new Origin(this, { holds, agreed: shown, untouched: next === shown ? cells : null, room })
      if (own.size && apart) origin.sayWhatWent = () => this.bench.leftBehind(now.doc)
      if (!from && !isShown) origin.sayWhatWent = () => this.bench.gaveWay(now.doc)
      if (!from || apart) return { doc, origin, startsOver: !isShown }
      const theirs = changesBetween(from.room, room)
      const { crossedWith } = this
      if (crossedWith) {
        const wiredByNobody = this.checkCrossing(crossedWith, from.room, theirs, now.doc, drawing, room)
        origin.sayWhatWent = () => {
          this.crossedWith = null
          if (wiredByNobody.length) this.bench.crossed(wiredByNobody)
        }
      }
      return { doc, origin, since: new TheirChanges(theirs, shown) }
    } catch (e) {
      queueMicrotask(() => this.bench.failed(e))
      return now
    }
  }

  private checkCrossing(lost: ReadonlySet<string>, before: Entries, theirs: Changes, mine: Schematic, both: Schematic, room: Entries): string[] {
    if (!drawsTheCircuit(this.beforeMine.keys()) || !drawsTheCircuit([...theirs.keys(), ...lost])) return []
    const withoutMine = new Map([...this.beforeMine].filter(([cell]) => !theirs.has(cell)))
    return partsWiredByNobody({
      base: drawn(withChanges(before, this.beforeMine)),
      mine,
      theirs: drawn(withChanges(room, withoutMine)),
      both,
      theirsIsWhole: !drawsTheCircuit(lost),
    })
  }

  private rememberWhatWasThere(changes: Changes, room: Entries) {
    if (!this.bench.unsent() && !this.crossedWith) this.beforeMine.clear()
    for (const cell of changes.keys()) if (!this.beforeMine.has(cell)) this.beforeMine.set(cell, room.get(cell) ?? null)
  }

  private merge() {
    if (this.live) this.bench.follow(this.take)
  }

  private mergeSoon() {
    if (this.due) return
    this.due = true
    this.bench.later(() => {
      this.due = false
      this.merge()
    })
  }

  private watch() {
    const older = allOlderShelves(this.room)
    const seen = (tx: Y.Transaction) => {
      if (tx.local || !tx.changed.size) return
      this.followHead()
      this.checkApart()
      if (this.beforeMine.size && this.bench.unsent()) this.noteCrossing(tx)
      if (older.some((shelf) => tx.changed.has(shelf as never))) this.bench.later(() => this.checkOlder())
      this.mergeSoon()
    }
    this.room.ydoc.on("afterTransaction", seen)
    this.unwatch = () => this.room.ydoc.off("afterTransaction", seen)
  }

  private noteCrossing(tx: Y.Transaction) {
    this.crossedWith ??= new Set()
    for (const cell of changedIn(tx, this.room, this.head!.holds)) if (cell !== null && this.beforeMine.has(cell)) this.crossedWith.add(cell)
  }

  private followHead() {
    const head = headOf(this.room)
    const before = this.head
    if (!head || !before || head.holds === before.holds) return
    this.head = head
    if (this.hosted === before.holds) this.giveBack(before.holds)
    this.bench.later(() => this.checkOlder())
  }

  private checkApart() {
    for (const holds of editedApart(this.room)) this.giveBack(holds)
  }

  private giveBack(holds: string) {
    if (this.givenBack.has(holds)) return
    this.givenBack.add(holds)
    this.bench.editedApart(holds, async () => {
      const cells = cellsOn(this.room, holds)
      await this.bench.load(defIds(join(cells)))
      return drawn(cells)
    })
  }

  private checkOlder() {
    if (!this.live) return
    const missing = editedByOlder(this.room) !== null
    if (missing === this.toldOfOlder) return
    this.toldOfOlder = missing
    this.bench.olderEdits(missing)
  }
}
