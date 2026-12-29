import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { keepNewest, markUsed } from "./keep-newest.ts"

const CACHE = process.env.RESULTS_CACHE ?? path.join(tmpdir(), "emul-results")
const MOST = Number(process.env.RESULTS_KEPT ?? 100)
const EXTENSION = ".result"

/** What was built once from the same input is not built again, in any language. */
export async function knownResult<T extends { ok: boolean }>(input: unknown, pack: (out: T) => Buffer, unpack: (bytes: Buffer) => T, make: () => Promise<T>): Promise<T> {
  const file = path.join(CACHE, createHash("sha256").update(JSON.stringify(input)).digest("hex") + EXTENSION)
  const known = await readFile(file).catch(() => null)
  if (known) {
    await markUsed(file)
    return unpack(known)
  }
  const out = await make()
  if (!out.ok) return out
  await mkdir(CACHE, { recursive: true })
  const part = `${file}.${randomUUID()}`
  await writeFile(part, pack(out))
  await rename(part, file)
  await keepNewest(CACHE, EXTENSION, MOST)
  return out
}
