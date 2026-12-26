import { ROOM_ELEMENTS } from "emul-shared/room"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"

export type Entries = ReadonlyMap<string, string>

export const ROOM_VERSION = "version"

export const ROOM_FORMAT = "format"

export const FIRST_SHELVED = 4

export const shelfName = (format: number) => (format < FIRST_SHELVED ? ROOM_ELEMENTS : `${ROOM_ELEMENTS}@${format}`)

export const sameEntries = (a: Entries, b: Entries) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

export type Changes = Map<string, string | null>

export function changesBetween(before: Entries, after: Entries): Changes {
  const out: Changes = new Map()
  for (const [k, v] of after) if (before.get(k) !== v) out.set(k, v)
  for (const k of before.keys()) if (!after.has(k)) out.set(k, null)
  return out
}

export function withChanges(entries: Entries, changes: Changes): Map<string, string> {
  const out = new Map(entries)
  for (const [k, v] of changes) {
    if (v === null) out.delete(k)
    else out.set(k, v)
  }
  return out
}

export function digestOf(entries: Entries): string {
  let high = 0xdeadbeef
  let low = 0x41c6ce57
  const mix = (text: string) => {
    for (let i = 0; i <= text.length; i++) {
      const code = i < text.length ? text.charCodeAt(i) : 0x10000
      high = Math.imul(high ^ code, 2654435761)
      low = Math.imul(low ^ code, 1597334677)
    }
  }
  for (const key of [...entries.keys()].sort()) {
    mix(key)
    mix(entries.get(key)!)
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909)
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909)
  return `${entries.size}-${(high >>> 0).toString(36)}-${(low >>> 0).toString(36)}`
}

export type Peer = { format?: unknown }

export const olderPeers = <P extends Peer>(peers: readonly P[]) => peers.filter((p) => !(Number(p.format) >= SCHEMATIC_VERSION))

export const newerPeers = <P extends Peer>(peers: readonly P[]) => peers.filter((p) => Number(p.format) > SCHEMATIC_VERSION)

export type Storage = { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void }

export function reloadForNewer(storage: Storage | null, room: string, format: number): boolean {
  const key = `emul-reloaded:${room}:${format}`
  try {
    if (!storage || storage.getItem(key)) return false
    storage.setItem(key, "1")
    return true
  } catch {
    return false
  }
}

export type NewerSeen = { format: number }

export function onNewerFormat(storage: Storage | null, room: string, format: number, seen: NewerSeen): "reload" | "warn" | null {
  if (format <= seen.format) return null
  seen.format = format
  return reloadForNewer(storage, room, format) ? "reload" : "warn"
}
