import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { join as joinRoom, newerPeers, olderPeers, onNewerFormat, reloadForNewer, ROOM_FORMAT, ROOM_VERSION, shelfName, split, type NewerSeen } from "@/collab/elements"
import { cellsIn, drawn as drawnRoom, formatOf, lookAt, newerThanThis, pushTo, roomOf, type Room } from "@/collab/room"
import { GRID } from "@/schematic/geometry"
import { legacyUpgraded, SCHEMATIC_VERSION, SEGMENTS_VERSION } from "@/schematic/migrate"
import type { LegacySchematic, Schematic } from "@/schematic/types"
import { inNormalForm, withSegments } from "@/schematic/wire-edits"
import { normalFormViolations } from "../lib/wire-reference"
import { drawn, opened, placements, rawOld } from "../lib/saved-by-1-42"
import type { WireSegment } from "@/schematic/wires/segment"
import { releasedCode } from "../lib/released/code"

const LATTICE_FORMAT = 3

const released = await releasedCode()

function guestRoom(room: Room) {
  const seen = lookAt(room)
  if (seen.is === "new") return null
  if (seen.is === "current") return { doc: drawnRoom(cellsIn(room)), notes: [], rewired: [], setOut: [] }
  pushTo(room, seen.doc)
  return seen
}

function hostRoom(room: Room, doc: Schematic) {
  const entered = guestRoom(room)
  if (!entered) pushTo(room, doc)
  return entered
}

function emptyRoom(): Room {
  const ydoc = new Y.Doc()
  return roomOf(ydoc, ydoc.getMap<string>("meta"))
}

function roomAnOlderTabFilled(doc: LegacySchematic, stamp?: string): Room {
  const room = emptyRoom()
  const legacy = room.ydoc.getMap<string>(shelfName(LATTICE_FORMAT))
  for (const [k, v] of released.split(doc as unknown as Schematic)) legacy.set(k, v)
  if (stamp) room.meta.set(ROOM_VERSION, stamp)
  return room
}

const legacyShelf = (room: Room) => new Map(room.ydoc.getMap<string>(shelfName(LATTICE_FORMAT)).entries())

