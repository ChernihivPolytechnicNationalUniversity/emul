import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { formerBoard, formerPads, VERSION_5_BOARDS } from "@/schematic/former-boards"
import { GRID, objectRect } from "@/schematic/geometry"
import { SCHEMATIC_VERSION, upgraded } from "@/schematic/migrate"
import { underFormerBoards } from "@/schematic/migrate-boards"
import { pinsOf } from "@/schematic/pin-index"
import { contactCheck, placementCheck } from "@/schematic/placement"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Rotation, Schematic } from "@/schematic/types"
import { connectPins } from "@/schematic/wire-edits"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import { passesInside, seededIds, type WireSegment } from "@/schematic/wires/segment"

type Saved = { width: number; height: number; pins: Record<string, [number, number, string]>; parts: Record<string, [number, number]> }
const saved: Record<string, Saved> = JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", "before-the-layouts", "boards.json"), "utf8"))
const ids = Object.keys(saved)
const turns = ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ rotation, mirror })))
const nets = (doc: Pick<Schematic, "objects" | "wires">) => pinPartition(wireNets(doc.wires, pinsOf(doc.objects))).map((n) => [...n].sort().join(" ")).sort()

function covered(doc: Pick<Schematic, "objects" | "wires">): string[] {
  const view = wireNets(doc.wires, pinsOf(doc.objects))
  const joined = pinsOf(doc.objects).filter((p) => view.pinsOf(view.netOfPin(p.key) ?? "").length > 1)
  return doc.wires.flatMap((w) => joined.filter((p) => passesInside(w, p.at) && view.netOfPin(p.key) !== view.netOfSegment(w.id)).map((p) => `${p.key} under ${w.id}`))
}

