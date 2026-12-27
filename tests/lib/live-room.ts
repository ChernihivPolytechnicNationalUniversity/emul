import * as Y from "yjs"
import { ROOM_FORMAT, shelfName, split, type Entries } from "@/collab/elements"
import { cellsIn, headOf, look, roomOf, write, type Room, type Seen } from "@/collab/room"
import { RoomSession, type Bench } from "@/collab/session"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { edited, followed, redone, startingWith, undone, type Edit, type FollowedDoc, type History } from "@/schematic/history"
import type { SchematicCode } from "./released/code"
import type { Random } from "./released/random"

export const nothing: Schematic = { objects: [], wires: [], parts: {} }

const roomIn = (ydoc: Y.Doc) => roomOf(ydoc, ydoc.getMap<string>("meta"))

type Message = Uint8Array | "received"
type Link = { from: Y.Doc; to: Y.Doc; queue: Message[] }

export class Network {
  readonly server = new Y.Doc()
  private readonly links: Link[] = []
  private readonly unanswered = new Map<Y.Doc, number>()

  connect(ydoc: Y.Doc) {
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(this.server), this)
    for (const [from, to] of [[ydoc, this.server], [this.server, ydoc]] as const) {
      const link: Link = { from, to, queue: [] }
      this.links.push(link)
      from.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin === to) return
        link.queue.push(update)
        if (from === ydoc) this.unanswered.set(ydoc, this.hasUnanswered(ydoc) + 1)
      })
    }
  }

  hasUnanswered(ydoc: Y.Doc) {
    return this.unanswered.get(ydoc) ?? 0
  }

  get waiting() {
    return this.links.filter((l) => l.queue.length)
  }

  deliver({ from, to, queue }: Link) {
    const message = queue.shift()!
    if (message === "received") return void this.unanswered.set(to, this.hasUnanswered(to) - 1)
    Y.applyUpdate(to, message, from)
    if (to === this.server) this.links.find((l) => l.from === to && l.to === from)!.queue.push("received")
  }

  settle() {
    for (let link = this.waiting[0]; link; link = this.waiting[0]) this.deliver(link)
  }
}

export class NewTab {
  readonly ydoc = new Y.Doc()
  readonly room: Room = roomIn(this.ydoc)
  readonly said: string[] = []
  readonly left: Schematic[] = []
  readonly apart = new Map<string, () => Promise<Schematic>>()
  readonly gone = new Map<string, PlacedObject>()
  private history: History
  private shows: Entries | null = null
  seen: Seen | null = null
  readonly session: RoomSession
  private timers: (() => void)[] = []
  private takes: ((now: FollowedDoc) => FollowedDoc)[] = []

  constructor(network: Network, shown: Schematic = nothing, load: Bench["load"] = () => null) {
    network.connect(this.ydoc)
    this.history = startingWith(shown)
    this.session = new RoomSession(this.room, {
      follow: (take) => void this.takes.push(take),
      load,
      later: (run) => void this.timers.push(run),
      leftBehind: (doc) => (this.left.push(doc), this.said.push("left behind")),
      gaveWay: (doc) => (this.left.push(doc), this.said.push("gave way")),
      editedApart: (holds, copy) => (this.apart.set(holds, copy), this.said.push("edited apart")),
      olderEdits: (missing) => void (missing ? this.said.push("older edits") : this.said.splice(this.said.indexOf("older edits"), 1)),
      unreadable: (n) => void this.said.push(`unreadable ${n}`),
      unsent: () => network.hasUnanswered(this.ydoc) > 0,
      crossed: (parts) => void this.said.push(`crossed ${parts.join(" ")}`),
      detached: () => void this.said.push("detached"),
      failed: (e) => void this.said.push(`failed ${(e as Error).message}`),
    })
  }

  get field(): FollowedDoc {
    return { doc: this.history.present, origin: this.history.origin }
  }

  open(doc: Schematic, origin: object | null = null) {
    this.history = { ...startingWith(doc), origin }
  }

  async look() {
    this.seen = await look(this.room, () => null)
    return this.seen
  }

  private visit(seen: Seen) {
    if (seen.is === "new") return
    const doc = seen.is === "older" ? seen.doc : this.session.drawing()
    this.open(doc)
    this.shows = split(doc, cellsIn(this.room))
  }

  enter(brought: Schematic | null = null) {
    const hosting = brought !== null && this.seen!.is === "new"
    return this.session.enter(this.seen!, hosting ? { brings: brought, shows: split(brought) } : { shows: this.shows })
  }

  async join(brought: Schematic | null = null) {
    if (brought && brought !== this.history.present) this.open(brought)
    for (let seen = await this.look(); seen.is !== "new" || brought; seen = await this.look()) {
      if (!brought) this.visit(seen)
      if (this.enter(brought)) return true
    }
    return false
  }

  plant(cell: string, raw: string) {
    write(this.room, headOf(this.room)!.holds, new Map([[cell, raw]]))
  }

  cell(cell: string) {
    return cellsIn(this.room).get(cell)
  }

  async copies(): Promise<Schematic[]> {
    return [...this.left, ...(await Promise.all([...this.apart.values()].map((copy) => copy())))]
  }

  edit(change: (doc: Schematic) => Schematic, edit?: Edit) {
    this.show(edited(this.history, change(this.history.present), edit))
  }

  undo() {
    this.show(undone(this.history))
  }

  redo() {
    this.show(redone(this.history))
  }

  get busy() {
    return this.timers.length + this.takes.length > 0
  }

  step() {
    const run = this.timers.shift()
    if (run) return run()
    const take = this.takes.shift()
    if (take) this.show(followed(this.history, take))
  }

  private show(next: History) {
    if (next === this.history) return
    this.history = next
    this.session.sent(next.present, next.origin)
  }

  get shelf(): Schematic {
    return this.session.drawing()
  }
}

export class ReleasedTab {
  readonly ydoc = new Y.Doc()
  private readonly code: SchematicCode
  private readonly room: ReturnType<SchematicCode["roomOf"]>

  constructor(network: Network, code: SchematicCode) {
    network.connect(this.ydoc)
    this.code = code
    this.room = code.roomOf(this.ydoc, this.ydoc.getMap<string>("meta"))
  }

  get doc(): Schematic {
    return this.code.join(new Map(this.ydoc.getMap<string>(shelfName(5)).entries()))
  }

  write(doc: Schematic) {
    this.code.pushTo(this.room, doc)
  }
}

export function settle(network: Network, tabs: readonly NewTab[]) {
  for (let i = 0; i < 2000; i++) {
    network.settle()
    const busy = tabs.find((t) => t.busy)
    if (!busy) return
    busy.step()
  }
  throw new Error("the room never settles")
}

export function shuffle(random: Random, network: Network, tabs: readonly NewTab[], steps: number) {
  for (let i = 0; i < steps; i++) {
    const moves = [...network.waiting.map((l) => () => network.deliver(l)), ...tabs.filter((t) => t.busy).map((t) => () => t.step())]
    if (!moves.length) return
    random.pick(moves)()
  }
}

export const formatIn = (ydoc: Y.Doc) => ydoc.getMap<string>("meta").get(ROOM_FORMAT)

const byId = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : 1))
export const contentOf = (doc: Schematic) => JSON.stringify([...split({ ...doc, objects: byId(doc.objects), wires: byId(doc.wires) })].sort())
