/** @module-tag slow */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { formerPart, formerPads, VERSION_5_PARTS } from "@/schematic/former-boards"
import { GRID, objectRect } from "@/schematic/geometry"
import { SCHEMATIC_VERSION, upgraded } from "@/schematic/migrate"
import { underFormerParts } from "@/schematic/migrate-boards"
import { pinsOf } from "@/schematic/pin-index"
import { contactCheck, placementCheck } from "@/schematic/placement"
import { getDef, partInitial } from "@/schematic/registry"
import type { PlacedObject, Rotation, Schematic } from "@/schematic/types"
import { connectPins } from "@/schematic/wire-edits"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import { passesInside, seededIds, type WireSegment } from "@/schematic/wires/segment"
import { SimLoop } from "@/sim/loop"
import { randomised } from "../lib/randomised"

type Saved = { width: number; height: number; pins: Record<string, [number, number, string]>; parts: Record<string, [number, number]> }
const saved: Record<string, Saved> = JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", "before-the-layouts", "boards.json"), "utf8"))
const ids = Object.keys(VERSION_5_PARTS).filter((id) => VERSION_5_PARTS[id].pads)
const modules = ids.filter((id) => !(id in saved))
const turns = ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ rotation, mirror })))
const nets = (doc: Pick<Schematic, "objects" | "wires">) => pinPartition(wireNets(doc.wires, pinsOf(doc.objects))).map((n) => [...n].sort().join(" ")).sort()

function covered(doc: Pick<Schematic, "objects" | "wires">): string[] {
  const view = wireNets(doc.wires, pinsOf(doc.objects))
  const joined = pinsOf(doc.objects).filter((p) => view.pinsOf(view.netOfPin(p.key) ?? "").length > 1)
  return doc.wires.flatMap((w) => joined.filter((p) => passesInside(w, p.at) && view.netOfPin(p.key) !== view.netOfSegment(w.id)).map((p) => `${p.key} under ${w.id}`))
}

function wiredUp(id: string, turn: { rotation: Rotation; mirror: boolean }, seed: number, wires: number): Schematic {
  const random = randomised(seed)
  const board: PlacedObject = { id: "U1", def: id, x: 40 * GRID, y: 40 * GRID, rotation: turn.rotation, ...(turn.mirror && { mirror: true }), props: { ref: "U1" } }
  const loads = Array.from({ length: wires }, (_, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: (i % 2 ? 130 : 5) * GRID, y: (30 + 4 * i) * GRID, props: { ref: `R${i}` } }))
  return underFormerParts([board], () => {
    let doc: Schematic = { objects: [board, ...loads], wires: [], parts: {} }
    const newId = seededIds(["seed", String(seed)], new Set())
    const pads = getDef(id)!.pins.filter((p) => p.kind !== "nc")
    for (const load of loads) doc = connectPins(doc, { object: "U1", pin: pads[Math.floor(random() * pads.length)].id }, { object: load.id, pin: "1" }, [], undefined, newId)
    const [a, b] = [0, 0].map(() => pads[Math.floor(random() * pads.length)].id)
    return connectPins(doc, { object: "U1", pin: a }, { object: "U1", pin: b }, [], undefined, newId)
  })
}