function randomised(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function wiredUp(id: string, turn: { rotation: Rotation; mirror: boolean }, seed: number, wires: number): Schematic {
  const random = randomised(seed)
  const board: PlacedObject = { id: "U1", def: id, x: 40 * GRID, y: 40 * GRID, rotation: turn.rotation, ...(turn.mirror && { mirror: true }), props: { ref: "U1" } }
  const loads = Array.from({ length: wires }, (_, i): PlacedObject => ({ id: `R${i}`, def: "resistor", x: (i % 2 ? 130 : 5) * GRID, y: (30 + 4 * i) * GRID, props: { ref: `R${i}` } }))
  return underFormerBoards([board], () => {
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
  return underFormerBoards([board], () => {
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
  it.each(ids)("%s: the compact form gives back every pin, part and the size that were committed", (id) => {
    const former = formerBoard(getDef(id)!)!
    expect([former.width, former.height]).toEqual([saved[id].width, saved[id].height])
    expect(Object.fromEntries([...formerPads(id)].map(([pin, at]) => [pin, [at.x, at.y]]))).toEqual(Object.fromEntries(Object.entries(saved[id].pins).map(([pin, [x, y]]) => [pin, [x, y]])))
    expect(Object.fromEntries(former.pins.map((p) => [p.id, [p.x, p.y, p.side]]))).toEqual(saved[id].pins)
    expect(Object.fromEntries(former.parts.map((p) => [p.id, [p.x, p.y]]))).toEqual(saved[id].parts)
  })

  it("covers every board, and the version moved with the geometry", () => {
    expect(Object.keys(VERSION_5_BOARDS).sort()).toEqual([...ids].sort())
    expect(SCHEMATIC_VERSION).toBe(6)
  })
})

describe("a version 5 document opens on the boards laid out anew", () => {
  describe.each(ids)("%s", (id) => {
    it.each(turns)("turned $rotation°, mirrored $mirror: random wiring keeps its nets", (turn) => {
      for (const seed of [1, 2, 3]) {
        const doc = wiredUp(id, turn, seed * 7919 + turn.rotation, 10)
        const before = underFormerBoards(doc.objects, () => nets(doc))
        expect(before.length, "the wiring under test").toBeGreaterThan(4)
        const { doc: after, notes } = upgraded({ ...doc, version: 5 } as Schematic)
        expect.soft(notes, `seed ${seed}`).toEqual([])
        expect.soft(nets(after), `seed ${seed}`).toEqual(before)
        expect.soft(covered(after), `seed ${seed}: a wire over another net's contact`).toEqual([])
      }
    })
  })

  it("a wire left hanging in the saved drawing stays as it was drawn, on a contact or on none", () => {
    const u: PlacedObject = { id: "U1", def: "arduino-nano", x: 40 * GRID, y: 40 * GRID, props: { ref: "U1" } }
    const anchor = underFormerBoards([u], () => pinsOf([u]).find((p) => p.key === "U1:J2-1")!.at)
    const wires: WireSegment[] = [
      { id: "free", a: { x: 5 * GRID, y: 5 * GRID }, b: { x: 9 * GRID, y: 5 * GRID } },
      { id: "from-a-contact", a: anchor, b: { x: anchor.x - 6 * GRID, y: anchor.y } },
    ]
    const { doc, notes } = upgraded({ objects: [u], wires, parts: {}, version: 5 } as Schematic)
    expect(notes).toEqual([])
    const ends = (w: Pick<WireSegment, "a" | "b">) => [w.a, w.b].map((p) => `${p.x},${p.y}`).sort().join(" ")
    expect(doc.wires.map(ends).sort()).toEqual(wires.map(ends).sort())
  })

  it.each(turns)("an LCD docked on P15 moves with the connector, turned $rotation°, mirrored $mirror", ({ rotation, mirror }) => {
    const u: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, rotation, ...(mirror && { mirror: true }) }
    const lcd: PlacedObject = { id: "LCD", def: "lcd7-f", x: 0, y: 0, rotation, ...(mirror && { mirror: true }) }
    const objects = underFormerBoards([u], () => {
      const at = new Map(pinsOf([u, lcd]).map((p) => [p.key, p.at]))
      return [u, { ...lcd, x: at.get("U1:P15-1")!.x - at.get("LCD:1")!.x, y: at.get("U1:P15-1")!.y - at.get("LCD:1")!.y }]
    })
    const before = underFormerBoards(objects, () => nets({ objects, wires: [] }))
    expect(before).toHaveLength(40)
    const { doc, notes } = upgraded({ objects, wires: [], parts: {}, version: 5 } as Schematic)
    expect(notes).toEqual([])
    expect(nets(doc)).toEqual(before)
  })

  describe.each(ids)("%s with parts standing close", (id) => {
    it.each(turns)("turned $rotation°, mirrored $mirror: no part ends up under the board or on its contacts, and the nets stay", (turn) => {
      const { doc, clear } = crowded(id, turn)
      expect(clear.length, "parts that stood clear").toBeGreaterThan(8)
      const before = underFormerBoards(doc.objects, () => nets(doc))
      const { doc: after, notes } = upgraded({ ...doc, version: 5 } as Schematic)
      expect.soft(nets(after)).toEqual(before)
      const board = after.objects.find((o) => o.id === "U1")!
      const under = after.objects.filter((o) => clear.includes(o.id) && placementCheck({ objects: [board], routes: [], grid: GRID }, [o])(0, 0)).map((o) => o.id)
      expect.soft(under, "parts the board covers").toEqual([])
      const moved = after.objects.filter((o) => o.id !== "U1" && (o.x !== doc.objects.find((was) => was.id === o.id)!.x || o.y !== doc.objects.find((was) => was.id === o.id)!.y))
      expect.soft(notes, "one note when a part moved, none otherwise").toHaveLength(moved.length ? 1 : 0)
      for (const o of moved) expect.soft(notes[0]).toContain(o.id)
    })
  })

  it("two parts touching each other move away from the board together", () => {
    const u: PlacedObject = { id: "U1", def: "arduino-nano", x: 40 * GRID, y: 40 * GRID, props: { ref: "U1" } }
    const top = underFormerBoards([u], () => Math.min(...pinsOf([u]).map((p) => p.at.y)))
    const beside = (id: string, x: number): PlacedObject => ({ id, def: "resistor", x, y: 0, props: { ref: id } })
    const [first, second] = [beside("R1", u.x), beside("R2", u.x)]
    const pins = pinsOf([first])
    const pitch = Math.abs(pins[1].at.x - pins[0].at.x)
    let tried = 0
    for (let y = top - 8 * GRID; y <= top; y += GRID) {
      const pair = [first, { ...second, x: second.x + pitch }].map((o) => ({ ...o, y: o.y + y - pins[0].at.y }))
      const objects = [u, ...pair]
      const stoodClear = underFormerBoards(objects, () => !placementCheck({ objects: [u], routes: [], grid: GRID }, pair)(0, 0))
      const before = underFormerBoards(objects, () => nets({ objects, wires: [] }))
      if (!stoodClear || before.length !== 1) continue
      const { doc } = upgraded({ objects, wires: [], parts: {}, version: 5 } as Schematic)
      const [a, b] = pair.map((o) => doc.objects.find((now) => now.id === o.id)!)
      if (a.y !== pair[0].y || a.x !== pair[0].x) tried++
      expect.soft([a.x - pair[0].x, a.y - pair[0].y], `at ${y / GRID}`).toEqual([b.x - pair[1].x, b.y - pair[1].y])
      expect.soft(nets(doc), `at ${y / GRID}`).toEqual(before)
    }
    expect(tried, "positions the board now takes").toBeGreaterThan(0)
  })

  it("two caps on one JMP5 post leave one, and the notes say which went", () => {
    const u: PlacedObject = { id: "U1", def: "open746i-c", x: 0, y: 0, props: { ref: "U1" } }
    const { doc, notes } = upgraded({ objects: [u], wires: [], parts: { "U1:JMP5_A5_PB8": { on: true } }, version: 5 } as Schematic)
    expect(doc.parts["U1:JMP5_A5_PB8"]).toEqual({ on: true })
    expect(doc.parts["U1:JMP5_A5"]).toEqual({ on: false })
    expect(notes).toEqual(["U1: JMP5_A5 is taken off, because another cap sits on the same post and a post holds one cap."])
  })
})
