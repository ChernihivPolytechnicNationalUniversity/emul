import { createHash } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { arduinoReleases, compareVersions, type ArduinoRelease } from "emul-shared/arduino-index"
import type { LibraryPick } from "emul-shared/libraries"
import { LibraryError } from "./library-error.ts"

const CACHE = process.env.ARDUINO_CACHE ?? path.join(tmpdir(), "emul-arduino")
const FROM = "https://downloads.arduino.cc/libraries/"
const FRESH_MS = 6 * 60 * 60 * 1000
const MAX_LIBRARIES = 40
const MAX_BYTES = 100 * 1024 * 1024

export type Release = Pick<ArduinoRelease, "name" | "version" | "url" | "size" | "checksum" | "dependencies">
export type Index = Map<string, Release[]>

let index: { at: number; read: Promise<Index> } | null = null

async function readIndex(): Promise<Index> {
  const out: Index = new Map()
  for await (const { name, version, url, size, checksum, dependencies } of arduinoReleases()) {
    const release: Release = { name, version, url, size, checksum, ...(dependencies && { dependencies }) }
    const known = out.get(name)
    if (known) known.push(release)
    else out.set(name, [release])
  }
  for (const releases of out.values()) releases.sort((a, b) => compareVersions(b.version, a.version))
  return out
}

function currentIndex(): Promise<Index> {
  if (index && Date.now() - index.at < FRESH_MS) return index.read
  const next = { at: Date.now(), read: readIndex() }
  const last = index
  index = next
  next.read.catch(() => {
    if (index === next) index = last
  })
  return next.read
}

const OPERATORS: Record<string, (d: number) => boolean> = { "=": (d) => d === 0, ">=": (d) => d >= 0, ">": (d) => d > 0, "<=": (d) => d <= 0, "<": (d) => d < 0 }

export function fits(version: string, wanted: string): boolean {
  const parts = [...wanted.matchAll(/(>=|<=|=|>|<|\^|~)?\s*(\d[\w.+-]*)/g)]
  return parts.every(([, op = "=", than]) => {
    if (op !== "^" && op !== "~") return OPERATORS[op]!(compareVersions(version, than!))
    const kept = op === "^" ? 1 : 2
    const head = (v: string) => v.split(".").slice(0, kept).join(".")
    return compareVersions(version, than!) >= 0 && head(version) === head(than!)
  })
}

export function resolveLibraries(all: Index, wanted: readonly LibraryPick[]): Release[] {
  const chosen = new Map<string, Release>()
  const queue = wanted.map((w) => ({ ...w, by: "" }))
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { name, version, by } = next
    if (chosen.has(name)) continue
    const releases = all.get(name)
    const from = by && ` (${by} needs it)`
    if (!releases) throw new LibraryError(`no library "${name}" in the Arduino Library Manager${from}`)
    const release = version ? releases.find((r) => fits(r.version, version)) : releases[0]
    if (!release) throw new LibraryError(`"${name}" has no version ${version}${from}; the latest is ${releases[0]!.version}`)
    chosen.set(name, release)
    if (chosen.size > MAX_LIBRARIES) throw new LibraryError(`the sketch's libraries bring more than ${MAX_LIBRARIES} others`)
    queue.push(...(release.dependencies ?? []).map((d) => ({ name: d.name, version: d.version ?? "", by: name })))
  }
  return [...chosen.values()]
}

async function archive(release: Release): Promise<string> {
  const sum = /^SHA-256:([0-9a-f]{64})$/i.exec(release.checksum)?.[1]?.toLowerCase()
  if (!sum || !release.url.startsWith(FROM)) throw new LibraryError(`"${release.name}" ${release.version} cannot be checked and was not used`)
  const file = path.join(CACHE, `${sum}.zip`)
  const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")
  const cached = await readFile(file).catch(() => null)
  if (cached && digest(cached) === sum) return file
  const res = await fetch(release.url, { signal: AbortSignal.timeout(60_000), redirect: "error" })
  if (!res.ok) throw new LibraryError(`"${release.name}" ${release.version} could not be downloaded: ${res.status}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (digest(bytes) !== sum) throw new LibraryError(`"${release.name}" ${release.version} arrived damaged; compile again`)
  await mkdir(CACHE, { recursive: true })
  const part = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`
  await writeFile(part, bytes)
  await rename(part, file)
  return file
}

export type Archive = { name: string; version: string; file: string }

export async function arduinoLibraries(wanted: readonly LibraryPick[]): Promise<Archive[]> {
  const releases = resolveLibraries(await currentIndex(), wanted)
  const bytes = releases.reduce((sum, r) => sum + r.size, 0)
  if (bytes > MAX_BYTES) throw new LibraryError(`the sketch's libraries take ${Math.ceil(bytes / 1e6)} MB; at most ${Math.floor(MAX_BYTES / 1e6)} MB fit`)
  return Promise.all(releases.map(async (r) => ({ name: r.name, version: r.version, file: await archive(r) })))
}