function crowded(id: string, turn: { rotation: Rotation; mirror: boolean }): { doc: Schematic; clear: string[] } {
  const board: PlacedObject = { id: "U1", def: id, x: 60 * GRID, y: 60 * GRID, rotation: turn.rotation, ...(turn.mirror && { mirror: true }), props: { ref: "U1" } }
  return underFormerParts([board], () => {
    const random = randomised(turn.rotation + 17)
    const box = objectRect(board, GRID)
    const spots = [0, 1, 2, 3].flatMap((side) => [0.1, 0.35, 0.6, 0.85].map((along) => ({ side, along })))
    const objects: PlacedObject[] = [board]
    spots.forEach(({ side, along }, i) => {
      const part: PlacedObject = { id: `R${i}`, def: "resistor", x: 0, y: 0, props: { ref: `R${i}` } }
      const own = objectRect(part, GRID)
      const gap = GRID * (1 + (i % 2))
      const x = side < 2 ? box.x + box.w * along : side === 2 ? box.x - gap - own.w : box.x + box.w + gap
      const y = side > 1 ? box.y + box.h * along : side === 0 ? box.y - gap - own.h : box.y + box.h + gap
      const placed = { ...part, x: Math.round((x - own.x) / GRID) * GRID, y: Math.round((y - own.y) / GRID) * GRID }
      const scene = { objects, routes: [], grid: GRID }
      if (!placementCheck(scene, [placed])(0, 0) && !contactCheck(scene, [placed])(0, 0)) objects.push(placed)
    })
    let doc: Schematic = { objects, wires: [], parts: {} }
    const newId = seededIds(["crowd", id], new Set())
    const pads = getDef(id)!.pins.filter((p) => p.kind !== "nc")
    for (const o of objects.slice(1)) doc = connectPins(doc, { object: "U1", pin: pads[Math.floor(random() * pads.length)].id }, { object: o.id, pin: "1" }, [], undefined, newId)
    return { doc, clear: objects.slice(1).map((o) => o.id) }
  })
}

describe("the boards as version 5 drew them", () => {
  it("keep the size and the place of every pin and part that version 5 had", () => {
    for (const id of Object.keys(saved)) {
      const former = formerPart(getDef(id)!)!
      expect.soft([former.width, former.height], id).toEqual([saved[id].width, saved[id].height])
      expect.soft(Object.fromEntries([...formerPads(id)].map(([pin, at]) => [pin, [at.x, at.y]])), id).toEqual(Object.fromEntries(Object.entries(saved[id].pins).map(([pin, [x, y]]) => [pin, [x, y]])))
      expect.soft(Object.fromEntries(former.pins.map((p) => [p.id, [p.x, p.y, p.side]])), id).toEqual(saved[id].pins)
      expect.soft(Object.fromEntries(former.parts.map((p) => [p.id, [p.x, p.y]])), id).toEqual(saved[id].parts)
    }
  })

  it("are kept for every board, and the version moved with the geometry", () => {
    expect(ids).toEqual(expect.arrayContaining(Object.keys(saved)))
    expect(SCHEMATIC_VERSION).toBe(6)
  })
})

/** A turn for each in the list, all of them used over the list: every turn with every board would check the same thing eight times. */
const turnOf = (list: readonly string[], id: string, after = 0) => turns[(list.indexOf(id) + after) % turns.length]

