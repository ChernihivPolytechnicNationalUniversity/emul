import { vi } from "vitest"
import type * as Storage from "@/project/storage"
import { STORAGE_VERSION, type ProjectMeta } from "@/project/storage"

export const RELEASED_VERSION = 2

const settled = <T,>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })

export function openRaw(version?: number, lay?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  const req = indexedDB.open("emul", version)
  req.onupgradeneeded = () => lay?.(req.result)
  return settled(req)
}

export function layReleasedStores(db: IDBDatabase) {
  db.createObjectStore("projects", { keyPath: "id" })
  db.createObjectStore("docs")
  db.createObjectStore("prefs")
}

export async function wipe() {
  const req = indexedDB.deleteDatabase("emul")
  await settled(req)
}

export type Saved = { meta: ProjectMeta; text: string }

export const savedProject = (name: string, text: string, at = 1000): Saved => ({ meta: { id: crypto.randomUUID(), name, created: 1, at }, text })

/** The storage as the last released εmul left it: this one waits a while before it takes it over. */
export const releasedStorage = async (projects: readonly Saved[], last?: string) => fill(await openRaw(RELEASED_VERSION, layReleasedStores), projects, last)

/** The storage as this εmul leaves it. */
export const currentStorage = async (projects: readonly Saved[], last?: string) =>
  fill(await openRaw(STORAGE_VERSION, (db) => { layReleasedStores(db); db.createObjectStore("originals") }), projects, last)

async function fill(db: IDBDatabase, projects: readonly Saved[], last?: string) {
  const tx = db.transaction(["projects", "docs", "prefs"], "readwrite")
  for (const { meta, text } of projects) {
    tx.objectStore("projects").put(meta)
    tx.objectStore("docs").put(text, meta.id)
  }
  if (last) tx.objectStore("prefs").put(last, "last")
  await finished(tx)
  db.close()
}

export type Dump = { version: number; stores: Record<string, [IDBValidKey, unknown][]> }

export async function dump(): Promise<Dump> {
  const db = await openRaw()
  const stores: Dump["stores"] = {}
  for (const store of db.objectStoreNames) {
    const all = db.transaction(store).objectStore(store)
    const keys = await settled(all.getAllKeys())
    const values = await settled(db.transaction(store).objectStore(store).getAll())
    stores[store] = keys.map((key, i) => [key, values[i]])
  }
  const { version } = db
  db.close()
  return { version, stores }
}

export async function storedText(id: string): Promise<string | undefined> {
  return (await dump()).stores.docs.find(([key]) => key === id)?.[1] as string | undefined
}

export async function putRaw(store: string, value: unknown, key?: IDBValidKey) {
  const db = await openRaw()
  const tx = db.transaction(store, "readwrite")
  tx.objectStore(store).put(value, key)
  await finished(tx)
  db.close()
}

export const keptOriginals = async (id: string) => ((await dump()).stores.originals ?? []).filter(([key]) => (key as [string])[0] === id).map(([, value]) => (value as Saved).text)

let tabs = 0

export function newTab(): Promise<typeof Storage> {
  tabs += 1
  return import(/* @vite-ignore */ `/src/project/storage.ts?tab=${tabs}`) as Promise<typeof Storage>
}

export function outOfRoomForOriginals() {
  const holding = new WeakSet<IDBTransaction>()
  const { put } = IDBObjectStore.prototype
  const { commit } = IDBTransaction.prototype
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name === "originals") holding.add(this.transaction)
    return put.call(this, value, key)
  })
  vi.spyOn(IDBTransaction.prototype, "commit").mockImplementation(function (this: IDBTransaction) {
    if (!holding.has(this)) return commit.call(this)
    Object.defineProperty(this, "error", { value: new DOMException("full", "QuotaExceededError") })
    this.abort()
  })
}
