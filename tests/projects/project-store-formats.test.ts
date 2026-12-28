import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { zstdDecompressSync } from "node:zlib"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as Y from "yjs"
import { ROOM_FORMAT, shelfName } from "@/collab/elements"
import { formatOf, lookAt, roomOf } from "@/collab/room"
import { FILE_FORMAT, FORMAT_BEFORE_BOARDS_MOVED, openedFile, originalFile, projectFile, readProjectFile, readShare } from "@/project/project-store"
import { NewerSchematicError, SCHEMATIC_VERSION } from "@/schematic/migrate"
import type { Schematic } from "@/schematic/types"
import { clipboardIsNewer, clipFromClipboard } from "@/schematic/use-schematic"

const DATA = join(import.meta.dirname, "..", "data")
const RELEASES = [
  { release: "emul-1.28.0", version: undefined },
  { release: "emul-1.42.0", version: 2 },
  { release: "emul-1.49.0", version: 4 },
  { release: "emul-1.54.1", version: 5 },
]
const files = RELEASES.flatMap(({ release }) => readdirSync(join(DATA, release)).filter((f) => f.endsWith(".emul")).map((file) => ({ release, file, bytes: readFileSync(join(DATA, release, file)) })))

type Envelope = { format: string; name: string; schematic: Schematic & { version?: number } }
const ZSTD_MAGIC = 0xfd2fb528
const isPacked = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === ZSTD_MAGIC
const inside = (bytes: Uint8Array): Envelope => JSON.parse(new TextDecoder().decode(isPacked(bytes) ? zstdDecompressSync(bytes) : bytes))
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())
const plain = (envelope: object) => new Blob([JSON.stringify(envelope)])
const empty: Schematic = { objects: [], wires: [], parts: {} }

describe("files and shares of every released format open", () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each(RELEASES)("a file of $release, written as version $version, opens from disk and from a share", async ({ release, version }) => {
    const ofRelease = files.filter((f) => f.release === release)
    expect(ofRelease.length).toBeGreaterThan(0)
    for (const { file: name, bytes } of ofRelease) {
      const saved = inside(bytes)
      expect.soft(saved.format, name).toBe(FORMAT_BEFORE_BOARDS_MOVED)
      expect.soft(saved.schematic.version, name).toBe(version)
      const file = (await readProjectFile(new Blob([new Uint8Array(bytes)])))!
      expect.soft(file.name, name).toBe(saved.name)
      const opened = new Set(file.doc.objects.map((o) => o.id))
      expect.soft(saved.schematic.objects.filter((o) => o.def !== "junction" && !opened.has(o.id)), `${name}: parts lost`).toEqual([])
      expect.soft(file.original, name).toBe(JSON.stringify(saved.schematic))
      vi.stubGlobal("fetch", () => Promise.resolve(new Response(new Uint8Array(bytes))))
      expect.soft(await readShare("abcdefgh"), name).toEqual(file)
    }
  })

  it("the version from before the update leaves as the file the older εmul wrote", async () => {
    const saved = inside(files.at(-1)!.bytes)
    const out = inside(await bytesOf(await originalFile(saved.name, JSON.stringify(saved.schematic))))
    expect(out).toEqual(saved)
  })

  it("a file of this version carries the format name released readers refuse, and comes back unchanged", async () => {
    const { doc } = (await readProjectFile(new Blob([files.at(-1)!.bytes])))!
    const blob = await projectFile("Lab", doc)
    expect(inside(await bytesOf(blob))).toMatchObject({ format: FILE_FORMAT, schematic: { version: SCHEMATIC_VERSION } })
    expect(FILE_FORMAT).not.toBe(FORMAT_BEFORE_BOARDS_MOVED)
    const back = (await readProjectFile(blob))!
    expect(back.doc).toEqual(doc)
    expect(back.original).toBeUndefined()
  })
})

describe("a document newer than this εmul is refused at every door", () => {
  afterEach(() => vi.unstubAllGlobals())

  const later = { ...empty, version: SCHEMATIC_VERSION + 1 }
  const envelopes = [
    { what: "the version", envelope: { format: FILE_FORMAT, version: 1, name: "Later", schematic: later } },
    { what: "the format name", envelope: { format: "emul-project-3", version: 1, name: "Later", schematic: { anything: true } } },
  ]

  it.each(envelopes)("a file and a share, by $what", async ({ envelope }) => {
    expect(await openedFile(plain(envelope), "later.emul")).toEqual({ failure: expect.stringContaining("later.emul was saved by a newer εmul") })
    vi.stubGlobal("fetch", async () => new Response(plain(envelope)))
    await expect(readShare("abcdefgh")).rejects.toBeInstanceOf(NewerSchematicError)
  })

  it("a room, for a guest and for a host, with nothing written into it", () => {
    const ydoc = new Y.Doc()
    const room = roomOf(ydoc, ydoc.getMap<string>("meta"))
    room.meta.set(ROOM_FORMAT, String(SCHEMATIC_VERSION + 1))
    ydoc.getMap<string>(shelfName(SCHEMATIC_VERSION + 1)).set("o:1", "{}")
    const before = Y.encodeStateAsUpdate(ydoc)
    expect(() => lookAt(room)).toThrow(NewerSchematicError)
    expect(Y.encodeStateAsUpdate(ydoc)).toEqual(before)
    expect(formatOf(room)).toBe(SCHEMATIC_VERSION + 1)
  })

  it("the clipboard, told apart from text that is no clip", () => {
    const clip = (version: number) => JSON.stringify({ emul: { objects: [], wires: [], segments: [], parts: {} }, version })
    expect(clipboardIsNewer(clip(SCHEMATIC_VERSION + 1))).toBe(true)
    expect(clipFromClipboard(clip(SCHEMATIC_VERSION + 1))).toBeNull()
    expect(clipboardIsNewer(clip(SCHEMATIC_VERSION))).toBe(false)
    expect(clipboardIsNewer("R1 10k")).toBe(false)
  })
})