describe("a version 5 document opens on the boards laid out anew", () => {
  it.each(ids)("%s keeps the nets of random wiring, and moves off the parts standing close", (id) => {
    const turn = turnOf(ids, id)
    for (const seed of [1, 2, 3]) {
      const doc = wiredUp(id, turn, seed * 7919 + turn.rotation, 10)
      const before = underFormerParts(doc.objects, () => nets(doc))
      expect(before.length, "the wiring under test").toBeGreaterThan(Math.min(4, getDef(id)!.pins.length / 3))
      const { doc: after, notes } = upgraded({ ...doc, version: 5 } as Schematic)
      expect.soft(notes, `seed ${seed}`).toEqual([])
      expect.soft(nets(after), `seed ${seed}`).toEqual(before)
      expect.soft(covered(after), `seed ${seed}: a wire over another net's contact`).toEqual([])
    }
    const { doc, clear } = crowded(id, turn)
    expect(clear.length, "parts that stood clear").toBeGreaterThan(8)
    const { doc: after, notes } = upgraded({ ...doc, version: 5 } as Schematic)
    expect.soft(nets(after), "among parts").toEqual(underFormerParts(doc.objects, () => nets(doc)))
    const board = after.objects.find((o) => o.id === "U1")!
    const under = after.objects.filter((o) => clear.includes(o.id) && placementCheck({ objects: [board], routes: [], grid: GRID }, [o])(0, 0)).map((o) => o.id)
    expect.soft(under, "parts the board covers").toEqual([])
    const stood = new Map(doc.objects.map((o) => [o.id, o]))
    const moved = after.objects.filter((o) => o.id !== "U1" && (o.x !== stood.get(o.id)!.x || o.y !== stood.get(o.id)!.y))
    expect.soft(notes, moved.length ? "one note when a part moved" : "no note when nothing moved").toHaveLength(moved.length ? 1 : 0)
    for (const o of moved) expect.soft(notes[0], `${o.id}`).toContain(o.id)
  })

  it("a wire left hanging in the saved drawing stays as it was drawn, on a contact or on none", () => {
    const u: PlacedObject = { id: "U1", def: "arduino-nano", x: 40 * GRID, y: 40 * GRID, props: { ref: "U1" } }
    const anchor = underFormerParts([u], () => pinsOf([u]).find((p) => p.key === "U1:J2-1")!.at)
    const wires: WireSegment[] = [
      { id: "free", a: { x: 5 * GRID, y: 5 * GRID }, b: { x: 9 * GRID, y: 5 * GRID } },
      { id: "from-a-contact", a: anchor, b: { x: anchor.x - 6 * GRID, y: anchor.y } },
    ]
    const { doc, notes } = upgraded({ objects: [u], wires, parts: {}, version: 5 } as Schematic)
    expect(notes).toEqual([])
    const ends = (w: Pick<WireSegment, "a" | "b">) => [w.a, w.b].map((p) => `${p.x},${p.y}`).sort().join(" ")
    expect(doc.wires.map(ends).sort()).toEqual(wires.map(ends).sort())
  })

  it("an LCD docked on P15 moves with the connector and is named in the notes, at every turn", () => {
    for (const { rotation, mirror } of turns) {
      const u: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, rotation, ...(mirror && { mirror: true }) }
      const lcd: PlacedObject = { id: "LCD", def: "lcd7-f", x: 0, y: 0, rotation, ...(mirror && { mirror: true }) }
      const objects = underFormerParts([u], () => {
        const at = new Map(pinsOf([u, lcd]).map((p) => [p.key, p.at]))
        return [u, { ...lcd, x: at.get("U1:P15-1")!.x - at.get("LCD:1")!.x, y: at.get("U1:P15-1")!.y - at.get("LCD:1")!.y }]
      })
      const before = underFormerParts(objects, () => nets({ objects, wires: [] }))
      expect.soft(before, `${rotation}° ${mirror}`).toHaveLength(40)
      const { doc, notes } = upgraded({ objects, wires: [], parts: {}, version: 5 } as Schematic)
      const placeOfLcd = (among: readonly PlacedObject[]) => among.filter((o) => o.id === "LCD").map(({ x, y }) => ({ x, y }))
      expect.soft(placeOfLcd(doc.objects), `${rotation}° ${mirror}`).not.toEqual(placeOfLcd(objects))
      expect.soft(notes, `${rotation}° ${mirror}`).toEqual(["7inch LCD (F) moved too, to stay in contact: 7inch LCD (F) and Open746I-C are drawn larger now."])
      expect.soft(nets(doc), `${rotation}° ${mirror}`).toEqual(before)
    }
  })

  it("two parts touching each other move away from the board together", () => {
    const u: PlacedObject = { id: "U1", def: "arduino-nano", x: 40 * GRID, y: 40 * GRID, props: { ref: "U1" } }
    const top = underFormerParts([u], () => Math.min(...pinsOf([u]).map((p) => p.at.y)))
    const beside = (id: string, x: number): PlacedObject => ({ id, def: "resistor", x, y: 0, props: { ref: id } })
    const [first, second] = [beside("R1", u.x), beside("R2", u.x)]
    const pins = pinsOf([first])
    const pitch = Math.abs(pins[1].at.x - pins[0].at.x)
    const rows = Array.from({ length: 9 }, (_, i) => {
      const y = top + (i - 8) * GRID
      const pair = [first, { ...second, x: second.x + pitch }].map((o) => ({ ...o, y: o.y + y - pins[0].at.y }))
      const objects = [u, ...pair]
      const stoodClear = underFormerParts(objects, () => !placementCheck({ objects: [u], routes: [], grid: GRID }, pair)(0, 0))
      return { y, pair, objects, stoodClear, before: underFormerParts(objects, () => nets({ objects, wires: [] })) }
    }).filter(({ stoodClear, before }) => stoodClear && before.length === 1)
    expect(rows.length, "rows where the pair stood clear").toBeGreaterThan(0)
    let tried = 0
    for (const { y, pair, objects, before } of rows) {
      const { doc } = upgraded({ objects, wires: [], parts: {}, version: 5 } as Schematic)
      const [a, b] = pair.map((o) => doc.objects.find((now) => now.id === o.id)!)
      if (a.y !== pair[0].y || a.x !== pair[0].x) tried++
      expect.soft([a.x - pair[0].x, a.y - pair[0].y], `at ${y / GRID}`).toEqual([b.x - pair[1].x, b.y - pair[1].y])
      expect.soft(nets(doc), `at ${y / GRID}`).toEqual(before)
    }
    expect(tried, "positions the board now takes").toBeGreaterThan(0)
  })

  it("two caps saved on one JMP5 post both stay on, and a note says the real board holds one there", () => {
    const u: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, props: { ref: "U1" } }
    const saved = { objects: [u], wires: [], parts: { "U1:JMP5_A5_PB8": { on: true } }, version: 5 } as Schematic
    const { doc, notes, rewired } = upgraded(saved)
    expect(doc.parts).toEqual(saved.parts)
    expect(partInitial(getDef(u.def)!, "JMP5_A5")).toEqual({ on: true })
    expect(notes).toEqual(["U1: JMP5_A5_PB8 and JMP5_A5 are all on, as they were saved, but on the real board they share a post and a post holds one cap. Leave one of them on to match the board."])
    expect(rewired).toEqual([])
  })

  it("no link is said to share a post with itself, with every link of a board on or off", () => {
    for (const def of Object.keys(VERSION_5_PARTS))
      for (const on of [true, false]) {
        const u: PlacedObject = { id: "U1", def, x: 0, y: 0, props: { ref: "U1" } }
        const parts = Object.fromEntries(getDef(def)!.parts.map((part) => [`U1:${part.id}`, { on }]))
        const named = upgraded({ objects: [u], wires: [], parts, version: 5 } as Schematic).notes.flatMap((note) => note.match(/^U1: (.+) are all on/)?.[1].split(/, | and /) ?? [])
        expect.soft(new Set(named).size, `${def}, ${on}`).toBe(named.length)
      }
  })
})

