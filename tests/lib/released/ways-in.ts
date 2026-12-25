import { isDeepStrictEqual } from "node:util"
import { zstdCompressSync } from "node:zlib"
import * as Y from "yjs"
import { ROOM_FORMAT, ROOM_VERSION, shelfName } from "@/collab/elements"
import { cellsIn, drawn, lookAt, pushTo, roomOf } from "@/collab/room"
import { parseProject, readProjectFile, readShare } from "@/project/project-store"
import { SEGMENTS_VERSION, upgraded, type Upgrade } from "@/schematic/migrate"
import type { Schematic } from "@/schematic/types"
import { checkedDoc, clipFromClipboard } from "@/schematic/use-schematic"
import { inNormalForm } from "@/schematic/wire-edits"
import { withLibrary } from "@/schematic/registry"
import type { SchematicCode } from "./code"
import type { Saved } from "./documents"
import { copy, type Finding } from "./findings"

const place = ({ x, y }: { x: number; y: number }) => `${x},${y}`

const drawing = (doc: Schematic) => ({
  objects: doc.objects.map((o) => ({ ...o, props: o.props ?? {} })),
  wires: doc.wires.map((w) => `${[place(w.a), place(w.b)].sort().join(" ")} ${w.color ?? ""}`).sort(),
  parts: doc.parts,
})

function roomWith(released: SchematicCode, saved: Saved) {
  const ydoc = new Y.Doc()
  const meta = ydoc.getMap<string>("meta")
  const version = saved.version ?? 1
  const shelf = ydoc.getMap<string>(shelfName(version))
  for (const [key, value] of released.split(copy(saved))) shelf.set(key, value)
  if (version < SEGMENTS_VERSION) meta.set(ROOM_VERSION, String(version))
  else meta.set(ROOM_FORMAT, String(version))
  return roomOf(ydoc, meta)
}

export async function waysInAgree(released: SchematicCode, saved: Saved): Promise<Finding[]> {
  const found: Finding[] = []
  const asRead = upgraded(copy(saved))
  const compare = (way: string, got: Upgrade | null, wanted = asRead) => {
    if (!got) found.push({ property: `by ${way}`, detail: "refused" })
    else if (!isDeepStrictEqual(drawing(copy(got.doc)), drawing(copy(wanted.doc)))) found.push({ property: `by ${way}`, detail: "another drawing" })
    else if (!isDeepStrictEqual([got.notes, got.rewired], [wanted.notes, wanted.rewired])) found.push({ property: `by ${way}`, detail: "other notes" })
  }
  compare("project", await parseProject(JSON.stringify(saved)))
  const envelope = JSON.stringify({ format: "emul-project", version: 1, name: "Lab", schematic: saved })
  const file = new Uint8Array(zstdCompressSync(envelope))
  compare("file", await readProjectFile(new Blob([file])))
  const real = globalThis.fetch
  globalThis.fetch = () => Promise.resolve(new Response(file))
  try {
    compare("share", await readShare("abcdefgh"))
  } finally {
    globalThis.fetch = real
  }
  const { objects, wires, parts, version } = saved
  const clip = JSON.stringify((version ?? 1) >= SEGMENTS_VERSION ? { emul: { objects, wires: [], segments: wires, parts }, version } : { emul: { objects, wires, parts }, version })
  const pasted = withLibrary(saved.library, () => clipFromClipboard(clip))
  if (version !== undefined && objects.length) compare("clipboard", pasted && { ...pasted, doc: pasted.clip as Schematic })
  if (version === undefined || !objects.length) return found
  const room = roomWith(released, saved)
  const seen = lookAt(room)
  const inTheRoom = upgraded({ ...released.join(released.split(copy(saved))), version } as Saved)
  compare("live room", seen.is === "older" ? seen : null, inTheRoom)
  if (seen.is !== "older") return found
  pushTo(room, seen.doc)
  const shared = withLibrary(saved.library, () => drawn(cellsIn(room)))
  const opened = withLibrary(saved.library, () => inNormalForm(checkedDoc(inTheRoom.doc)))
  if (!isDeepStrictEqual(drawing(copy(shared)), drawing(copy(opened)))) found.push({ property: "by live room, read again", detail: "another drawing" })
  return found
}
