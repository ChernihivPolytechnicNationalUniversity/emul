/** @module-tag slow */
import { beforeAll, describe, expect, it, vi } from "vitest"
import * as Y from "yjs"
import { join, ROOM_FORMAT, shelfName, split } from "@/collab/elements"
import { cellsIn, editedByOlder, headOf, look, lookAt, pushTo, UnreadableRoomError, whatChanges } from "@/collab/room"
import { GRID, pinPoint } from "@/schematic/geometry"
import { moduleEdit } from "@/schematic/history"
import { NewerSchematicError, SCHEMATIC_VERSION, upgradedFrom, type SavedSchematic } from "@/schematic/migrate"
import { PartDrag } from "@/schematic/rubber-band"
import { netsIn } from "@/schematic/topology"
import type * as Registry from "@/schematic/registry"
import { MAX_BUSES, type PlacedObject, type SavedBus, type Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { contentOf, formatIn, Network, NewTab, nothing, ReleasedTab, settle, shuffle } from "../lib/live-room"
import { releasedCode, type SchematicCode } from "../lib/released/code"
import { randomFrom } from "../lib/released/random"

const unknown = vi.hoisted(() => new Set<string>())
vi.mock("@/schematic/registry", async (importOriginal) => {
  const real = await importOriginal<typeof Registry>()
  return { ...real, getDef: (id: string) => (unknown.has(id) ? undefined : real.getDef(id)) }
})

class TabWithout extends NewTab {
  step() {
    unknown.add("capacitor")
    try {
      super.step()
    } finally {
      unknown.clear()
    }
  }
}

const OLD = 5
const SEEDS = 150
const part = (id: string, def: string, x: number, y: number): PlacedObject => ({ id, def, x: x * GRID, y: y * GRID, props: { ref: id } })
const nano = part("U1", "arduino-nano", 0, 0)
const r1 = part("R1", "resistor", 16, 15)
const at = (x: number, y: number) => ({ x: x * GRID, y: y * GRID })
const wire = (id: string, a: [number, number], b: [number, number]) => ({ id, a: at(...a), b: at(...b) })
const resistors = (...ids: string[]): Schematic => ({ objects: ids.map((id, i) => part(id, "resistor", 0, 4 * i)), wires: [], parts: {} })
const toFirstPin: Schematic = { objects: [nano, r1], wires: [wire("w1", [7, 16], [16, 16])], parts: {} }
const toSecondPin: Schematic = { objects: [nano, r1], wires: [wire("w2", [7, 17], [14, 17]), wire("w3", [14, 16], [14, 17]), wire("w4", [14, 16], [16, 16])], parts: {} }
const upgradeOf = (doc: Schematic) => upgradedFrom(structuredClone(doc) as unknown as SavedSchematic, OLD)
const ids = (doc: Schematic) => doc.objects.map((o) => o.id).sort()
const adding = (id: string, x = 40) => (doc: Schematic): Schematic => ({ ...doc, objects: [...doc.objects, part(id, "resistor", x, 40)] })
const without = (id: string) => (doc: Schematic): Schematic => ({ ...doc, objects: doc.objects.filter((o) => o.id !== id) })
const moved = (id: string, x: number) => (doc: Schematic): Schematic => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, x: x * GRID } : o)) })

const on = (id: string, change: (o: PlacedObject) => PlacedObject) => (doc: Schematic): Schematic => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? change(o) : o)) })
const valued = (id: string, value: string) => on(id, (o) => ({ ...o, props: { ...o.props, value } }))
const objectIn = (doc: Schematic, id: string) => doc.objects.find((o) => o.id === id)
const code = (content: string, path = "main.c") => [{ path, content }]

let released: SchematicCode
beforeAll(async () => {
  released = await releasedCode()
})

function oldRoom(doc: Schematic) {
  const network = new Network()
  const old = new ReleasedTab(network, released)
  old.write(doc)
  network.settle()
  return { network, old }
}

async function pair(doc: Schematic) {
  const network = new Network()
  const a = new NewTab(network)
  await a.join(doc)
  settle(network, [a])
  const b = new NewTab(network)
  await b.join()
  settle(network, [a, b])
  return { network, a, b }
}

const converged = (tabs: readonly NewTab[]) => {
  const [first] = tabs
  for (const t of tabs) {
    expect(headOf(t.room)).toEqual(headOf(first.room))
    expect(contentOf(t.shelf)).toBe(contentOf(first.shelf))
    expect(contentOf(t.field.doc)).toBe(contentOf(first.shelf))
  }
}

describe("a room is brought up to date once, whoever does it (finding 5)", () => {
  it("the two drawings of the tests upgrade without a word and differ", () => {
    for (const doc of [toFirstPin, toSecondPin]) expect(upgradeOf(doc).rewired).toEqual([])
    expect(contentOf(upgradeOf(toFirstPin).doc)).not.toBe(contentOf(upgradeOf(toSecondPin).doc))
  })

  it("two tabs that saw different old drawings end on one of the two results, whole", async () => {
    for (const secondSeesEdit of [true, false]) {
      const { network, old } = oldRoom(toFirstPin)
      const a = new NewTab(network)
      const b = new NewTab(network)
      old.write(toSecondPin)
      const aware = secondSeesEdit ? b : a
      Y.applyUpdate(aware.ydoc, Y.encodeStateAsUpdate(old.ydoc))
      await a.join()
      await b.join()
      settle(network, [a, b])
      converged([a, b])
      expect([toFirstPin, toSecondPin].map((d) => contentOf(upgradeOf(d).doc))).toContain(contentOf(a.shelf))
      const last = contentOf(a.shelf) === contentOf(upgradeOf(toSecondPin).doc)
      expect(a.said.includes("older edits"), "an edit that is not in the result is said").toBe(!last)
      expect(b.said).toEqual(a.said)
    }
  })

  it.each([2, 3])("%i new tabs and an older one, in any order of messages: one whole result of a drawing that was there", async (count) => {
    const drawings = [toFirstPin, toSecondPin, { ...toFirstPin, wires: [] }]
    const results = drawings.map((d) => contentOf(upgradeOf(d).doc))
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = randomFrom(seed)
      const { network, old } = oldRoom(drawings[0])
      const tabs = Array.from({ length: count }, () => new NewTab(network))
      const writes = drawings.slice(1)
      const joins = [...tabs]
      while (writes.length || joins.length) {
        shuffle(random, network, tabs, random.below(6))
        if (random.below(writes.length + joins.length) < writes.length) old.write(writes.shift()!)
        else await joins.shift()!.join()
      }
      settle(network, tabs)
      converged(tabs)
      expect(results, `seed ${seed}`).toContain(contentOf(tabs[0].shelf))
      const complete = contentOf(tabs[0].shelf) === results[2]
      for (const t of tabs) expect(t.said.includes("older edits"), `seed ${seed}: what is missing is said`).toBe(!complete)
    }
  })

  it.each([2, 3])("%i new tabs that upgrade the same drawing and edit at once keep every edit", async (count) => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = randomFrom(seed)
      const { network } = oldRoom(resistors("R1", "R2", "R3", "R4"))
      const tabs = Array.from({ length: count }, () => new NewTab(network))
      const moves = tabs.flatMap((t, i) => [() => t.join(), () => t.edit(adding(`N${i}`, 10 * i + 40)), () => t.edit(moved(`R${i + 2}`, 60 + i))])
      const left = tabs.map((_, i) => moves.slice(3 * i, 3 * i + 3))
      while (left.some((l) => l.length)) {
        shuffle(random, network, tabs, random.below(5))
        const mine = random.pick(left.map((l, i) => ({ l, t: tabs[i] })).filter(({ l }) => l.length))
        if (mine.l.length < 3) while (!mine.t.field.origin) mine.t.step()
        await mine.l.shift()!()
      }
      settle(network, tabs)
      converged(tabs)
      expect(ids(tabs[0].shelf), `seed ${seed}`).toEqual([...tabs.map((_, i) => `N${i}`), "R1", "R2", "R3", "R4"])
      tabs.forEach((_, i) => expect(tabs[0].shelf.objects.find((o) => o.id === `R${i + 2}`)!.x, `seed ${seed}`).toBe((60 + i) * GRID))
      for (const t of tabs) expect(t.said, `seed ${seed}`).toEqual([])
    }
  })

  it("edits made on a result that lost to a different one are handed back", async () => {
    let handedBack = 0
    for (let i = 0; i < 20; i++) {
      const { network, old } = oldRoom(toFirstPin)
      const a = new NewTab(network)
      const b = new NewTab(network)
      old.write(toSecondPin)
      Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(old.ydoc))
      for (const t of [a, b]) {
        await t.join()
        t.step()
      }
      a.edit(adding("NA"))
      b.edit(adding("NB", 60))
      settle(network, [a, b])
      converged([a, b])
      for (const [t, id] of [[a, "NA"], [b, "NB"]] as const) {
        const kept = ids(t.shelf).includes(id)
        expect(kept || (await t.copies()).some((d) => ids(d).includes(id)), id).toBe(true)
        if (!kept) handedBack++
      }
    }
    expect(handedBack).toBe(20)
  })
})

