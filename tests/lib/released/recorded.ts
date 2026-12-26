import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { brotliDecompressSync, zstdDecompressSync } from "node:zlib"
import { RELEASED_DATA } from "./code"
import type { Saved } from "./documents"
import type { SavedByARelease } from "./legacy-documents"

export const savedByReleases = (file: string) => JSON.parse(brotliDecompressSync(readFileSync(file.includes("/") ? file : join(RELEASED_DATA, file))).toString("utf8")) as SavedByARelease[]

const renumbersTheOpen746 = ({ release, saved }: SavedByARelease) => Number(release.split(".")[1]) < 29 && saved.objects.some((o) => o.def === "open746i-c")

export const truthOf = (record: SavedByARelease) => (renumbersTheOpen746(record) ? undefined : record.joined)

const FIXTURES = join(RELEASED_DATA, "..")
const FOLDERS = ["before-the-dc-jack", "before-the-lattice", "before-the-segments", "emul-1.28.0", "emul-1.42.0", "emul-1.49.0", "emul-1.54.1"]
const isDrawing = (file: string) => file.endsWith(".emul") || file.startsWith("before-the-dc-jack")
const isPacked = (bytes: Buffer) => bytes.readUInt32LE(0) === 0xfd2fb528

function drawingIn(file: string): Saved {
  const bytes = readFileSync(join(FIXTURES, file))
  const read = JSON.parse((isPacked(bytes) ? zstdDecompressSync(bytes) : bytes).toString("utf8")) as Saved | { schematic: Saved }
  return "schematic" in read ? read.schematic : read
}

export const savedFiles = () => FOLDERS.flatMap((folder) => readdirSync(join(FIXTURES, folder)).map((name) => `${folder}/${name}`)).filter((file) => isDrawing(file)).map((file) => ({ file, saved: drawingIn(file) }))