describe("a part that only grew round pins in the same order", () => {
  const spread = (pins: readonly { id: string; x: number; y: number }[]) => pins.map((p) => `${p.id} ${p.x - pins[0].x},${p.y - pins[0].y}`).join(" ")
  const grown = Object.keys(VERSION_5_PARTS).filter((id) => getDef(id) && spread(formerPart(getDef(id)!)!.pins) === spread(getDef(id)!.pins))

  it("keeps every pin where it was on the field, at every turn", () => {
    expect(grown).toEqual(expect.arrayContaining(["lcd-1602", "lcd-1602-i2c"]))
    for (const id of grown) for (const turn of turns) {
      const part: PlacedObject = { id: "U1", def: id, x: 54 * GRID, y: 37 * GRID, ...turn, props: { ref: "U1" } }
      const saved = { version: 5, objects: [part], wires: [], parts: {} } as Schematic
      const places = (objects: readonly PlacedObject[]) => pinsOf(objects).map((p) => [p.key, p.at.x, p.at.y])
      const made = upgraded(structuredClone(saved))
      expect.soft(places(made.doc.objects), `${id} ${JSON.stringify(turn)}`).toEqual(underFormerParts([part], () => places([part])))
      expect.soft(made.notes, `${id} ${JSON.stringify(turn)}`).toEqual([])
    }
  })
})