describe("someone edits a drawing just brought up to date, and leaves before the others' copies meet", () => {
  async function leftBy(change: (doc: Schematic) => Schematic, tab: NewTab) {
    const third = new NewTab(new Network())
    Y.applyUpdate(third.ydoc, Y.encodeStateAsUpdate(tab.ydoc))
    await third.join()
    while (third.busy) third.step()
    third.edit(change)
    third.session.leave()
    return Y.encodeStateAsUpdate(third.ydoc)
  }

  it("two tabs brought the same drawing up to date: the edits are in it, whichever tab they were made with", async () => {
    for (let i = 0; i < 20; i++) {
      const { network } = oldRoom(resistors("R1", "R2", "R3"))
      const tabs = [new NewTab(network), new NewTab(network)]
      for (const t of tabs) await t.join()
      const edits = await leftBy((doc) => without("R3")(adding("N")(moved("R1", 30)(doc))), tabs[i % 2])
      Y.applyUpdate(network.server, edits, null)
      settle(network, tabs)
      converged(tabs)
      expect(ids(tabs[0].shelf)).toEqual(["N", "R1", "R2"])
      expect(objectIn(tabs[0].shelf, "R1")!.x).toBe(30 * GRID)
      for (const t of tabs) expect(t.said).toEqual([])
    }
  })

  it("two tabs brought different drawings up to date: an edit of the copy that lost is offered by everyone in the room, and to whoever comes later", async () => {
    let lost = 0
    for (let i = 0; i < 20; i++) {
      const { network, old } = oldRoom(toFirstPin)
      const a = new NewTab(network)
      const b = new NewTab(network)
      old.write(toSecondPin)
      Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(old.ydoc))
      await a.join()
      await b.join()
      Y.applyUpdate(network.server, await leftBy(adding("N"), a), null)
      settle(network, [a, b])
      const later = new NewTab(network)
      await later.join()
      settle(network, [a, b, later])
      converged([a, b, later])
      if (ids(a.shelf).includes("N")) continue
      lost++
      for (const t of [a, b, later]) {
        expect(t.said.filter((s) => s === "edited apart")).toHaveLength(1)
        expect((await t.copies()).some((doc) => ids(doc).includes("N"))).toBe(true)
      }
    }
    expect(lost).toBeGreaterThan(0)
  })
})

describe("what the field shows when it comes into a room is not lost", () => {
  it("a host that comes back with moves of its own gets the room's drawing, and its own is handed back", async () => {
    const { network, a } = await pair(resistors("R1", "R2"))
    a.edit(valued("R2", "2k"))
    const again = new NewTab(network)
    await again.join(moved("R1", 70)(resistors("R1", "R2")))
    settle(network, [a, again])
    converged([a, again])
    expect(objectIn(again.shelf, "R1")!.x).toBe(0)
    expect(again.said).toEqual(["gave way"])
    expect(objectIn(again.left[0], "R1")!.x).toBe(70 * GRID)
  })

  it("what a returning host changes while the room's drawing is on its way to the field is handed back too", async () => {
    const { network, a } = await pair(resistors("R1", "R2"))
    const again = new NewTab(network)
    await again.join(resistors("R1", "R2"))
    again.edit(moved("R1", 70))
    settle(network, [a, again])
    expect(objectIn(again.shelf, "R1")!.x).toBe(0)
    expect(again.said).toEqual(["gave way"])
    expect(objectIn(again.left[0], "R1")!.x).toBe(70 * GRID)
  })

  it("a host that comes back with the drawing the room has hears nothing, and goes on editing it", async () => {
    const { network, a } = await pair(toFirstPin)
    a.edit(moved("R1", 30))
    settle(network, [a])
    const again = new NewTab(network)
    await again.join(structuredClone(a.field.doc))
    settle(network, [a, again])
    again.edit(adding("N"))
    settle(network, [a, again])
    converged([a, again])
    expect(again.said).toEqual([])
    expect(ids(a.shelf)).toEqual(["N", "R1", "U1"])
  })

  it.each(["guest", "host"])("what a %s changes before the session's first drawing is on its field goes into the room", async (who) => {
    const network = new Network()
    const host = new NewTab(network)
    await host.join(resistors("R1", "R2"))
    const tab = who === "host" ? host : new NewTab(network)
    if (tab !== host) {
      settle(network, [host])
      await tab.join()
      host.edit(valued("R1", "2k"))
      network.settle()
    }
    expect(tab.field.origin).toBeNull()
    tab.edit(moved("R1", 70))
    settle(network, [host, tab])
    converged([host, tab])
    expect(objectIn(host.shelf, "R1")).toMatchObject({ x: 70 * GRID, props: who === "host" ? {} : { value: "2k" } })
    expect(tab.said).toEqual([])
  })
})

