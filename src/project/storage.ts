import { NewerSchematicError, SCHEMATIC_VERSION, versionOf } from "@/schematic/migrate"
import { holdsNothing } from "@/schematic/types"
import { schematicOf } from "./project-store"

const DB_NAME = "emul"
const STORES_LAYOUT = 3
export const STORAGE_VERSION = SCHEMATIC_VERSION * 100 + STORES_LAYOUT
const META = "projects"
const DOCS = "docs"
const PREFS = "prefs"
const ORIGINALS = "originals"
const LEGACY = "bench"
const LAST = "last"
const BLOCKED_MS = 5000
const TAKEOVER_MS = 2000
const UNREADABLE = 0
const LAST_THAT_CLOSES_UNSAVED = 2
const ITS_SAVE_DELAY_MS = 800

export type Thumb = { w: number; h: number; rects: number[]; lines: number[] }

export type ProjectMeta = { id: string; name: string; created: number; at: number; thumb?: Thumb; updatedFrom?: string }

export type Stored = { meta: ProjectMeta; text: string }

export type StoredWithOriginals = Stored & { originals: Stored[] }

export type Original = { project: string; version: number; at: number; replaced: boolean }

export class StorageTakenOver extends Error {
  constructor() {
    super("a newer εmul keeps the projects of this browser now")
    this.name = "StorageTakenOver"
  }
}

export class StorageHeld extends Error {
  constructor() {
    super("another tab of εmul is holding the storage")
    this.name = "StorageHeld"
  }
}

export class NoRoomForOriginal extends Error {
  readonly original: Stored
  constructor(original: Stored) {
    super("there is no room to keep the version from before the update")
    this.name = "NoRoomForOriginal"
    this.original = original
  }
}

export class ChangedElsewhere extends Error {
  constructor() {
    super("another tab has saved this project since")
    this.name = "ChangedElsewhere"
  }
}

export const isOutOfRoom = (e: unknown) => (e as Error | null)?.name === "QuotaExceededError"

function versionOfText(text: string): number {
  const doc = schematicOf(text)
  return doc ? versionOf(doc) : UNREADABLE
}

const keyOf = ({ project, version, at }: Omit<Original, "replaced">): IDBValidKey => [project, version, at]

const keyOfStored = ({ meta, text }: Stored) => keyOf({ project: meta.id, version: versionOfText(text), at: meta.at })

const originalsOf = (project: string) => IDBKeyRange.bound([project], [project, []])

type Beneath = "nothing" | "current" | Stored

const beneath = new Map<string, Beneath>()

function noteBeneath(id: string, found: Stored | null): Beneath {
  const version = found ? versionOfText(found.text) : SCHEMATIC_VERSION
  if (version > SCHEMATIC_VERSION) {
    beneath.delete(id)
    throw new NewerSchematicError(version)
  }
  const now = !found ? "nothing" : version === SCHEMATIC_VERSION ? "current" : found
  beneath.set(id, now)
  return now
}

export function newProjectId(): string {
  const id = crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  beneath.set(id, "nothing")
  return id
}

function moveLegacyBench(db: IDBDatabase, tx: IDBTransaction) {
  const old = tx.objectStore(LEGACY).get("current")
  old.onsuccess = () => {
    const bench = old.result as { text?: unknown; at?: unknown } | undefined
    if (typeof bench?.text === "string") {
      const doc = schematicOf(bench.text)
      if (!doc) return
      if (!holdsNothing(doc)) {
        const at = typeof bench.at === "number" ? bench.at : Date.now()
        const meta: ProjectMeta = { id: newProjectId(), name: "Untitled", created: at, at }
        tx.objectStore(META).put(meta)
        tx.objectStore(DOCS).put(bench.text, meta.id)
        tx.objectStore(PREFS).put(meta.id, LAST)
        beneath.delete(meta.id)
      }
    }
    db.deleteObjectStore(LEGACY)
  }
}

function layStores(db: IDBDatabase, tx: IDBTransaction) {
  const has = (store: string) => db.objectStoreNames.contains(store)
  if (!has(META)) db.createObjectStore(META, { keyPath: "id" })
  for (const store of [DOCS, PREFS, ORIGINALS]) if (!has(store)) db.createObjectStore(store)
  if (has(LEGACY)) moveLegacyBench(db, tx)
}