describe("a module whose pins moved", () => {
  const moduleAt = (id: string, { rotation, mirror }: (typeof turns)[number]): PlacedObject => ({ id: "U1", def: id, x: 40 * GRID, y: 40 * GRID, rotation, ...(mirror && { mirror: true }), props: { ref: "U1" } })
  const opened = (doc: Schematic) => ({ before: underFormerParts(doc.objects, () => nets(doc)), ...upgraded({ ...doc, version: 5 } as Schematic) })
  const wiredThrough = (objects: PlacedObject[], pins: readonly string[]) => {
    const loads = pins.map((_, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: (i % 2 ? 160 : -60) * GRID, y: (30 + 3 * i) * GRID, props: { ref: `R${i}` } }))
    const newId = seededIds(["module"], new Set())
    return pins.reduce((doc, pin, i) => connectPins(doc, { object: "U1", pin }, { object: `R${i}`, pin: "1" }, [], undefined, newId), { objects: [...objects, ...loads], wires: [], parts: {} } as Schematic)
  }

  /** The module over the host where most of its pins meet a socket, with every second pin wired as well. */
  const pluggedInto = (host: string, u: PlacedObject) => {
    return underFormerParts([u, { ...u, def: host }], () => {
      const under: PlacedObject = { id: "U2", def: host, x: 0, y: 0, props: { ref: "U2" } }
      const [plugs, sockets] = [pinsOf([u]), pinsOf([under])]
      const held = new Set(sockets.map((p) => `${p.at.x},${p.at.y}`))
      const ways = sockets.flatMap((socket) => plugs.map((plug) => ({ x: plug.at.x - socket.at.x, y: plug.at.y - socket.at.y })))
      const inContact = (by: { x: number; y: number }) => plugs.filter((plug) => held.has(`${plug.at.x - by.x},${plug.at.y - by.y}`)).length
      const deepest = ways.reduce((best, way) => (inContact(way) > inContact(best) ? way : best))
      return wiredThrough([u, { ...under, ...deepest }], getDef(u.def)!.pins.flatMap((p, i) => (i % 2 ? [p.id] : [])))
    })
  }

  it.each(modules)("%s keeps every connection and gains none, wired, with parts on its pins and plugged in", (id) => {
    const pins = getDef(id)!.pins.map((p) => p.id)
    const wired = moduleAt(id, turnOf(modules, id))
    const alone = opened(underFormerParts([wired], () => wiredThrough([wired], pins)))
    expect(alone.before, "every pin wired").toHaveLength(pins.length)
    expect.soft(nets(alone.doc), "every pin wired").toEqual(alone.before)
    expect.soft(covered(alone.doc), "every pin wired").toEqual([])
    expect.soft([alone.notes, alone.rewired, alone.setOut], "every pin wired").toEqual([[], [], []])

    const under = moduleAt(id, turnOf(modules, id, 1))
    const own = pinsOf([{ id: "R", def: "resistor", x: 0, y: 0 }])[0].at
    const standing = underFormerParts([under], () => pinsOf([under])).filter((_, i) => i % 2 === 0).map(({ at }, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: at.x - own.x, y: at.y - own.y, props: { ref: `R${i}` } }))
    const stoodOn = opened({ objects: [under, ...standing], wires: [], parts: {} })
    expect(stoodOn.before.length, "a resistor on every second pin").toBeGreaterThan(0)
    expect.soft(nets(stoodOn.doc), "a resistor on every second pin").toEqual(stoodOn.before)
    expect.soft([stoodOn.rewired, stoodOn.setOut], "a resistor on every second pin").toEqual([[], []])

    for (const [k, host] of ["arduino-nano", "open746i-c", "hc595"].entries()) {
      const plugged = opened(pluggedInto(host, moduleAt(id, turnOf(modules, id, k))))
      expect(plugged.before.length, `plugged into ${host}`).toBeGreaterThan(1)
      expect.soft(nets(plugged.doc), `plugged into ${host}`).toEqual(plugged.before)
      expect.soft([plugged.rewired, plugged.setOut], `plugged into ${host}`).toEqual([[], []])
    }
  })
})