describe("what is upgraded is what was loaded for (finding 6)", () => {
  it("a board added while the parts load is loaded for as well before the drawing is upgraded", async () => {
    const { network, old } = oldRoom({ ...nothing, objects: [r1] })
    const tab = new NewTab(network)
    const loaded = new Set<string>()
    const asked: string[][] = []
    const seen = await look(tab.room, (wanted) => {
      const missing = wanted.filter((id) => !loaded.has(id))
      if (!missing.length) return null
      asked.push(missing)
      return Promise.resolve().then(() => {
        if (asked.length === 1) old.write(toFirstPin)
        network.settle()
        for (const id of missing) loaded.add(id)
      })
    })
    expect(asked).toEqual([["resistor"], ["arduino-nano"]])
    expect(seen.is === "older" && contentOf(seen.doc)).toBe(contentOf(upgradeOf(toFirstPin).doc))
  })

  it("a board that arrives while the notice is being shown is loaded for, and is in the upgraded drawing", async () => {
    const { network, old } = oldRoom({ ...nothing, objects: [r1] })
    const tab = new NewTab(network)
    const loaded = new Set<string>()
    let notices = 0
    const load = (wanted: string[]) => {
      const missing = wanted.filter((id) => !loaded.has(id))
      return missing.length ? Promise.resolve().then(() => missing.forEach((id) => loaded.add(id))) : null
    }
    const seen = await look(tab.room, load, async (update) => {
      if (++notices === 1) old.write(toFirstPin)
      network.settle()
      await Promise.resolve()
      return update()
    })
    expect(notices).toBe(2)
    expect([...loaded]).toEqual(["resistor", "arduino-nano"])
    expect(seen.is === "older" && contentOf(seen.doc)).toBe(contentOf(upgradeOf(toFirstPin).doc))
  })

  it("the notice is for an older room only: a new or an up-to-date one shows none", async () => {
    let notices = 0
    const seenBy = (tab: NewTab) =>
      look(tab.room, () => null, (update) => {
        notices++
        return update()
      })
    const { network } = oldRoom(toFirstPin)
    expect((await seenBy(new NewTab(new Network()))).is).toBe("new")
    expect(notices).toBe(0)
    expect((await seenBy(new NewTab(network))).is).toBe("older")
    expect(notices).toBe(1)
    const tab = new NewTab(network)
    expect(await tab.join()).toBe(true)
    network.settle()
    expect((await seenBy(new NewTab(network))).is).toBe("current")
    expect(notices).toBe(1)
  })

  it("a drawing that changed after it was looked at is not published", async () => {
    const { network, old } = oldRoom(toFirstPin)
    const tab = new NewTab(network)
    await tab.look()
    old.write(toSecondPin)
    network.settle()
    expect(tab.enter()).toBe(false)
    expect(headOf(tab.room)).toBeNull()
    expect(await tab.join()).toBe(true)
    expect(contentOf(tab.shelf)).toBe(contentOf(upgradeOf(toSecondPin).doc))
  })

  it("a part that arrives before its file waits for it, and nothing is written meanwhile", async () => {
    const network = new Network()
    const host = new NewTab(network)
    await host.join(resistors("R1"))
    let arrive = () => {}
    const loaded = new Set(["resistor"])
    const guest = new NewTab(network, nothing, (wanted) => {
      const missing = wanted.filter((id) => !loaded.has(id))
      return missing.length ? new Promise<void>((resolve) => (arrive = () => (missing.forEach((id) => loaded.add(id)), resolve()))) : null
    })
    settle(network, [host])
    await guest.join()
    settle(network, [host, guest])
    host.edit((doc) => ({ ...doc, objects: [...doc.objects, part("U1", "arduino-nano", 20, 0)] }))
    settle(network, [host, guest])
    expect(ids(guest.field.doc)).toEqual(["R1"])
    guest.edit(moved("R1", 50))
    settle(network, [host, guest])
    expect(ids(host.shelf)).toEqual(["R1", "U1"])
    arrive()
    await Promise.resolve()
    await Promise.resolve()
    settle(network, [host, guest])
    expect(ids(guest.field.doc)).toEqual(["R1", "U1"])
  })
})

describe("a room and a project that is not its own never write into each other (findings 7 and 8)", () => {
  const local = resistors("LOCAL")

  it("a tab that only looked shows nothing of the room and writes nothing into it", async () => {
    const { network, old } = oldRoom(resistors("ROOM"))
    const tab = new NewTab(network, local)
    const before = Y.encodeStateVector(tab.ydoc)
    await tab.look()
    tab.edit(adding("X"))
    old.write(resistors("ROOM", "LATER"))
    settle(network, [tab])
    expect(ids(tab.field.doc)).toEqual(["LOCAL", "X"])
    expect(headOf(tab.room)).toBeNull()
    expect(Y.encodeStateVector(tab.ydoc)).not.toEqual(before)
    expect(tab.ydoc.store.clients.has(tab.ydoc.clientID), "nothing of its own in the room").toBe(false)
    expect(tab.ydoc.getMap("meta").get(ROOM_FORMAT)).toBe(String(OLD))
  })

  it("a tab that left takes nothing more, not even what was on its way, and gives nothing", async () => {
    const network = new Network()
    const host = new NewTab(network)
    await host.join(resistors("ROOM"))
    settle(network, [host])
    const tab = new NewTab(network)
    await tab.join()
    settle(network, [tab])
    host.edit(adding("LATER"))
    network.settle()
    const { origin } = tab.field
    tab.session.leave()
    tab.open(local, origin)
    settle(network, [tab])
    tab.edit(adding("X"))
    settle(network, [host, tab])
    expect(ids(tab.field.doc)).toEqual(["LOCAL", "X"])
    expect(ids(host.shelf)).toEqual(["LATER", "ROOM"])
  })

  it("a project opened over a live drawing is neither filled from the room nor written into it", async () => {
    const network = new Network()
    const host = new NewTab(network)
    await host.join(resistors("ROOM"))
    settle(network, [host])
    const tab = new NewTab(network)
    await tab.join()
    settle(network, [host, tab])
    tab.open(local)
    tab.edit(adding("X"))
    host.edit(adding("LATER"))
    settle(network, [host, tab])
    expect(ids(tab.field.doc)).toEqual(["LOCAL", "X"])
    expect(ids(host.shelf)).toEqual(["LATER", "ROOM"])
    expect(tab.said, "the tab is told that it is not in the session (second review, 8)").toContain("detached")
    expect(host.said).toEqual([])
  })
})

describe("empty is empty, and what cannot be read is not thrown away (finding 9)", () => {
  it("a room cleared in version 5 does not bring the version 4 drawing back", () => {
    const { old, network } = oldRoom(resistors("R1"))
    const four = old.ydoc.getMap<string>(shelfName(4))
    for (const [k, v] of released.split(resistors("GHOST"))) four.set(k, v)
    old.write(nothing)
    network.settle()
    const seen = lookAt(new NewTab(network).room)
    expect(seen.is === "older" && seen.doc.objects).toEqual([])
  })

  it("a cleared room is not refilled by a host that comes back", async () => {
    const network = new Network()
    const host = new NewTab(network)
    await host.join(resistors("R1"))
    settle(network, [host])
    host.edit(() => nothing)
    settle(network, [host])
    const again = new NewTab(network, resistors("R1"))
    await again.join(again.field.doc)
    settle(network, [host, again])
    expect(again.field.doc.objects).toEqual([])
    expect(host.shelf.objects).toEqual([])
  })

  it.each([
    ["broken text", "w:w1", "{\"id\":\"w1\""],
    ["a wire without its ends", "w:w1", "{\"id\":\"w1\",\"z\":0}"],
    ["a part under another id", "o:R1", "{\"id\":\"R9\",\"def\":\"resistor\",\"x\":0,\"y\":0,\"z\":0}"],
    ["an element of an unknown kind", "q:1", "{}"],
  ])("%s stops the upgrade, and the room stays as it was", async (_what, key, raw) => {
    const { network, old } = oldRoom(toFirstPin)
    old.ydoc.getMap<string>(shelfName(OLD)).set(key, raw)
    const tab = new NewTab(network)
    network.settle()
    await expect(tab.look()).rejects.toBeInstanceOf(UnreadableRoomError)
    expect(formatIn(tab.ydoc)).toBe(String(OLD))
    expect(tab.ydoc.getMap<string>(shelfName(OLD)).get(key)).toBe(raw)
  })

  it("an unreadable element of a room of this version is said and stays through others' edits", async () => {
    const network = new Network()
    const host = new NewTab(network)
    await host.join(resistors("R1"))
    host.plant("w:bad", "{")
    settle(network, [host])
    const tab = new NewTab(network)
    await tab.join()
    settle(network, [host, tab])
    tab.edit(adding("X"))
    settle(network, [host, tab])
    expect(tab.said).toEqual(["unreadable 1"])
    expect(host.cell("w:bad")).toBe("{")
  })
})

