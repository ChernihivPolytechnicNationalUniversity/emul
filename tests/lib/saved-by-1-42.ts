import { readFileSync } from "node:fs"
import { join } from "node:path"
import { zstdDecompressSync } from "node:zlib"
import { readProjectFile } from "@/project/project-store"
import type { LegacySchematic, Schematic } from "@/schematic/types"
import type { WireSegment } from "@/schematic/wires/segment"

const bytesOf = (file: string) => readFileSync(join(import.meta.dirname, "..", "data", "emul-1.42.0", file))

/** The schematic in a file of 1.42.0 as it was written. */
export const rawOld = (file: string) => (JSON.parse(zstdDecompressSync(bytesOf(file)).toString("utf8")) as { schematic: LegacySchematic }).schematic

/** The same file as this version opens it. */
export async function opened(file: string) {
  const read = await readProjectFile(new Blob([bytesOf(file)]))
  if (!read) throw new Error(`${file} does not read`)
  return read
}

export const placements = (doc: Pick<Schematic, "objects">) => doc.objects.map((o) => [o.id, o.x, o.y, o.rotation ?? 0]).sort()
export const drawn = (wires: readonly WireSegment[]) => wires.map((s) => [s.a.x, s.a.y, s.b.x, s.b.y].join(",")).sort()
