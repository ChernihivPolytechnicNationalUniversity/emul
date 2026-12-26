import type * as Y from "yjs"
import { NewerSchematicError, SCHEMATIC_VERSION, upgradedFrom, type SavedSchematic, type Upgrade } from "@/schematic/migrate"
import { defIds, withLibrary } from "@/schematic/registry"
import type { Schematic } from "@/schematic/types"
import { checkedDoc } from "@/schematic/use-schematic"
import { inNormalForm } from "@/schematic/wire-edits"
import { join, orphansIn, read, split } from "./cells"
import { changesBetween, digestOf, FIRST_SHELVED, ROOM_FORMAT, ROOM_VERSION, shelfName, type Changes, type Entries } from "./entries"
import { joinElements, unreadableElements } from "./older-elements"

export type Room = { ydoc: Y.Doc; meta: Y.Map<string> }

export type Head = { holds: string; from: Record<string, string> }

export class UnreadableRoomError extends Error {
  readonly name = "UnreadableRoomError"
  readonly keys: readonly string[]

  constructor(keys: readonly string[]) {
    super(`${keys.length === 1 ? "one element" : `${keys.length} elements`} of the drawing cannot be read`)
    this.keys = keys
  }
}

const FIRST_IN_CELLS = 6
const GONE = "null"

export const roomOf = (ydoc: Y.Doc, meta: Y.Map<string>): Room => ({ ydoc, meta })

export const formatOf = (room: Room) => Number(room.meta.get(ROOM_FORMAT)) || 0

export const newerThanThis = (room: Room) => formatOf(room) > SCHEMATIC_VERSION

const headKey = (format: number) => `shelf@${format}`

export function headOf(room: Room, format = SCHEMATIC_VERSION): Head | null {
  const raw = room.meta.get(headKey(format))
  return raw === undefined ? null : (JSON.parse(raw) as Head)
}

const editsOf = (format: number) => `edits@${format}/`

const publishedOn = (room: Room, holds: string, format = SCHEMATIC_VERSION) => room.ydoc.getMap<string>(`${shelfName(format)}/${holds}`)

const editsOn = (room: Room, holds: string, format = SCHEMATIC_VERSION) => room.ydoc.getMap<string>(`${editsOf(format)}${holds}`)

export function cellsOn(room: Room, holds: string, format = SCHEMATIC_VERSION): Entries {
  const cells = new Map(publishedOn(room, holds, format).entries())
  for (const [key, raw] of editsOn(room, holds, format).entries()) {
    if (raw === GONE) cells.delete(key)
    else cells.set(key, raw)
  }
  return cells
}

export function cellsIn(room: Room, format = SCHEMATIC_VERSION): Entries {
  const head = headOf(room, format)
  return head ? cellsOn(room, head.holds, format) : new Map()
}

const olderFormats = Array.from({ length: SCHEMATIC_VERSION - FIRST_SHELVED + 1 }, (_, i) => SCHEMATIC_VERSION - 1 - i)

function olderShelves(room: Room, format: number): Y.Map<string>[] {
  if (format < FIRST_IN_CELLS) return [room.ydoc.getMap<string>(shelfName(format))]
  const head = headOf(room, format)
  return head ? [publishedOn(room, head.holds, format), editsOn(room, head.holds, format)] : []
}

export const allOlderShelves = (room: Room) => olderFormats.flatMap((format) => olderShelves(room, format))

const entriesOf = (room: Room, format: number): Entries => (format < FIRST_IN_CELLS ? new Map(room.ydoc.getMap<string>(shelfName(format)).entries()) : cellsIn(room, format))

type Stored = { format: number; stamp: string | undefined; entries: Entries }

const savedIn = ({ format, entries }: Stored) => (format < FIRST_IN_CELLS ? joinElements(entries) : (join(entries) as unknown as SavedSchematic))

const unreadableIn = ({ format, entries }: Stored) => (format < FIRST_IN_CELLS ? unreadableElements(entries) : read(entries).unreadable)

function olderDrawing(room: Room): Stored | null {
  const format = formatOf(room)
  if (format >= FIRST_SHELVED) return { format, stamp: String(format), entries: entriesOf(room, format) }
  const before = FIRST_SHELVED - 1
  const entries = entriesOf(room, before)
  const stamp = room.meta.get(ROOM_VERSION)
  return entries.size || stamp ? { format: before, stamp, entries } : null
}

export type Seen = { is: "new"; doc?: undefined } | { is: "current"; doc?: undefined } | ({ is: "older"; digest: string } & Upgrade)

const upgradeOf = (stored: Stored): Upgrade => upgradedFrom(savedIn(stored), Number(stored.stamp) || undefined)

function refuseNewer(room: Room) {
  if (newerThanThis(room)) throw new NewerSchematicError(formatOf(room))
}

