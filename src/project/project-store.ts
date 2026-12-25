import { objectRect, GRID } from "@/schematic/geometry"
import { NewerSchematicError, SCHEMATIC_VERSION, stamped, upgraded, versionOf, type Upgrade } from "@/schematic/migrate"
import { defIds, ensureDefs } from "@/schematic/registry"
import { whileUpdating } from "@/lib/while-updating"
import type { Schematic } from "@/schematic/types"
import type { Thumb } from "./storage"

export type { ProjectMeta, Thumb } from "./storage"

export const FORMAT_BEFORE_BOARDS_MOVED = "emul-project"
export const FILE_FORMAT = "emul-project-2"
const FORMATS: readonly unknown[] = [FORMAT_BEFORE_BOARDS_MOVED, FILE_FORMAT]
const FIRST_IN_THIS_FORMAT = 6
const laterFormat = (format: unknown) => (typeof format === "string" && !FORMATS.includes(format) ? /^emul-project-(\d+)$/.exec(format)?.[1] : undefined)
export const FILE_EXT = ".emul"

export function isSchematic(doc: unknown): doc is Schematic {
  const d = doc as Schematic
  return !!d && Array.isArray(d.objects) && Array.isArray(d.wires)
}

export function schematicOf(text: string): Schematic | null {
  try {
    const doc: unknown = JSON.parse(text)
    return isSchematic(doc) ? doc : null
  } catch {
    return null
  }
}

/** A document brought up to this version; its parts load first, since the upgrade reads their pins. */
async function upgradedWithParts(doc: Schematic): Promise<Upgrade> {
  await ensureDefs(defIds(doc))
  return versionOf(doc) < SCHEMATIC_VERSION ? whileUpdating(() => upgraded(doc)) : upgraded(doc)
}

export async function parseProject(text: string): Promise<Upgrade | null> {
  const doc = schematicOf(text)
  return doc && upgradedWithParts(doc)
}

export async function parseSchematic(text: string): Promise<Schematic | null> {
  return (await parseProject(text))?.doc ?? null
}

export const schematicText = (doc: Schematic) => JSON.stringify(stamped(doc))

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd]
const LEVEL = 19

const zstd = () => import("@hpcc-js/wasm-zstd").then((m) => m.Zstd.load())

export type ReadProject = Upgrade & { name?: string; original?: string }

export async function readProjectFile(file: Blob): Promise<ReadProject | null> {
  return readProjectBytes(new Uint8Array(await file.arrayBuffer()))
}

export async function openedFile(file: Blob, name: string): Promise<ReadProject | { failure: string }> {
  try {
    return (await readProjectFile(file)) ?? { failure: `${name}: not an .emul project or a zipped STM32 project.` }
  } catch (e) {
    if (e instanceof NewerSchematicError) return { failure: `${name} was saved by a newer εmul. Reload the page to get that version, then open the file again. The file is left as it is.` }
    return { failure: `${name} could not be brought up to this version of εmul: ${e instanceof Error ? e.message : String(e)}` }
  }
}

async function readProjectBytes(raw: Uint8Array): Promise<ReadProject | null> {
  let parsed: unknown
  try {
    let bytes = raw
    if (ZSTD_MAGIC.every((b, i) => bytes[i] === b)) bytes = (await zstd()).decompress(bytes)
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
  const f = parsed as { format?: unknown; name?: unknown; schematic?: unknown }
  const later = laterFormat(f?.format)
  if (later) throw new NewerSchematicError(Number((f.schematic as { version?: unknown } | undefined)?.version ?? later))
  if (!FORMATS.includes(f?.format) || !isSchematic(f.schematic)) return null
  const original = versionOf(f.schematic) < SCHEMATIC_VERSION ? JSON.stringify(f.schematic) : undefined
  return { name: typeof f.name === "string" ? f.name : undefined, original, ...(await upgradedWithParts(f.schematic)) }
}

async function compressed(format: string, name: string, schematic: unknown): Promise<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify({ format, version: 1, name, schematic }))
  return (await zstd()).compress(json, LEVEL)
}

const projectBytes = (name: string, doc: Schematic) => compressed(FILE_FORMAT, name, stamped(doc))

export async function originalFile(name: string, text: string): Promise<Blob> {
  const schematic = JSON.parse(text) as Schematic
  const format = versionOf(schematic) < FIRST_IN_THIS_FORMAT ? FORMAT_BEFORE_BOARDS_MOVED : FILE_FORMAT
  return new Blob([new Uint8Array(await compressed(format, name, schematic))], { type: "application/zstd" })
}

export async function projectFile(name: string, doc: Schematic): Promise<Blob> {
  return new Blob([new Uint8Array(await projectBytes(name, doc))], { type: "application/zstd" })
}

const SHARE = /^\/s\/([A-Za-z0-9]{8})\/?$/

export async function shareLink(name: string, doc: Schematic): Promise<string> {
  const res = await fetch("/api/shares", {
    method: "POST",
    headers: { "content-type": "application/zstd" },
    body: new Uint8Array(await projectBytes(name, doc)),
  })
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string }
  if (!res.ok || !body.id) throw new Error(body.error ?? `${res.status} ${res.statusText}`)
  return `${location.origin}/s/${body.id}`
}

export function sharedId(path = location.pathname): string | null {
  return SHARE.exec(path)?.[1] ?? null
}

export async function readShare(id: string): Promise<ReadProject | null> {
  const res = await fetch(`/api/shares/${id}`)
  if (!res.ok) return null
  return readProjectBytes(new Uint8Array(await res.arrayBuffer()))
}

export function fileName(name: string): string {
  return (name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "bench") + FILE_EXT
}

export function nameFromFile(file: string): string {
  return file.replace(/\.emul$/i, "").trim() || "Untitled"
}

const THUMB_OBJECTS = 400
const THUMB_WIRES = 800

export function thumbnail(doc: Schematic): Thumb | undefined {
  if (!doc.objects.length) return undefined
  const boxes = doc.objects.map((o) => objectRect(o, GRID))
  const x0 = Math.min(...boxes.map((r) => r.x))
  const y0 = Math.min(...boxes.map((r) => r.y))
  const w = Math.max(...boxes.map((r) => r.x + r.w)) - x0 || GRID
  const h = Math.max(...boxes.map((r) => r.y + r.h)) - y0 || GRID
  const s = 100 / Math.max(w, h)
  const q = (v: number) => Math.round(v * s * 10) / 10
  const rects = boxes
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .slice(0, THUMB_OBJECTS)
    .flatMap((r) => [q(r.x - x0), q(r.y - y0), q(r.w), q(r.h)])
  const lines: number[] = []
  for (const wire of doc.wires.slice(0, THUMB_WIRES)) lines.push(q(wire.a.x - x0), q(wire.a.y - y0), q(wire.b.x - x0), q(wire.b.y - y0))
  return { w: q(w), h: q(h), rects, lines }
}