describe("an update that changes the circuit or moves parts away waits for the user", () => {
  it("says what changes, and nothing for one that keeps the drawing", () => {
    expect(whatChanges({ rewired: [], setOut: [] })).toBe("")
    expect(whatChanges({ rewired: ["R1", "U2"], setOut: [] })).toBe("changes the wiring: check R1, U2")
    expect(whatChanges({ rewired: [], setOut: ["R3"] })).toBe("moves R3 out beside the drawing, still connected")
    expect(whatChanges({ rewired: ["R1"], setOut: ["R3"] })).toBe("changes the wiring: check R1, and it moves R3 out beside the drawing, still connected")
  })
})

describe("older tabs that stay (finding 10)", () => {
  it("their edits are said once, the drawing they made can be taken out, and this version's is untouched", async () => {
    const { network, old } = oldRoom(resistors("R1"))
    const tab = new NewTab(network)
    await tab.join()
    settle(network, [tab])
    expect(tab.said).toEqual([])
    expect(formatIn(old.ydoc), "what makes a released tab reload itself").toBe(String(SCHEMATIC_VERSION))
    old.write(resistors("R1", "FROM-OLD"))
    settle(network, [tab])
    old.write(resistors("R1", "FROM-OLD", "AGAIN"))
    settle(network, [tab])
    expect(tab.said).toEqual(["older edits"])
    const late = editedByOlder(tab.room)!
    expect(late.version).toBe(OLD)
    expect(late.doc.objects.map((o) => o.id)).toEqual(["R1", "FROM-OLD", "AGAIN"])
    expect(ids(tab.shelf)).toEqual(["R1"])
    const later = new NewTab(network)
    await later.join()
    expect(later.said, "whoever comes later hears it too").toEqual(["older edits"])
  })

  it("a room of a newer version is refused, and nothing is written", async () => {
    const network = new Network()
    const tab = new NewTab(network)
    tab.room.meta.set(ROOM_FORMAT, String(SCHEMATIC_VERSION + 1))
    await expect(tab.look()).rejects.toBeInstanceOf(NewerSchematicError)
    expect(tab.session.live).toBe(false)
  })
})

