import type { BuildOptions, SourceFile, Target } from "emul-shared/source"
import { contentHash, type BuildRecord } from "@/debug/sources"
import { bytesToBase64 } from "@/lib/bytes"
import { HttpError, download, persistently, type Progress } from "@/project/download"
import { buildOptions, buildTarget } from "@/project/board-build"
import type { Example } from "@/schematic/examples"
import { defIds, ensureDefs, getDef, withDefs } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import manifest from "../../firmware/prebuilt/manifest.json"

/**
 * The examples' firmware, built ahead of time: every board an example hands sources to comes
 * with the image the build service makes of them, so an example opens programmed and Run is
 * all it takes. The images are made by `pnpm example-firmware` with the service's own code and
 * live in firmware/prebuilt/, each with what it was built from; tests/projects/prebuilt.test.ts
 * fails once an example's sources move on without them. Editing the code afterwards is the
 * usual Compile, which replaces the image like any build.
 */

/** One image in firmware/prebuilt/manifest.json, under its example's id and board designator. */
export type PrebuiltEntry = {
  target: Target
  options: BuildOptions
  /** Each source's {@link contentHash}, as a {@link BuildRecord} keeps them. */
  files: Record<string, string>
  /** SHA-256 of the sources and of the build service's own files, for the staleness test. */
  sources: string
  toolchain: string
  /** The image's file name in firmware/prebuilt/. */
  elf: string
  bytes: number
}
export type PrebuiltManifest = Record<string, Record<string, PrebuiltEntry>>

export const prebuilt = manifest as PrebuiltManifest

type Loaders = Record<string, () => Promise<string>>
const globbed = (glob: () => unknown): Loaders => {
  try {
    return glob() as Loaders
  } catch {
    return {}
  }
}
const images = globbed(() => import.meta.glob("../../firmware/prebuilt/*.elf", { query: "?url", import: "default" }))
const runImages = globbed(() => import.meta.glob("../../firmware/prebuilt/*.elf", { query: "?run", import: "default" }))
const pathOf = (entry: PrebuiltEntry) => `../../firmware/prebuilt/${entry.elf}`

export async function prebuiltImage(id: string, ref: string, options: { signal?: AbortSignal; onProgress?: (p: Progress) => void } = {}): Promise<Uint8Array> {
  const entry = prebuilt[id]?.[ref]
  const load = entry && images[pathOf(entry)]
  if (!load) throw new HttpError(404, `${id}/${ref} has no image`)
  return persistently(async () => download(await load(), { ...options, total: entry.bytes }), options.signal)
}

const readyImages = globbed(() => import.meta.glob("../../site/public/firmware/m0s-dock-lamp.bin", { query: "?url", import: "default" }))

/** A board an example hands an image that was not made here. */
export type ReadyBoard = { board: PlacedObject; image: string }

/** A board an example programs: what the Compile button would send for it. */
export type ExampleBoard = { ref: string; board: PlacedObject; target: Target; options: BuildOptions; files: SourceFile[] }

/**
 * An example's bench with its sources on the boards, as the Examples menu opens it, and the
 * builds those boards stand for. `errors` names the boards whose code would not load.
 */
export async function exampleBench(example: Example, grid: number): Promise<{ doc: Schematic; boards: ExampleBoard[]; ready: ReadyBoard[]; errors: string[] }> {
  const doc = await withDefs(() => example.build(grid))
  await ensureDefs(defIds(doc))
  const boards: ExampleBoard[] = []
  const ready: ReadyBoard[] = []
  const errors: string[] = []
  for (const p of example.projects ?? []) {
    const board = doc.objects.find((o) => o.props?.ref === p.ref)
    if (!board) continue
    if (p.opt) board.build = { ...board.build, opt: p.opt }
    try {
      board.project = await p.load()
    } catch (e) {
      errors.push(`${p.ref}: ${(e as Error).message}`)
      continue
    }
    if (p.image) {
      ready.push({ board, image: p.image })
      continue
    }
    const def = getDef(board.def)
    const target = buildTarget(def)
    if (!def || !target) {
      // A board the registry does not know is a broken bench, not a board without code: said, never skipped.
      errors.push(`${p.ref}: ${def ? `${board.def} has no build target` : `${board.def} is not loaded`}`)
      continue
    }
    boards.push({ ref: p.ref, board, target, options: buildOptions(board, def, target), files: board.project })
  }
  return { doc, boards, ready, errors }
}

export const fileHashes = (files: readonly SourceFile[]): Record<string, string> => Object.fromEntries(files.map((f) => [f.path, contentHash(f.content)]))

const sameRecord = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
}

/** The prebuilt image for a board, if there is one and it was built from exactly what the board now has. */
export function prebuiltFor(exampleId: string, b: ExampleBoard): PrebuiltEntry | null {
  const entry = prebuilt[exampleId]?.[b.ref]
  if (!entry || entry.target !== b.target) return null
  if (!sameRecord(entry.options, b.options) || !sameRecord(entry.files, fileHashes(b.files))) return null
  return entry
}

/**
 * Put each board's prebuilt image on it, as a Compile would (the image, and the record of what
 * it was built from that the debugger reads). True when every board that has code got one: a
 * board without stays as it was, waiting for Compile. A stale or missing image is never put on.
 */
export async function programExample(exampleId: string, boards: readonly ExampleBoard[], ready: readonly ReadyBoard[] = []): Promise<boolean> {
  let all = boards.length + ready.length > 0
  for (const { board, image } of ready) {
    const load = readyImages[`../../site/public/firmware/${image}`]
    try {
      const bytes = await persistently(async () => download(await load(), {}), undefined, [1_000, 3_000])
      board.props = { ...board.props, firmware: image, firmwareData: bytesToBase64(bytes) }
    } catch {
      all = false
    }
  }
  for (const b of boards) {
    const entry = prebuiltFor(exampleId, b)
    const load = entry && runImages[pathOf(entry)]
    if (!entry || !load) {
      all = false
      continue
    }
    try {
      const record: BuildRecord = { chip: getDef(b.board.def)?.chip, opt: b.options.opt ?? "", files: entry.files }
      const image = await persistently(load, undefined, [1_000, 3_000])
      b.board.props = { ...b.board.props, firmware: "firmware.elf", firmwareData: image, firmwareBuild: JSON.stringify(record), firmwareDebug: `example:${exampleId}/${b.ref}` }
    } catch {
      all = false
    }
  }
  return all
}