export function lookAt(room: Room): Seen {
  refuseNewer(room)
  if (headOf(room)) return { is: "current" }
  const older = olderDrawing(room)
  if (!older) return { is: "new" }
  const unreadable = unreadableIn(older)
  if (unreadable.length) throw new UnreadableRoomError(unreadable)
  return { is: "older", digest: digestOf(older.entries), ...upgradeOf(older) }
}

export const whatChanges = ({ rewired, setOut }: Pick<Upgrade, "rewired" | "setOut">): string =>
  [rewired.length && `changes the wiring: check ${rewired.join(", ")}`, setOut.length && `moves ${setOut.join(", ")} out beside the drawing, still connected`].filter(Boolean).join(", and it ")

export type LoadDefs = (ids: string[]) => Promise<void> | null

type Updating = <T extends { doc?: object } | null>(update: () => T) => T | Promise<T>

function definitionsToLoad(room: Room, load: LoadDefs): Promise<void> | null {
  if (headOf(room)) return load(defIds(join(cellsIn(room))))
  const older = olderDrawing(room)
  return older && load(defIds(savedIn(older)))
}

const isOlder = (room: Room) => !newerThanThis(room) && !headOf(room) && olderDrawing(room) !== null

export async function look(room: Room, load: LoadDefs, updating: Updating = (update) => update()): Promise<Seen> {
  for (;;) {
    const pending = definitionsToLoad(room, load)
    if (pending) {
      await pending
      continue
    }
    if (!isOlder(room)) return lookAt(room)
    const seen = await updating(() => (definitionsToLoad(room, load) ? null : lookAt(room)))
    if (seen) return seen
  }
}

export function stillAs(room: Room, seen: Seen): boolean {
  if (newerThanThis(room)) return false
  if (seen.is === "current") return true
  if (headOf(room)) return false
  const older = olderDrawing(room)
  return seen.is === "new" ? !older : !!older && digestOf(older.entries) === seen.digest
}

export function asDrawn(joined: Schematic): Schematic {
  const doc = checkedDoc(joined)
  return withLibrary(doc.library, () => inNormalForm(doc))
}

export const drawn = (cells: Entries): Schematic => asDrawn(join(cells))

export function write(room: Room, holds: string, changes: Changes) {
  const published = publishedOn(room, holds)
  const edits = editsOn(room, holds)
  room.ydoc.transact(() => {
    for (const [key, raw] of changes) {
      if (raw === null && !published.has(key)) edits.delete(key)
      else if ((edits.get(key) ?? published.get(key)) !== (raw ?? GONE)) edits.set(key, raw ?? GONE)
    }
  })
}

export function dropOrphans(room: Room) {
  const head = headOf(room)
  if (!head) return
  const orphans = orphansIn(cellsOn(room, head.holds))
  if (orphans.length) write(room, head.holds, new Map(orphans.map((key) => [key, null])))
}

export const changedIn = (tx: Y.Transaction, room: Room, holds: string): ReadonlySet<string | null> => tx.changed.get(editsOn(room, holds) as never) ?? new Set()

const olderDigests = (room: Room) => Object.fromEntries(olderFormats.map((format) => [String(format), digestOf(entriesOf(room, format))]))

export function publish(room: Room, doc: Schematic, named: Record<string, string> = {}) {
  const cells = split(doc)
  const holds = digestOf(cells)
  room.ydoc.transact(() => {
    const published = publishedOn(room, holds)
    for (const [key, raw] of cells) if (!published.has(key)) published.set(key, raw)
    room.meta.set(headKey(SCHEMATIC_VERSION), JSON.stringify({ holds, from: olderDigests(room) } satisfies Head))
    if (formatOf(room) < SCHEMATIC_VERSION) room.meta.set(ROOM_FORMAT, String(SCHEMATIC_VERSION))
    for (const [key, value] of Object.entries(named)) room.meta.set(key, value)
  })
}

export function pushTo(room: Room, doc: Schematic) {
  const head = headOf(room)
  if (!head) return publish(room, doc)
  const { shown } = read(cellsOn(room, head.holds))
  write(room, head.holds, changesBetween(shown, split(doc, shown)))
}

export function editedApart(room: Room): string[] {
  const start = editsOf(SCHEMATIC_VERSION)
  const holds = headOf(room)?.holds
  return [...room.ydoc.share.keys()].filter((name) => name.startsWith(start) && name !== `${start}${holds}` && room.ydoc.getMap(name).size > 0).map((name) => name.slice(start.length))
}

export type LateDrawing = { version: number | undefined; doc: SavedSchematic }

export function editedByOlder(room: Room): LateDrawing | null {
  const head = headOf(room)
  if (!head) return null
  for (const format of olderFormats) {
    const entries = entriesOf(room, format)
    if (digestOf(entries) === (head.from[format] ?? digestOf(new Map()))) continue
    const version = format < FIRST_SHELVED ? Number(room.meta.get(ROOM_VERSION)) || undefined : format
    return { version, doc: savedIn({ format, stamp: undefined, entries }) }
  }
  return null
}
