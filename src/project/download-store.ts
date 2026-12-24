import type { PartStore } from "./download"

const DB = "emul-downloads"
const PARTS = "parts"
const KEEP_MS = 60 * 60 * 1000

type Part = { bytes: Uint8Array; at: number }

let db: Promise<IDBDatabase> | null = null

function database(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(PARTS)
    req.onsuccess = () => {
      resolve(req.result)
      prune(req.result)
    }
    req.onerror = () => reject(req.error)
  }).catch((e) => {
    db = null
    throw e
  })
  return db
}

function prune(d: IDBDatabase) {
  const cursor = d.transaction(PARTS, "readwrite").objectStore(PARTS).openCursor()
  cursor.onsuccess = () => {
    const c = cursor.result
    if (!c) return
    if (Date.now() - (c.value as Part).at > KEEP_MS) c.delete()
    c.continue()
  }
}

async function request<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await database()
  return new Promise((resolve, reject) => {
    const req = run(d.transaction(PARTS, mode).objectStore(PARTS))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const browserParts: PartStore = {
  get: async (key) => (await request<Part | undefined>("readonly", (s) => s.get(key)))?.bytes,
  put: async (key, bytes) => void (await request("readwrite", (s) => s.put({ bytes, at: Date.now() } satisfies Part, key))),
  drop: async (key) => void (await request("readwrite", (s) => s.delete(key))),
}