describe("a room keeps a shelf per format, so an older tab never meets what it cannot read", () => {
  it("the shelves are named by format: the old one keeps its name, this one carries its number", () => {
    expect.soft(shelfName(3), "1.42.0's shelf").toBe("elements")
    expect.soft(shelfName(SCHEMATIC_VERSION), "this version's").toBe(`elements@${SCHEMATIC_VERSION}`)
  })

  it("a guest gets an older room as the file opens, on this version's shelf, the old shelf untouched", async () => {
    const file = await opened("npn-on-a-diagonal.emul")
    const room = roomAnOlderTabFilled(rawOld("npn-on-a-diagonal.emul"))
    const before = legacyShelf(room)
    const entered = guestRoom(room)!
    expect.soft(entered.notes, "the file's notes").toEqual(file.notes)
    expect.soft(placements(entered.doc), "the file's placements").toEqual(placements(file.doc))
    expect.soft(drawn(entered.doc.wires), "the file's wires").toEqual(drawn(file.doc.wires))
    expect.soft(formatOf(room), "the room's format").toBe(SCHEMATIC_VERSION)
    expect.soft(drawn(joinRoom(cellsIn(room)).wires), "written to this version's shelf").toEqual(drawn(file.doc.wires))
    expect.soft(legacyShelf(room), "the old shelf untouched").toEqual(before)
    const again = guestRoom(room)!
    expect.soft(again.notes, "read again: nothing to say").toEqual([])
    expect.soft(placements(again.doc), "nor anything moved").toEqual(placements(file.doc))
  })

  it("a room of the first segment version with a wire on the Uno's JACK comes in with the DC plug in", () => {
    const saved = JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", "before-the-dc-jack", "uno-jack-wired.json"), "utf8")) as Schematic
    const room = emptyRoom()
    const shelf = room.ydoc.getMap<string>(shelfName(SEGMENTS_VERSION))
    for (const [k, v] of released.split(saved)) shelf.set(k, v)
    room.meta.set(ROOM_FORMAT, String(SEGMENTS_VERSION))
    const entered = guestRoom(room)!
    const uno = entered.doc.objects.find((o) => o.def === "arduino-uno")!
    expect.soft(entered.notes.join(" "), "said so").toContain("JACK")
    expect.soft(entered.doc.parts[`${uno.id}:DC`], "the plug").toEqual({ on: true })
    expect.soft(uno.props?.dcVolts, "at the supply's voltage").toBe("12 V")
    expect.soft(formatOf(room), "the room's format").toBe(SCHEMATIC_VERSION)
  })

  it("a room a tab of the lattice's version stamped is frozen without being moved onto the lattice again", async () => {
    const file = await opened("npn-on-a-diagonal.emul")
    expect.soft(file.notes.length, "the file's upgrade has something to say").toBeGreaterThan(0)
    const room = roomAnOlderTabFilled(legacyUpgraded(rawOld("npn-on-a-diagonal.emul")).doc, "3")
    const entered = guestRoom(room)!
    expect.soft(entered.notes, "nothing moved again").toEqual([])
    expect.soft(placements(entered.doc), "every part where the file has it").toEqual(placements(file.doc))
    expect.soft(drawn(entered.doc.wires), "and every wire").toEqual(drawn(file.doc.wires))
  })

  it("a host gets an older room the same way, and writes an empty one on this version's shelf", async () => {
    const file = await opened("npn-on-a-diagonal.emul")
    const old = roomAnOlderTabFilled(rawOld("npn-on-a-diagonal.emul"))
    const entered = hostRoom(old, { objects: [], wires: [], parts: {} })!
    expect.soft(entered.notes, "the file's notes").toEqual(file.notes)
    expect.soft(formatOf(old), "the room's format").toBe(SCHEMATIC_VERSION)
    const empty = emptyRoom()
    expect.soft(hostRoom(empty, file.doc), "an empty room has nothing to hand back").toBeNull()
    expect.soft(empty.meta.get(ROOM_FORMAT), "its format").toBe(String(SCHEMATIC_VERSION))
    expect.soft(legacyShelf(empty).size, "nothing on the old shelf").toBe(0)
    expect.soft(drawn(guestRoom(empty)!.doc.wires), "a guest reads the host's wires").toEqual(drawn(file.doc.wires))
  })

  it("a room on this version's shelf is read as it is, and an empty room turns a guest away", async () => {
    const file = await opened("led-diamond.emul")
    const room = emptyRoom()
    pushTo(room, file.doc)
    const entered = guestRoom(room)!
    expect.soft(entered.notes, "no notes").toEqual([])
    expect.soft(placements(entered.doc), "unchanged").toEqual(placements(file.doc))
    expect.soft(guestRoom(emptyRoom()), "empty").toBeNull()
  })

  it("a room's format is never lowered: a newer tab's room stays newer, and this tab can tell", async () => {
    const file = await opened("led-diamond.emul")
    const room = emptyRoom()
    room.meta.set(ROOM_FORMAT, String(SCHEMATIC_VERSION + 1))
    pushTo(room, file.doc)
    expect.soft(formatOf(room), "still the newer format").toBe(SCHEMATIC_VERSION + 1)
    expect.soft(newerThanThis(room), "newer than this tab").toBe(true)
    expect.soft(newerThanThis(emptyRoom()), "an empty room is not").toBe(false)
  })
})