describe("tabs of this version edit together", () => {
  it("the cells of format 6 are what every build of it writes: another set of cells needs another format", () => {
    const doc: Schematic = {
      objects: [{ id: "U1", def: "arduino-nano", x: 24, y: 48, rotation: 90, mirror: true, props: { ref: "U1", "a:b": "c", firmware: "a.hex", firmwareData: "AA", firmwareBuild: "1" }, fieldAt: { ref: { x: 1, y: 2 }, value: { x: 3, y: 4 } }, build: { opt: "-O2" }, debug: { watches: ["i"] }, project: [{ path: "a.c", content: "A" }, { path: "b.c", content: "B" }] }],
      wires: [{ ...wire("w1", [0, 0], [1, 0]), color: "red" }],
      parts: { "U1:LED": { on: true } },
      library: [{ id: "hdl:M1", name: "adder", files: code("A", "a.v"), top: "t", generics: { N: "8" }, built: "1", builtFrom: "2" }],
      buses: [{ id: "B1", name: "I2C1", protocol: "i2c", taps: {}, stack: "auto", options: { cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false }, color: "#00f" }],
    }
    const cells = split(doc)
    expect(Object.fromEntries(cells)).toEqual({
      "o:U1": "{}",
      "o.def:U1": '{"def":"arduino-nano"}',
      "o.at:U1": '{"x":24,"y":48}',
      "o.z:U1": '{"z":0}',
      "o.rotation:U1": '{"rotation":90}',
      "o.mirror:U1": '{"mirror":true}',
      "o.fieldAt.ref:U1": '{"fieldAt":{"ref":{"x":1,"y":2}}}',
      "o.fieldAt.value:U1": '{"fieldAt":{"value":{"x":3,"y":4}}}',
      "o.build:U1": '{"build":{"opt":"-O2"}}',
      "o.debug:U1": '{"debug":{"watches":["i"]}}',
      "o.props.ref:U1": '{"props":{"ref":"U1"}}',
      "o.props.a%3Ab:U1": '{"props":{"a:b":"c"}}',
      "o.firmware:U1": '{"props":{"firmware":"a.hex","firmwareData":"AA","firmwareBuild":"1"}}',
      "o.project:U1": '{"project":{}}',
      "o.project.a.c:U1": '{"project":{"a.c":{"path":"a.c","content":"A"}}}',
      "o.project.b.c:U1": '{"project":{"b.c":{"path":"b.c","content":"B"}}}',
      "w:w1": "{}",
      "w.a:w1": '{"a":{"x":0,"y":0}}',
      "w.b:w1": '{"b":{"x":24,"y":0}}',
      "w.z:w1": '{"z":0}',
      "w.color:w1": '{"color":"red"}',
      "s:U1:LED": '{"on":true}',
      "m:hdl:M1": "{}",
      "m.z:hdl:M1": '{"z":0}',
      "m.name:hdl:M1": '{"name":"adder"}',
      "m.files:hdl:M1": '{"files":{}}',
      "m.files.a.v:hdl:M1": '{"files":{"a.v":{"path":"a.v","content":"A"}}}',
      "m.top:hdl:M1": '{"top":"t"}',
      "m.generics:hdl:M1": '{"generics":{"N":"8"}}',
      "m.built:hdl:M1": '{"built":"1","builtFrom":"2"}',
      "b:B1": "{}",
      "b.z:B1": '{"z":0}',
      "b.name:B1": '{"name":"I2C1"}',
      "b.color:B1": '{"color":"#00f"}',
      "b.reads:B1": '{"protocol":"i2c","taps":{},"stack":"auto","options":{"cpol":0,"cpha":0,"spiBits":8,"lsbFirst":false,"csActiveHigh":false}}',
    })
    expect(join(cells)).toEqual(doc)
    expect(join(new Map([...cells].reverse())), "in whatever order they come").toEqual(doc)
  })

  it("a part someone else added is not deleted by an edit made before it was shown", async () => {
    const network = new Network()
    const a = new NewTab(network)
    await a.join(resistors("R1", "R2"))
    settle(network, [a])
    const b = new NewTab(network)
    await b.join()
    settle(network, [a, b])
    a.edit(adding("FROM-A"))
    network.settle()
    b.edit(moved("R2", 30))
    settle(network, [a, b])
    converged([a, b])
    expect(ids(a.shelf)).toEqual(["FROM-A", "R1", "R2"])
  })

  it("any order of edits, deletions and messages: every tab ends on one drawing with every edit in it", async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = randomFrom(seed)
      const network = new Network()
      const host = new NewTab(network)
      await host.join(resistors("R1", "R2", "R3", "R4", "R5"))
      settle(network, [host])
      const tabs = [host, new NewTab(network), new NewTab(network)]
      for (const t of tabs.slice(1)) await t.join()
      settle(network, tabs)
      const edits = [() => tabs[0].edit(without("R1")), () => tabs[1].edit(moved("R3", 90)), () => tabs[2].edit(adding("N")), () => tabs[1].edit(without("R2")), () => tabs[2].edit(moved("R5", 80))]
      while (edits.length) {
        shuffle(random, network, tabs, random.below(5))
        edits.splice(random.below(edits.length), 1)[0]()
      }
      settle(network, tabs)
      converged(tabs)
      expect(ids(host.shelf), `seed ${seed}`).toEqual(["N", "R3", "R4", "R5"])
      expect(host.shelf.objects.find((o) => o.id === "R3")!.x, `seed ${seed}`).toBe(90 * GRID)
      expect(host.shelf.objects.find((o) => o.id === "R5")!.x, `seed ${seed}`).toBe(80 * GRID)
    }
  })

  it.each([
    ["has come but is not shown yet", true],
    ["is still on its way", false],
  ])("a value set while another moves the part, when the value %s: both stay", async (_when, delivered) => {
    for (let i = 0; i < 20; i++) {
      const { network, a, b } = await pair(resistors("R1", "R2"))
      a.edit(valued("R1", "2k"))
      if (delivered) network.settle()
      b.edit(moved("R1", 30))
      settle(network, [a, b])
      converged([a, b])
      expect(objectIn(a.shelf, "R1")).toMatchObject({ x: 30 * GRID, props: { ref: "R1", value: "2k" } })
    }
  })

  it("three people change different things of the same part, wire, module and bus, in any order: every change stays", async () => {
    const wired: Schematic = {
      objects: [r1, { ...nano, project: [...code("setup"), ...code("tick", "tim.c")], debug: { watches: ["a"] } }],
      wires: [wire("w1", [0, 60], [20, 60])],
      parts: { "U1:LED": { on: false } },
      library: [{ id: "hdl:M1", name: "adder", files: code("entity") }],
      buses: [{ id: "B1", name: "I2C1", protocol: "i2c", taps: {}, stack: "auto", options: { cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false }, color: "#00f" }],
    }
    const module = (change: object) => (doc: Schematic): Schematic => ({ ...doc, library: doc.library!.map((m) => ({ ...m, ...change })) })
    const bus = (change: object) => (doc: Schematic): Schematic => ({ ...doc, buses: doc.buses!.map((b) => ({ ...b, ...change })) })
    const w1 = (change: object) => (doc: Schematic): Schematic => ({ ...doc, wires: doc.wires.map((w) => (w.id === "w1" ? { ...w, ...change } : w)) })
    const changes = [
      [valued("R1", "2k"), on("U1", (o) => ({ ...o, project: [...code("loop"), ...o.project!.filter((f) => f.path !== "main.c")] })), w1({ color: "red" }), module({ name: "half-adder" }), bus({ name: "I2C2" })],
      [moved("R1", 90), moved("U1", 50), w1({ b: at(24, 60) }), module({ files: code("architecture") }), bus({ color: "#0f0" })],
      [on("U1", (o) => ({ ...o, project: [...o.project!.filter((f) => f.path !== "tim.c"), ...code("timer", "tim.c")] })), on("R1", (o) => ({ ...o, rotation: 180 })), on("U1", (o) => ({ ...o, debug: { watches: ["b"] } })), on("U1", (o) => ({ ...o, props: { ...o.props, firmware: "a.hex", firmwareData: "AA" } })), on("R1", (o) => ({ ...o, props: { ...o.props, tolerance: "1%" } })), on("R1", (o) => ({ ...o, fieldAt: { ref: { x: 1, y: 2 } } })), (doc: Schematic): Schematic => ({ ...doc, parts: { ...doc.parts, "U1:LED": { on: true } } })],
    ]
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = randomFrom(seed)
      const { network, a, b } = await pair(wired)
      const c = new NewTab(network)
      await c.join()
      const tabs = [a, b, c]
      settle(network, tabs)
      const left = changes.map((list) => [...list])
      while (left.some((list) => list.length)) {
        shuffle(random, network, tabs, random.below(4))
        const i = random.pick([0, 1, 2].filter((n) => left[n].length))
        tabs[i].edit(left[i].shift()!)
      }
      settle(network, tabs)
      converged(tabs)
      const { objects, wires, parts, library, buses } = a.shelf
      expect(objects.find((o) => o.id === "R1"), `seed ${seed}`).toMatchObject({ x: 90 * GRID, rotation: 180, fieldAt: { ref: { x: 1, y: 2 } }, props: { ref: "R1", value: "2k", tolerance: "1%" } })
      expect(objects.find((o) => o.id === "U1"), `seed ${seed}`).toMatchObject({ x: 50 * GRID, project: [...code("loop"), ...code("timer", "tim.c")], debug: { watches: ["b"] }, props: { firmware: "a.hex", firmwareData: "AA" } })
      expect(wires, `seed ${seed}`).toEqual([{ ...wire("w1", [0, 60], [24, 60]), color: "red" }])
      expect(parts["U1:LED"], `seed ${seed}`).toEqual({ on: true })
      expect(library, `seed ${seed}`).toEqual([{ id: "hdl:M1", name: "half-adder", files: code("architecture") }])
      expect(buses, `seed ${seed}`).toMatchObject([{ name: "I2C2", color: "#0f0", protocol: "i2c" }])
    }
  })

  it("undo of a deletion shows what someone else added to the part meanwhile, in that tab too", async () => {
    const { network, a, b } = await pair(resistors("R1"))
    const before = objectIn(a.field.doc, "R1")!
    a.edit(without("R1"))
    b.edit(on("R1", (o) => ({ ...o, rotation: 90 })))
    settle(network, [a, b])
    for (const tab of [a, b]) expect(objectIn(tab.field.doc, "R1")).toBeUndefined()
    a.edit((doc) => ({ ...doc, objects: [...doc.objects, before] }))
    settle(network, [a, b])
    for (const tab of [a, b]) expect(objectIn(tab.field.doc, "R1")).toEqual({ ...before, rotation: 90 })
  })

  it("parts deleted, brought back by undo and changed by others at once are whole or gone, never half there", async () => {
    let whole = 0
    let gone = 0
    for (let seed = 1; seed <= 2 * SEEDS; seed++) {
      const random = randomFrom(seed)
      const { network, a, b } = await pair({ ...resistors("R1", "R2"), objects: [...resistors("R1", "R2").objects, { ...nano, project: code("setup") }] })
      const c = new NewTab(network)
      await c.join()
      const tabs = [a, b, c]
      settle(network, tabs)
      for (let step = 0; step < 14; step++) {
        shuffle(random, network, tabs, random.below(4))
        const tab = random.pick(tabs)
        const id = random.pick(["R1", "R2", "U1"])
        const it = objectIn(tab.field.doc, id)
        const before = tab.gone.get(id)
        if (!it && before) tab.edit((doc) => ({ ...doc, objects: [...doc.objects, before] }))
        else if (it)
          random.pick([
            () => (tab.gone.set(id, it), tab.edit(without(id))),
            () => tab.edit(moved(id, step)),
            () => tab.edit(valued(id, `${step}k`)),
            () => tab.edit(on(id, ({ rotation, ...o }) => (rotation ? o : { ...o, rotation: 90 }))),
            () => tab.edit(on(id, (o) => ({ ...o, def: o.def === "resistor" ? "capacitor" : o.def }))),
          ])()
      }
      settle(network, tabs)
      converged(tabs)
      for (const t of tabs) expect(t.said.filter((said) => !said.startsWith("crossed")), `seed ${seed}`).toEqual([])
      for (const id of ["R1", "R2", "U1"]) {
        const it = objectIn(a.shelf, id)
        if (!it) gone++
        else {
          whole++
          expect(it.props?.ref, `seed ${seed}`).toBe(id)
          if (id === "U1") expect(it.project, `seed ${seed}`).toEqual(code("setup"))
        }
      }
    }
    expect(whole).toBeGreaterThan(50)
    expect(gone).toBeGreaterThan(50)
  })

  it.each([
    ["a part that cannot be read", [["o:U9", "{}"], ["o.def:U9", "{"], ["o.at:U9", '{"x":0,"y":0}']]],
    ["no part at all", []],
    ["a part next to a bus and a module of a kind unknown here", [["b:B9", "{}"], ["b.reads:B9", '{"protocol":"lin","taps":{},"stack":"auto","options":{}}'], ["m:x", "{}"], ["m.name:x", '{"name":"later"}']]],
  ])("code, firmware and debugger settings that belong to %s stay through others' edits", async (_what, cells) => {
    const { network, a, b } = await pair(resistors("R1"))
    const kept = [...cells, ["o.project:U9", '{"project":[]}'], ["o.firmware:U9", '{"props":{"firmware":"a.hex"}}'], ["o.debug:U9", '{"debug":{}}'], ["s:U9:LED", '{"on":true}']]
    for (const [cell, raw] of kept) a.plant(cell, raw)
    settle(network, [a, b])
    b.edit(moved("R1", 30))
    b.edit(adding("X"))
    b.edit(without("X"))
    settle(network, [a, b])
    for (const [cell, raw] of kept) expect(a.cell(cell), cell).toBe(raw)
  })

  it("what a guest draws before the session's first change is on its field is in the room when it leaves (second review, 4)", async () => {
    const { network, a } = await pair(resistors("R1"))
    let arrives = () => {}
    const guest = new NewTab(network, nothing, (ids) => (ids.includes("arduino-nano") ? new Promise((resolve) => (arrives = resolve)) : null))
    await guest.join()
    a.edit((doc) => ({ ...doc, objects: [...doc.objects, nano] }))
    settle(network, [a, guest])
    guest.edit(adding("X"))
    settle(network, [a, guest])
    guest.session.leave()
    arrives()
    expect(ids(a.shelf)).toEqual(["R1", "U1", "X"])
    expect(ids(a.field.doc)).toEqual(["R1", "U1", "X"])
  })

  it("two people reorder different parts: both orders stay, as in the release (second review, 14)", async () => {
    const order = (...to: string[]) => (doc: Schematic): Schematic => ({ ...doc, objects: to.map((id) => objectIn(doc, id)!) })
    const { network, a, b } = await pair(resistors("A", "B", "C", "D"))
    a.edit(order("B", "A", "C", "D"))
    b.edit(order("A", "B", "D", "C"))
    settle(network, [a, b])
    converged([a, b])
    expect(a.field.doc.objects.map((o) => o.id)).toEqual(["B", "A", "D", "C"])
  })

  it("only what was reordered is written, however often it happens", async () => {
    const { network, a, b } = await pair(resistors("A", "B", "C", "D", "E"))
    const random = randomFrom(3)
    for (let i = 0; i < 300; i++) {
      const tab = random.pick([a, b])
      const before = split(tab.field.doc, cellsIn(tab.room))
      const moving = random.pick(tab.field.doc.objects)
      const rest = tab.field.doc.objects.filter((o) => o !== moving)
      const to = random.below(rest.length + 1)
      const next = [...rest.slice(0, to), moving, ...rest.slice(to)]
      tab.edit((doc) => ({ ...doc, objects: next }))
      const written = [...cellsIn(tab.room)].filter(([cell, raw]) => before.get(cell) !== raw)
      if (i < 40) expect(written.length, `reorder ${i}`).toBeLessThanOrEqual(1)
      settle(network, [a, b])
      converged([a, b])
      expect(a.field.doc.objects.map((o) => o.id), `reorder ${i}`).toEqual(next.map((o) => o.id))
    }
  })

  it("a wire deleted by one person does not come back when another reorders the wires", async () => {
    const wired: Schematic = { objects: [], wires: [wire("w1", [0, 0], [4, 0]), wire("w2", [0, 4], [4, 4]), wire("w3", [0, 8], [4, 8])], parts: {} }
    for (let i = 0; i < 10; i++) {
      const { network, a, b } = await pair(wired)
      a.edit((doc) => ({ ...doc, wires: [...doc.wires].reverse() }))
      b.edit((doc) => ({ ...doc, wires: doc.wires.filter((w) => w.id !== "w1") }))
      settle(network, [a, b])
      converged([a, b])
      expect(a.field.doc.wires.map((w) => w.id)).toEqual(["w3", "w2"])
    }
  })

  it("two files of one module and the two labels of one part are changed apart (second review, 11)", async () => {
    const labelled = { ...resistors("R1"), library: [{ id: "hdl:M1", name: "adder", files: [...code("a", "a.v"), ...code("b", "b.v")] }] }
    const file = (path: string, content: string) => (doc: Schematic): Schematic => ({ ...doc, library: doc.library!.map((m) => ({ ...m, files: m.files.map((f) => (f.path === path ? { path, content } : f)) })) })
    const label = (key: "ref" | "value", x: number) => on("R1", (o) => ({ ...o, fieldAt: { ...o.fieldAt, [key]: { x, y: 1 } } }))
    for (let i = 0; i < 10; i++) {
      const { network, a, b } = await pair(labelled)
      a.edit(file("a.v", "a2"))
      b.edit(file("b.v", "b2"))
      a.edit(label("ref", 3))
      b.edit(label("value", 5))
      settle(network, [a, b])
      converged([a, b])
      expect(a.shelf.library![0].files).toEqual([...code("a2", "a.v"), ...code("b2", "b.v")])
      expect(objectIn(a.shelf, "R1")!.fieldAt).toEqual({ ref: { x: 3, y: 1 }, value: { x: 5, y: 1 } })
    }
  })

  it("tabs that draw the same wires differently do not rewrite each other's (second review, 6)", async () => {
    const network = new Network()
    const c1: PlacedObject = { ...part("C1", "capacitor", 10, 10), rotation: 90 }
    const pin = pinPoint(c1, pinsOf([c1])[0].key.split(":")[1], GRID)!
    const [x, y] = [pin.x / GRID, pin.y / GRID]
    const drawn: Schematic = { objects: [c1], wires: [wire("w1", [x - 5, y], [x, y]), wire("w2", [x, y], [x + 5, y])], parts: {} }
    const host = new NewTab(network)
    await host.join(drawn)
    settle(network, [host])
    const guest = new TabWithout(network)
    await guest.join()
    settle(network, [host, guest])
    let updates = 0
    network.server.on("update", () => updates++)
    host.edit(adding("X"))
    settle(network, [host, guest])
    expect(updates, "the host's own edit only").toBe(1)
    guest.edit(adding("Y"))
    settle(network, [host, guest])
    expect(updates, "and the guest's").toBe(2)
    expect(host.field.doc.wires, "the host still sees both wires meet the pin").toHaveLength(2)
    expect(ids(host.field.doc)).toEqual(["C1", "X", "Y"])
    expect(ids(guest.field.doc)).toEqual(["C1", "X", "Y"])
  })

  it("undo of a module edit keeps a peer's new module in both tabs and the room", async () => {
    const first = { id: "hdl:M1", name: "first", files: code("x", "first.v") }
    const changed = { ...first, files: code("y", "first.v") }
    const second = { id: "hdl:M2", name: "second", files: code("z", "second.v") }
    const { network, a, b } = await pair({ ...nothing, library: [first] })
    a.edit((doc) => ({ ...doc, library: [changed] }), moduleEdit(first, changed, 1)!)
    settle(network, [a, b])
    b.edit((doc) => ({ ...doc, library: [...doc.library!, second] }), moduleEdit(undefined, second, 2)!)
    settle(network, [a, b])
    expect(a.field.doc.library).toEqual([changed, second])
    a.undo()
    settle(network, [a, b])
    for (const doc of [a.field.doc, b.field.doc, b.shelf]) expect(doc.library).toEqual([first, second])
  })

  it("undo takes back one's own change and leaves what others did since (second review, 3)", async () => {
    const { network, a, b } = await pair({ ...resistors("R1"), objects: [...resistors("R1").objects, { ...nano, project: code("old") }] })
    a.edit(moved("R1", 30))
    settle(network, [a, b])
    b.edit(adding("FROM-B"))
    b.edit(valued("R1", "47k"))
    settle(network, [a, b])
    a.undo()
    settle(network, [a, b])
    converged([a, b])
    expect(ids(b.field.doc)).toEqual(["FROM-B", "R1", "U1"])
    expect(objectIn(b.field.doc, "R1")).toMatchObject({ x: 0, props: { value: "47k" } })
    a.redo()
    settle(network, [a, b])
    converged([a, b])
    expect(ids(b.field.doc)).toEqual(["FROM-B", "R1", "U1"])
    expect(objectIn(b.field.doc, "R1")).toMatchObject({ x: 30 * GRID, props: { value: "47k" } })
  })

  it("undo of a deletion brings the part back with the code someone else gave it meanwhile, if that reached the room", async () => {
    let reached = 0
    for (let i = 0; i < 20; i++) {
      const { network, a, b } = await pair({ ...resistors("R1"), objects: [{ ...nano, project: code("old") }] })
      a.edit(without("U1"))
      b.edit(on("U1", (o) => ({ ...o, project: code("new") })))
      settle(network, [a, b])
      expect(objectIn(b.field.doc, "U1")).toBeUndefined()
      const kept = a.cell("o.project.main.c:U1") !== undefined
      if (kept) reached++
      a.undo()
      settle(network, [a, b])
      converged([a, b])
      expect(objectIn(b.field.doc, "U1")!.project).toEqual(code(kept ? "new" : "old"))
    }
    expect(reached).toBeGreaterThan(0)
  })

  it("two undos and two redos in a row leave alone what others did before them", async () => {
    const { network, a, b } = await pair(resistors("MINE", "THEIRS"))
    const backAndForth = [() => a.undo(), () => a.undo(), () => a.redo(), () => a.redo()]
    a.edit(moved("MINE", 1))
    a.edit(moved("MINE", 2))
    for (const [i, first] of [0, 2].entries()) {
      b.edit(adding(`B${i}`))
      b.edit(valued("THEIRS", `${i}k`))
      settle(network, [a, b])
      for (const step of backAndForth.slice(first, first + 2)) {
        step()
        settle(network, [a, b])
        expect(ids(b.field.doc)).toEqual(["MINE", "THEIRS", ...Array.from({ length: i + 1 }, (_, made) => `B${made}`)].sort())
        expect(objectIn(b.field.doc, "THEIRS")!.props!.value).toBe(`${i}k`)
      }
    }
    for (const tab of [a, b]) expect(objectIn(tab.field.doc, "MINE")!.x).toBe(2 * GRID)
  })

  it("undo and redo, any number of steps among others' changes, never touch what others made", async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = randomFrom(seed)
      const { network, a, b } = await pair(resistors("MINE", "THEIRS"))
      let made = 0
      let value = ""
      for (let step = 0; step < 16; step++) {
        shuffle(random, network, [a, b], random.below(6))
        random.pick([
          () => a.edit(moved("MINE", step + 1)),
          () => a.undo(),
          () => a.undo(),
          () => a.redo(),
          () => b.edit(adding(`B${made++}`)),
          () => b.edit(valued("THEIRS", (value = `${step}k`))),
        ])()
      }
      settle(network, [a, b])
      converged([a, b])
      expect(ids(a.shelf), `seed ${seed}`).toEqual([...Array.from({ length: made }, (_, i) => `B${i}`), "MINE", "THEIRS"].sort())
      expect(objectIn(a.shelf, "THEIRS")!.props!.value ?? "", `seed ${seed}`).toBe(value)
    }
  })

  it("a host whose project gave way to the session's drawing cannot undo its own project into the session", async () => {
    const { network } = await pair(resistors("ROOM"))
    const host = new NewTab(network)
    host.edit(adding("PRIVATE"))
    host.edit(adding("PRIVATE-2"))
    await host.join(host.field.doc)
    settle(network, [host])
    host.undo()
    settle(network, [host])
    expect(ids(host.shelf)).toEqual(["ROOM"])
  })

  const [left, right] = [part("L", "resistor", 0, 0), part("R", "resistor", 30, 0)]
  const pinsAt = (o: PlacedObject) => pinsOf([o]).map((p) => p.at)
  const wiredPair: Schematic = { objects: [left, right], wires: [{ id: "w1", a: pinsAt(left)[1], b: pinsAt(right)[0] }], parts: {} }
  const dragged = (id: string, dx: number, dy: number) => (doc: Schematic) => new PartDrag(doc, undefined, { objects: new Set([id]) }).landed(dx * GRID, dy * GRID).doc
  const meets = (doc: Schematic) => netsIn(doc.wires, pinsOf(doc.objects)).some(({ pins }) => pins.some((p) => p.startsWith("L:")) && pins.some((p) => p.startsWith("R:")))

  it("two people drag the two ends of one wire at once: it stays connected at both (second review, 5)", async () => {
    for (let i = 0; i < 10; i++) {
      const { network, a, b } = await pair(wiredPair)
      a.edit(dragged("L", -2, 0))
      b.edit(dragged("R", 2, 0))
      expect([a, b].map((t) => meets(t.field.doc))).toEqual([true, true])
      settle(network, [a, b])
      converged([a, b])
      expect(meets(a.field.doc)).toBe(true)
      expect([...a.said, ...b.said]).toEqual([])
    }
  })

  it("dragged any way at once, the wire holds or somebody is told", async () => {
    const seen = { held: 0, told: 0 }
    for (let seed = 1; seed <= SEEDS; seed++) {
      const random = randomFrom(seed)
      const { network, a, b } = await pair(wiredPair)
      const by = () => random.below(13) - 6
      a.edit(dragged("L", by(), by()))
      b.edit(dragged("R", by(), by()))
      if (!meets(a.field.doc) || !meets(b.field.doc)) continue
      shuffle(random, network, [a, b], random.below(8))
      settle(network, [a, b])
      converged([a, b])
      const told = [...a.said, ...b.said]
      if (meets(a.field.doc)) seen.held++
      else {
        expect(told, `seed ${seed}`).toEqual(["crossed L R"])
        seen.told++
      }
    }
    expect(seen.held).toBeGreaterThan(0)
    expect(seen.told).toBeGreaterThan(0)
  })

  it("nobody is told of a wire that one person deleted while another moved something else, or of changes made in turn", async () => {
    const { network, a, b } = await pair({ ...wiredPair, objects: [...wiredPair.objects, part("X", "resistor", 0, 30)] })
    a.edit((doc) => ({ ...doc, wires: [] }))
    b.edit(dragged("X", 3, 3))
    settle(network, [a, b])
    expect(meets(a.field.doc)).toBe(false)
    a.undo()
    settle(network, [a, b])
    b.edit(dragged("R", 3, 0))
    settle(network, [a, b])
    a.edit((doc) => ({ ...doc, wires: [] }))
    settle(network, [a, b])
    expect([...a.said, ...b.said]).toEqual([])
  })

  it("somebody is told when two moves put two nets on each other", async () => {
    const { network, a, b } = await pair({ objects: [left, part("X", "resistor", 0, 30)], wires: [], parts: {} })
    a.edit(moved("L", 60))
    b.edit(on("X", (o) => ({ ...o, x: 60 * GRID, y: left.y })))
    settle(network, [a, b])
    expect([...a.said, ...b.said]).toEqual(["crossed L X"])
  })

  const corner = (id: string, x: number, y: number) => part(id, "resistor", x, y)
  const square: Schematic = (() => {
    const objects = [corner("A", 0, 0), corner("C", 20, 0), corner("B", 20, 20), corner("D", 0, 20)]
    const [a, c, b, d] = [pinsAt(objects[0])[1], pinsAt(objects[1])[0], pinsAt(objects[2])[0], pinsAt(objects[3])[1]]
    return { objects, wires: [{ id: "ac", a, b: c }, { id: "cb", a: c, b }, { id: "bd", a: b, b: d }, { id: "da", a: d, b: a }], parts: {} }
  })()
  const cut = (...gone: string[]) => (doc: Schematic): Schematic => ({ ...doc, wires: doc.wires.filter((w) => !gone.includes(w.id)) })

  it("somebody is told when each of two people cut a different way round, and what both still had connected came apart", async () => {
    const { network, a, b } = await pair(square)
    a.edit(cut("cb", "bd"))
    b.edit(cut("ac", "da"))
    settle(network, [a, b])
    converged([a, b])
    expect(a.shelf.wires).toEqual([])
    expect([...a.said, ...b.said]).toEqual(["crossed C D"])
  })

  it("nobody is told when each of two people cut a different part off", async () => {
    const { network, a, b } = await pair(cut("da")(square))
    a.edit(cut("ac"))
    b.edit(cut("bd"))
    settle(network, [a, b])
    converged([a, b])
    expect(a.shelf.wires.map((w) => w.id)).toEqual(["cb"])
    expect([...a.said, ...b.said]).toEqual([])
  })

  const watched = (id: string): SavedBus => ({ id, name: id, protocol: "i2c", taps: {}, stack: "auto", options: { cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false }, color: "#00f" })
  const watching = (id: string) => (doc: Schematic): Schematic => ({ ...doc, buses: [...(doc.buses ?? []), watched(id)] })
  const busesIn = (tab: NewTab) => [...cellsIn(tab.room).keys()].filter((cell) => cell.startsWith("b:")).length

  it("a bus over the most a tab shows stays in the room through others' edits, and is shown once there is room for it", async () => {
    const buses = Array.from({ length: MAX_BUSES - 1 }, (_, i) => watched(`B${i}`))
    const { network, a, b } = await pair({ ...resistors("R1"), buses })
    a.edit(watching("FROM-A"))
    b.edit(watching("FROM-B"))
    settle(network, [a, b])
    expect(busesIn(a)).toBe(MAX_BUSES + 1)
    a.edit(valued("R1", "47k"))
    b.edit(moved("R1", 30))
    settle(network, [a, b])
    expect(busesIn(a)).toBe(MAX_BUSES + 1)
    for (const tab of [a, b]) expect(tab.field.doc.buses).toHaveLength(MAX_BUSES)
    a.edit((doc) => ({ ...doc, buses: doc.buses!.filter((bus) => bus.id !== "B3") }))
    settle(network, [a, b])
    converged([a, b])
    expect(a.field.doc.buses!.map((bus) => bus.id).sort()).toEqual([...buses.map((bus) => bus.id).filter((id) => id !== "B3"), "FROM-A", "FROM-B"].sort())
    expect([...a.said, ...b.said]).toEqual([])
  })

  it("what others attached to a deleted part goes when the room is opened by one person, and nothing else does (second review, 13)", async () => {
    const { network, a, b } = await pair({ ...resistors("R1"), objects: [...resistors("R1").objects, nano] })
    a.edit(without("U1"))
    b.edit(on("U1", (o) => ({ ...o, project: code("late") })))
    settle(network, [a, b])
    const strange: [string, string][] = [["o:U9", "{}"], ["o.def:U9", "{"], ["b:B9", "{}"], ["b.reads:B9", '{"protocol":"lin"}'], ["s:U7:LED", '{"on":true}'], ["q:later", "{}"], ["q.kind:later-still", "{}"]]
    for (const [cell, raw] of strange) a.plant(cell, raw)
    settle(network, [a, b])
    const cells = () => [...cellsIn(a.room).keys()]
    expect(cells().filter((cell) => cell.endsWith(":U1"))).toEqual(["o.project:U1", "o.project.main.c:U1"])
    a.session.tidy()
    settle(network, [a, b])
    expect(cells().filter((cell) => cell.endsWith(":U1"))).toEqual([])
    for (const [cell, raw] of strange) expect(b.cell(cell), cell).toBe(raw)
    expect(ids(b.field.doc)).toEqual(["R1"])
  })

  it("the wires of the tests meet their pins", () => {
    expect(pinPoint(r1, "1", GRID)).toEqual(at(16, 16))
    const room = new NewTab(new Network()).room
    pushTo(room, resistors("R1"))
    expect(formatIn(room.ydoc)).toBe(String(SCHEMATIC_VERSION))
  })
})