let connection: Promise<IDBDatabase> | null = null
let saveBeforeTakeover: () => Promise<unknown> = () => Promise.resolve()

export function onTakeover(save: () => Promise<unknown>) {
  saveBeforeTakeover = save
}

function letGo(db: IDBDatabase) {
  db.close()
  connection = null
}

function handOver(db: IDBDatabase) {
  const waited = new Promise((resolve) => setTimeout(resolve, TAKEOVER_MS))
  void Promise.race([saveBeforeTakeover().catch(() => {}), waited]).then(() => letGo(db))
}

async function releasedTabsHaveSaved() {
  const known = await indexedDB.databases?.()
  const found = known?.find((db) => db.name === DB_NAME)
  if (known && !(found?.version && found.version <= LAST_THAT_CLOSES_UNSAVED)) return
  await new Promise((resolve) => setTimeout(resolve, ITS_SAVE_DELAY_MS))
}

async function connect(): Promise<IDBDatabase> {
  await releasedTabsHaveSaved()
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, STORAGE_VERSION)
    let patience: ReturnType<typeof setTimeout> | undefined
    let gaveUp = false
    req.onblocked = () => {
      patience = setTimeout(() => {
        gaveUp = true
        reject(new StorageHeld())
      }, BLOCKED_MS)
    }
    req.onupgradeneeded = () => {
      clearTimeout(patience)
      layStores(req.result, req.transaction!)
    }
    req.onsuccess = () => {
      const db = req.result
      if (gaveUp) return db.close()
      db.onversionchange = (e) => (e.newVersion === null ? letGo(db) : handOver(db))
      db.onclose = () => {
        connection = null
      }
      resolve(db)
    }
    req.onerror = () => reject(req.error?.name === "VersionError" ? new StorageTakenOver() : req.error)
  })
}

function database(): Promise<IDBDatabase> {
  connection ??= connect().catch((e: unknown) => {
    connection = null
    throw e
  })
  return connection
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error("the storage refused the change"))
  })
}

function result<T>(req: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as T)
    req.onerror = () => reject(req.error)
  })
}

function readStored(tx: IDBTransaction, id: string, then: (found: Stored | null) => void) {
  const meta = tx.objectStore(META).get(id)
  const text = tx.objectStore(DOCS).get(id)
  text.onsuccess = () => then(meta.result && typeof text.result === "string" ? { meta: meta.result as ProjectMeta, text: text.result } : null)
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all = await result<ProjectMeta[]>((await database()).transaction(META).objectStore(META).getAll())
  return all.sort((a, b) => b.at - a.at)
}

export async function readProject(id: string): Promise<Stored | null> {
  const tx = (await database()).transaction([META, DOCS])
  const found = await new Promise<Stored | null>((resolve, reject) => {
    readStored(tx, id, resolve)
    tx.onabort = () => reject(tx.error)
  })
  noteBeneath(id, found)
  return found
}

export type Write = { over: number | null; original?: "kept" | "given up" }

export type Written = { meta: ProjectMeta; wasDeleted: boolean }

let asked = false

function keepStorage() {
  if (asked) return
  asked = true
  void navigator.storage?.persist?.().catch(() => false)
}