describe("the tabs in a room say which format they write", () => {
  it("a tab that says nothing or an earlier format is older, a later one newer, this one neither", () => {
    const peers = [{ name: "1.42.0" }, { name: "lattice", format: 3 }, { name: "now", format: SCHEMATIC_VERSION }, { name: "later", format: SCHEMATIC_VERSION + 1 }, { name: "garbage", format: "x" }]
    expect.soft(olderPeers(peers).map((p) => p.name), "older").toEqual(["1.42.0", "lattice", "garbage"])
    expect.soft(newerPeers(peers).map((p) => p.name), "newer").toEqual(["later"])
  })

  it("a tab told of the same newer format reloads once, warns once after its reload, then keeps quiet", () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }
    const first: NewerSeen = { format: SCHEMATIC_VERSION }
    expect.soft(onNewerFormat(storage, "room", SCHEMATIC_VERSION, first), "its own format is no news").toBeNull()
    expect.soft(onNewerFormat(storage, "room", SCHEMATIC_VERSION + 1, first), "the first word of a newer one").toBe("reload")
    expect.soft(onNewerFormat(storage, "room", SCHEMATIC_VERSION + 1, first), "the same again").toBeNull()
    const reloaded: NewerSeen = { format: SCHEMATIC_VERSION }
    expect.soft(onNewerFormat(storage, "room", SCHEMATIC_VERSION + 1, reloaded), "after the reload: a warning").toBe("warn")
    for (let i = 0; i < 5; i++) expect.soft(onNewerFormat(storage, "room", SCHEMATIC_VERSION + 1, reloaded), `then quiet (${i})`).toBeNull()
    expect.soft(onNewerFormat(storage, "room", SCHEMATIC_VERSION + 2, reloaded), "a later format still counts").toBe("reload")
  })

  it("a tab reloads once per room and format, and never where it cannot remember having done so", () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }
    expect.soft(reloadForNewer(storage, "room-a", 5), "the first time").toBe(true)
    expect.soft(reloadForNewer(storage, "room-a", 5), "not twice").toBe(false)
    expect.soft(reloadForNewer(storage, "room-a", 6), "a later format again").toBe(true)
    expect.soft(reloadForNewer(storage, "room-b", 5), "another room").toBe(true)
    expect.soft(reloadForNewer(null, "room-a", 7), "no storage").toBe(false)
    const refusing = { getItem: () => null, setItem: () => { throw new Error("quota") } }
    expect.soft(reloadForNewer(refusing, "room-a", 7), "storage that refuses").toBe(false)
  })
})

