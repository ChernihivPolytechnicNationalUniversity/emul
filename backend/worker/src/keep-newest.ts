import { readdir, rm, stat, utimes } from "node:fs/promises"
import path from "node:path"

export async function keepNewest(dir: string, extension: string, most: number): Promise<void> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(extension)).map((f) => path.join(dir, f))
  const aged = await Promise.all(files.map(async (file) => ({ file, at: (await stat(file).catch(() => ({ mtimeMs: 0 }))).mtimeMs })))
  aged.sort((a, b) => b.at - a.at)
  await Promise.all(aged.slice(most).map(({ file }) => rm(file, { force: true })))
}

export async function markUsed(file: string): Promise<void> {
  const now = new Date()
  await utimes(file, now, now).catch(() => {})
}