export async function writeProject(meta: ProjectMeta, text: string, { over, original = "kept" }: Write): Promise<Written> {
  const tx = (await database()).transaction([META, DOCS, ORIGINALS], "readwrite")
  const finished = done(tx)
  let written = meta
  let wasDeleted = false
  let keeping: Stored | null = null
  let refusal: unknown = null
  const orRefuse = (step: () => void) => () => {
    try {
      step()
    } catch (e) {
      refusal = e
      tx.abort()
    }
  }
  const replace = (was: Beneath) => {
    if (typeof was === "object" && original === "kept") {
      keeping = was
      tx.objectStore(ORIGINALS).put(was, keyOfStored(was))
    }
    tx.objectStore(META).put(written)
    tx.objectStore(DOCS).put(text, meta.id)
    tx.commit()
  }
  const now = tx.objectStore(META).get(meta.id)
  now.onsuccess = orRefuse(() => {
    const stored = now.result as ProjectMeta | undefined
    if (stored && stored.at !== over) throw new ChangedElsewhere()
    if (stored) written = { ...meta, name: stored.name }
    wasDeleted = !stored && over !== null
    const known = beneath.get(meta.id)
    if (known) return replace(known)
    const doc = tx.objectStore(DOCS).get(meta.id)
    doc.onsuccess = orRefuse(() => replace(noteBeneath(meta.id, stored && typeof doc.result === "string" ? { meta: stored, text: doc.result } : null)))
  })
  try {
    await finished
  } catch (e) {
    if (refusal) throw refusal
    throw keeping && isOutOfRoom(e) ? new NoRoomForOriginal(keeping) : e
  }
  beneath.set(meta.id, "current")
  keepStorage()
  return { meta: written, wasDeleted }
}

export async function addProject({ meta, text, originals }: StoredWithOriginals): Promise<void> {
  const tx = (await database()).transaction([META, DOCS, ORIGINALS], "readwrite")
  tx.objectStore(DOCS).add(text, meta.id)
  tx.objectStore(META).put(meta)
  for (const kept of originals) {
    const own = { ...kept, meta: { ...kept.meta, id: meta.id } }
    tx.objectStore(ORIGINALS).put(own, keyOfStored(own))
  }
  await done(tx)
  keepStorage()
  beneath.delete(meta.id)
}

export async function renameProject(id: string, name: string): Promise<void> {
  const tx = (await database()).transaction(META, "readwrite")
  const metas = tx.objectStore(META)
  const read = metas.get(id)
  read.onsuccess = () => {
    if (read.result) metas.put({ ...(read.result as ProjectMeta), name })
  }
  await done(tx)
}

export async function readWithOriginals(id: string): Promise<StoredWithOriginals | null> {
  const tx = (await database()).transaction([META, DOCS, ORIGINALS])
  const originals = tx.objectStore(ORIGINALS).getAll(originalsOf(id))
  let found: Stored | null = null
  readStored(tx, id, (stored) => {
    found = stored
  })
  await done(tx)
  return found && { ...(found as Stored), originals: originals.result as Stored[] }
}

export async function deleteProject(id: string): Promise<StoredWithOriginals | null> {
  const tx = (await database()).transaction([META, DOCS, ORIGINALS], "readwrite")
  const originals = tx.objectStore(ORIGINALS).getAll(originalsOf(id))
  let found: Stored | null = null
  readStored(tx, id, (stored) => {
    found = stored
    tx.objectStore(META).delete(id)
    tx.objectStore(DOCS).delete(id)
    tx.objectStore(ORIGINALS).delete(originalsOf(id))
  })
  await done(tx)
  beneath.delete(id)
  return found && { ...(found as Stored), originals: originals.result as Stored[] }
}

export async function listOriginals(): Promise<Original[]> {
  const keys = await result<[string, number, number][]>((await database()).transaction(ORIGINALS).objectStore(ORIGINALS).getAllKeys())
  const replaced = keys.map(([project, version, at]): Original => ({ project, version, at, replaced: true }))
  const stillStored = [...beneath.values()].flatMap((b): Original[] => (typeof b === "object" ? [{ project: b.meta.id, version: versionOfText(b.text), at: b.meta.at, replaced: false }] : []))
  return [...replaced, ...stillStored].sort((a, b) => b.at - a.at)
}

export async function readOriginal(original: Original): Promise<Stored | null> {
  const kept = await result<Stored | undefined>((await database()).transaction(ORIGINALS).objectStore(ORIGINALS).get(keyOf(original)))
  if (kept) return kept
  const stored = beneath.get(original.project)
  return typeof stored === "object" ? stored : null
}

export async function lastProject(): Promise<string | null> {
  const id = await result<unknown>((await database()).transaction(PREFS).objectStore(PREFS).get(LAST))
  return typeof id === "string" ? id : null
}

export async function setLastProject(id: string): Promise<void> {
  const tx = (await database()).transaction(PREFS, "readwrite")
  tx.objectStore(PREFS).put(id, LAST)
  await done(tx)
}