describe("a room shared by several tabs", () => {
  it("a room this version has written, even emptied, never reads the old shelf again", async () => {
    const room = roomAnOlderTabFilled(rawOld("power-supply.emul"))
    expect.soft(guestRoom(room)!.doc.objects.length, "the first entry upgrades the old shelf").toBeGreaterThan(0)
    pushTo(room, { objects: [], wires: [], parts: {} })
    room.ydoc.getMap<string>(shelfName(LATTICE_FORMAT)).set("o:old-tab-edit", JSON.stringify({ id: "old-tab-edit", def: "resistor", x: 0, y: 0, z: 99 }))
    expect.soft(guestRoom(room)!.doc.objects, "emptied on purpose, it stays empty").toEqual([])
    expect.soft(hostRoom(room, { objects: [], wires: [], parts: {} })?.doc.objects, "a host finds it empty").toEqual([])
  })

  it("two tabs splitting one wire at once end up with one normal drawing, the same in both", () => {
    const rail: WireSegment = { id: "rail", a: { x: 0, y: 0 }, b: { x: 10 * GRID, y: 0 } }
    const base: Schematic = { objects: [], wires: [rail], parts: {} }
    const left = emptyRoom()
    const right = emptyRoom()
    pushTo(left, base)
    Y.applyUpdate(right.ydoc, Y.encodeStateAsUpdate(left.ydoc))
    const branch = (id: string, x: number) => withSegments(base, [{ id, a: { x: x * GRID, y: 0 }, b: { x: x * GRID, y: 4 * GRID } }], [], [], () => `${id}-piece`)
    pushTo(left, branch("a", 3))
    pushTo(right, branch("b", 7))
    Y.applyUpdate(left.ydoc, Y.encodeStateAsUpdate(right.ydoc))
    Y.applyUpdate(right.ydoc, Y.encodeStateAsUpdate(left.ydoc))
    const merged = joinRoom(cellsIn(left))
    expect.soft(normalFormViolations(merged.wires, []).length, "the raw merge overlaps itself").toBeGreaterThan(0)
    const fromLeft = inNormalForm(merged)
    const fromRight = inNormalForm(joinRoom(cellsIn(right)))
    expect.soft(normalFormViolations(fromLeft.wires, []), "normal").toEqual([])
    expect.soft(fromRight.wires, "the same drawing, ids and all, in both tabs").toEqual(fromLeft.wires)
    expect.soft(inNormalForm(fromLeft), "and already normal stays as it is").toBe(fromLeft)
    for (const [side, room] of [["left", left], ["right", right]] as const) {
      const entered = guestRoom(room)!.doc
      expect.soft(normalFormViolations(entered.wires, []), `a guest entering by the ${side} tab gets a normal drawing`).toEqual([])
      expect.soft(entered.wires, `the same drawing as the tabs already in (${side})`).toEqual(fromLeft.wires)
    }
  })

  it("two tabs that each add a part to an older room upgrade it alike, each segment once", async () => {
    const old = rawOld("power-supply.emul")
    const left = roomAnOlderTabFilled(old)
    const right = emptyRoom()
    Y.applyUpdate(right.ydoc, Y.encodeStateAsUpdate(left.ydoc))
    const z = old.objects.length
    const ground = (id: string, x: number) => JSON.stringify({ id, def: "ground", x: x * GRID, y: 60 * GRID, props: { ref: id }, z })
    left.ydoc.getMap<string>(shelfName(LATTICE_FORMAT)).set("o:extra-a", ground("extra-a", 0))
    right.ydoc.getMap<string>(shelfName(LATTICE_FORMAT)).set("o:extra-b", ground("extra-b", 20))
    Y.applyUpdate(left.ydoc, Y.encodeStateAsUpdate(right.ydoc))
    Y.applyUpdate(right.ydoc, Y.encodeStateAsUpdate(left.ydoc))
    const fromLeft = guestRoom(left)!.doc
    const fromRight = guestRoom(right)!.doc
    expect.soft(fromRight.objects.map((o) => o.id), "the parts in one order").toEqual(fromLeft.objects.map((o) => o.id))
    expect.soft(fromRight.wires, "the same segments under the same ids").toEqual(fromLeft.wires)
    Y.applyUpdate(left.ydoc, Y.encodeStateAsUpdate(right.ydoc))
    expect.soft([...cellsIn(left).keys()].filter((k) => k.startsWith("w:")).length, "each segment once on the shelf").toBe(fromLeft.wires.length)
  })

  it("a board's firmware travels with the address of its debug information, apart from its other settings", () => {
    const firmware = { firmware: "f.elf", firmwareData: "AA==", firmwareBuild: JSON.stringify({ chip: "stm32f429zi", opt: "-O0", files: {} }), firmwareDebug: "job:J" }
    const cells = split({ objects: [{ id: "b", def: "nucleo-f429zi", x: 0, y: 0, props: { ref: "U1", ...firmware } }], wires: [], parts: {} })
    expect(JSON.parse(cells.get("o.firmware:b")!)).toEqual({ props: firmware })
    expect(JSON.parse(cells.get("o.props.ref:b")!)).toEqual({ props: { ref: "U1" } })
    expect(drawnRoom(cells).objects[0].props).toMatchObject(firmware)
    cells.set("o.def:b", JSON.stringify({ def: "nucleo-f767zi" }))
    expect(drawnRoom(cells).objects[0].props).toEqual({ ref: "U1" })
  })

  it("a room keeps firmware, project, debugger settings, part state and the order of wires", () => {
    const doc: Schematic = {
      objects: [{ id: "U1", def: "nucleo-f429zi", x: 0, y: 0, props: { ref: "U1", firmware: "app.elf", firmwareData: "AAAA", firmwareBuild: "debug" }, project: [{ path: "Core/Src/main.c", content: "int main(void) {}" }], debug: { breakpoints: [] } as never }],
      wires: [
        { id: "w", a: { x: 0, y: 0 }, b: { x: GRID, y: 0 }, color: "red" },
        { id: "a", a: { x: 0, y: 2 * GRID }, b: { x: GRID, y: 2 * GRID } },
      ],
      parts: { "U1:USER": { on: true } },
    }
    const room = emptyRoom()
    pushTo(room, doc)
    expect.soft(joinRoom(cellsIn(room)), "the document as it went").toEqual(doc)
  })
})
