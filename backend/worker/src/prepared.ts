import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { keepNewest, markUsed } from "./keep-newest.ts"

const CACHE = process.env.PREPARED_CACHE ?? path.join(tmpdir(), "emul-prepared")
const MAX_KEPT = Number(process.env.PREPARED_KEPT ?? 12)

const pending = new Map<string, Promise<string>>()

/** A disk with a project's libraries already compiled, made once and only ever read afterwards. */
export async function preparedDisk(about: unknown, make: (dir: string, disk: string) => Promise<void>): Promise<string> {
  const key = createHash("sha256").update(JSON.stringify(about)).digest("hex")
  const disk = path.join(CACHE, `${key}.ext4`)
  if (existsSync(disk)) {
    await markUsed(disk)
    return disk
  }
  const running = pending.get(key) ?? prepare(disk, make).finally(() => pending.delete(key))
  pending.set(key, running)
  return running
}

async function prepare(disk: string, make: (dir: string, disk: string) => Promise<void>): Promise<string> {
  await mkdir(CACHE, { recursive: true })
  const dir = await mkdtemp(path.join(CACHE, "new-"))
  try {
    const made = path.join(dir, "disk.ext4")
    await make(dir, made)
    await rename(made, disk)
    await keepNewest(CACHE, ".ext4", MAX_KEPT)
    return disk
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