describe("the CH341A adapter, whose header became two columns", () => {
  const ADAPTER = "usb-i2c-spi-ch341a"
  const adapterAt = (turn: (typeof turns)[number], x: number, y: number): PlacedObject => ({ id: "U1", def: ADAPTER, x, y, rotation: turn.rotation, ...(turn.mirror && { mirror: true }), props: { ref: "U1" } })
  const opened = (doc: Schematic) => ({ before: underFormerParts(doc.objects, () => nets(doc)), ...upgraded({ ...doc, version: 5 } as Schematic) })
  it("plugged into a board that is later in the file, it is the adapter that moves away", () => {
    const board: PlacedObject = { id: "U2", def: "arduino-nano", x: 0, y: 0, props: { ref: "U2" } }
    const u = adapterAt(turns[0], 40 * GRID, 40 * GRID)
    const objects = underFormerParts([board, u], () => {
      const at = new Map(pinsOf([board, u]).map((p) => [p.key, p.at]))
      const [socket, plug] = [at.get("U2:J1-4")!, at.get("U1:CS1")!]
      return [u, { ...board, x: plug.x - socket.x, y: plug.y - socket.y }]
    })
    const { before, doc: after, notes } = opened({ objects, wires: [], parts: {} })
    expect(before.length).toBeGreaterThan(3)
    expect(nets(after)).toEqual(before)
    expect(notes[0]).toMatch(/^U1 moved to a free place: /)
  })

  it("a part that has to give way is told that the adapter's pins are arranged differently", () => {
    const u = adapterAt(turns[0], 40 * GRID, 40 * GRID)
    const beside = underFormerParts([u], () => {
      const at = pinsOf([u]).find((p) => p.key === "U1:CS1")!.at
      const own = pinsOf([{ id: "R1", def: "resistor", x: 0, y: 0 }])[0].at
      return { id: "R1", def: "resistor", x: at.x + 2 * GRID - own.x, y: at.y - own.y, props: { ref: "R1" } } as PlacedObject
    })
    const { before, doc: after, notes } = opened({ objects: [u, beside], wires: [], parts: {} })
    expect(before).toEqual([])
    expect(nets(after)).toEqual([])
    expect(notes).toEqual(["R1 moved to make room: the pins of U1 are arranged differently now."])
  })
})

describe("SW1 of the Open746I-C, saved as on or off", () => {
  const USB = "the module's USB"
  const SOURCES: Record<string, Record<string, boolean>> = {
    [USB]: { MUSB: true, USB: false, DC: false, S2: false },
    "the USART1 USB": { MUSB: false, USB: true, DC: false, S2: false },
    "the jack": { MUSB: false, USB: false, DC: true, S2: true },
  }
  const railInV1_54_1 = (source: string, on: boolean | undefined) => ((on ?? true) === (source === USB) ? 3.29 : 0)

  it.each(Object.keys(SOURCES).flatMap((source) => [true, false, undefined].map((on) => ({ source, on }))))("saved $on and fed from $source, gives the 3.3 V rail v1.54.1 had", ({ source, on }) => {
    const u: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, props: { ref: "U1" } }
    const others = Object.fromEntries(Object.entries(SOURCES[source]).map(([id, isOn]) => [`U1:${id}`, { on: isOn }]))
    const saved = { objects: [u], wires: [], parts: { ...others, ...(on !== undefined && { "U1:SW1": { on } }) }, version: 5 } as Schematic
    const { doc, notes, rewired } = upgraded(saved)
    expect(doc.parts).toEqual({ ...others, ...(on !== undefined && { "U1:SW1": { position: on ? 2 : 0 } }) })
    expect([notes, rewired]).toEqual([[], []])
    const loop = new SimLoop()
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    for (let t = 0; t <= 200; t += 20) loop.advance(t)
    expect(loop.snapshot()!.pinVoltage["U1:P23-1"] ?? 0).toBeCloseTo(railInV1_54_1(source, on), 1)
  })

  it("a position already saved stays", () => {
    const u: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, props: { ref: "U1" } }
    const parts = { "U1:SW1": { position: 1 }, "U1:S2": { on: true }, "U1:BOOT": {} }
    expect(upgraded({ objects: [u], wires: [], parts, version: 5 } as Schematic).doc.parts).toEqual(parts)
  })
})
