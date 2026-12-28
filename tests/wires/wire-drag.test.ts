import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { PartDrag, SegmentDrag } from "@/schematic/rubber-band"
import type { Point, Schematic } from "@/schematic/types"
import { pinsOf, wiringOf } from "@/schematic/wire-edits"
import { planDrag, normalOffset, type DragConflict, type DragFrame, type DragMove } from "@/schematic/wires/drag"
import { danglingEnds, junctionsOf, pinPartition, WireGraph, wireNets, type WireNets } from "@/schematic/wires/graph"
import { commitEdit, normalise } from "@/schematic/wires/normal-form"
import type { WirePin, WireSegment } from "@/schematic/wires/segment"
import { WireSheet } from "@/schematic/wires/sheet"
import { netChanges } from "../lib/net-changes"
import { joined } from "../lib/joined"
import { canonical } from "../lib/pin-partition"
import { at, docOf, ground, newId, partition, path, resistor, seg, supply, viewOf, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations, paintOf, random, referencePartition, sortedPoints } from "../lib/wire-reference"

type Part = readonly [ref: string, a: Point, b: Point]
type Sheet = { pins: readonly WirePin[]; headings: ReadonlyMap<string, Point>; wires: readonly WireSegment[] }
type Dragged = { wires: readonly WireSegment[]; pins: readonly WirePin[]; blocked: boolean; frame: DragFrame }

const lead = (ref: string, a: Point, b: Point): Part => [ref, a, b]
const sign = (v: number) => Math.sign(v) + 0

function sheetOf(parts: readonly Part[], wires: readonly WireSegment[], extra: readonly WirePin[] = []): Sheet {
  const pins: WirePin[] = [...extra]
  const headings = new Map<string, Point>()
  for (const [ref, a, b] of parts) {
    pins.push({ key: `${ref}:1`, at: a }, { key: `${ref}:2`, at: b })
    headings.set(`${ref}:1`, { x: sign(a.x - b.x), y: sign(a.y - b.y) })
    headings.set(`${ref}:2`, { x: sign(b.x - a.x), y: sign(b.y - a.y) })
  }
  return { pins, headings, wires: normalise(wires, pins, undefined, newId) }
}

const keysOf = (sheet: Sheet, refs: readonly string[]) => sheet.pins.filter((p) => refs.includes(p.key.slice(0, p.key.indexOf(":")))).map((p) => p.key)

function planOf(sheet: Sheet, carried: { parts?: readonly string[]; wires?: readonly string[] }, nets: WireNets = new WireGraph().of(sheet.wires, sheet.pins)) {
  return planDrag(WireSheet.of(sheet.wires, sheet.pins), nets, { pins: keysOf(sheet, carried.parts ?? []), wires: carried.wires, heading: (key) => sheet.headings.get(key) })
}

function drag(sheet: Sheet, carried: { parts?: readonly string[]; wires?: readonly string[] }, move: Point | DragMove): Dragged {
  const plan = planOf(sheet, carried)
  const frame = plan.frame(move)
  const done = plan.commit(move, newId)
  if (!done) return { wires: sheet.wires, pins: sheet.pins, blocked: true, frame }
  const moved = new Map(done.pins.map((p) => [p.key, p]))
  const pinsAfter = sheet.pins.map((p) => moved.get(p.key) ?? p)
  return { wires: commitEdit(sheet.wires, pinsAfter, done.edit, newId).wires, pins: pinsAfter, blocked: false, frame }
}

const stack = (x: number) => sheetOf([lead("R2", at(x - 4, 2), at(x, 2)), lead("R1", at(x - 4, 6), at(x, 6)), lead("R3", at(x - 4, 10), at(x, 10))], path(at(x, 2), at(x, 6), at(x, 10)))

type Case = { sheet: Sheet; parts: string[] }

function randomCase(seed: number): Case {
  const rng = random(seed)
  const parts: Part[] = []
  for (let i = rng.int(3, 6); i > 0; i--) {
    const length = rng.int(2, 4)
    const across = rng.chance(0.5)
    const butt = parts.length > 0 && rng.chance(0.3)
    const a = butt ? rng.pick(parts)[rng.chance(0.5) ? 1 : 2] : at(rng.int(0, 14), rng.int(0, 14))
    const b = across ? { x: a.x + length * GRID, y: a.y } : { x: a.x, y: a.y + length * GRID }
    parts.push(lead(`P${parts.length}`, a, b))
  }
  const ends = parts.flatMap(([, a, b]) => [a, b])
  const raw: WireSegment[] = []
  const lPath = (from: Point, to: Point) => (rng.chance(0.5) ? path(from, { x: to.x, y: from.y }, to) : path(from, { x: from.x, y: to.y }, to)).filter((s) => s.a.x !== s.b.x || s.a.y !== s.b.y)
  for (let i = rng.int(2, 7); i > 0; i--) {
    const from = rng.pick(ends)
    const kind = rng.int(0, 3)
    if (kind === 0) raw.push(...lPath(from, rng.pick(ends)))
    else if (kind === 1 && raw.length) {
      const on = rng.pick(raw)
      const t = rng.int(0, 4) / 4
      const at = { x: Math.round((on.a.x + (on.b.x - on.a.x) * t) / GRID) * GRID, y: Math.round((on.a.y + (on.b.y - on.a.y) * t) / GRID) * GRID }
      raw.push(...lPath(from, at))
    } else if (kind === 2) {
      const step = rng.int(1, 3) * GRID * (rng.chance(0.5) ? 1 : -1)
      raw.push(seg(from, rng.chance(0.5) ? { x: from.x + step, y: from.y } : { x: from.x, y: from.y + step }))
    } else {
      const to = rng.pick(ends)
      const middle = at(rng.int(0, 16), 0).x
      raw.push(...path(from, { x: middle, y: from.y }, { x: middle, y: to.y }, to).filter((s) => s.a.x !== s.b.x || s.a.y !== s.b.y))
    }
  }
  return { sheet: sheetOf(parts, raw), parts: parts.map(([ref]) => ref) }
}

const contains = (s: WireSegment, p: Point) =>
  s.a.y === s.b.y ? p.y === s.a.y && p.x >= Math.min(s.a.x, s.b.x) && p.x <= Math.max(s.a.x, s.b.x) : p.x === s.a.x && p.y >= Math.min(s.a.y, s.b.y) && p.y <= Math.max(s.a.y, s.b.y)

const samePlace = (p: Point, q: Point) => p.x === q.x && p.y === q.y

function overlap(s: { a: Point; b: Point }, t: { a: Point; b: Point }): number {
  const flat = (u: { a: Point; b: Point }) => u.a.y === u.b.y
  if (flat(s) !== flat(t) || (flat(s) ? s.a.y !== t.a.y : s.a.x !== t.a.x)) return 0
  const k = (p: Point) => (flat(s) ? p.x : p.y)
  return Math.min(Math.max(k(s.a), k(s.b)), Math.max(k(t.a), k(t.b))) - Math.max(Math.min(k(s.a), k(s.b)), Math.min(k(t.a), k(t.b)))
}

const inside = (s: { a: Point; b: Point }, p: Point) => contains({ id: "", ...s }, p) && !samePlace(s.a, p) && !samePlace(s.b, p)

function realContact(k: DragConflict, sheet: Sheet, frame: DragFrame): boolean {
  const before = wireNets(sheet.wires, sheet.pins)
  const netOfPin = (key: string) => before.netOfPin(key) ?? `pin:${key}`
  const conductors = [
    ...sheet.wires.filter((s) => !frame.replaced.has(s.id)).map((s) => ({ a: s.a, b: s.b, net: before.netOfSegment(s.id)! })),
    ...frame.pieces.map((p) => ({ a: p.a, b: p.b, net: p.net })),
  ]
  const pins = sheet.pins.map((p) => ({ at: frame.pins.get(p.key) ?? p.at, net: netOfPin(p.key), socket: !!p.socket }))
  const piece = frame.pieces.find((p) => p.id === k.piece)
  const at = k.at
  const touchedBy = (net: string) => conductors.some((s) => s.net === net && contains({ id: "", ...s }, at)) || pins.some((p) => p.net === net && samePlace(p.at, at))
  if (k.reason === "crossing") return touchedBy(k.nets[0]) && touchedBy(k.nets[1])
  if (k.reason === "pin") return pins.some((p) => p.net === k.nets[0] && samePlace(p.at, at)) && touchedBy(k.nets[1])
  if (!piece) return false
  if (k.reason === "along") return conductors.some((s) => s.net === k.nets[1] && overlap(piece, s) > 0)
  if (k.reason === "over") return inside(piece, at) && (conductors.some((s) => s.net === k.nets[1] && (samePlace(s.a, at) || samePlace(s.b, at))) || pins.some((p) => p.net === k.nets[1] && !p.socket && samePlace(p.at, at)))
  return (samePlace(piece.a, at) || samePlace(piece.b, at)) && touchedBy(k.nets[1])
}

function expectedAfter(sheet: Sheet, frame: DragFrame): { blocked: boolean; partition: string[][] } {
  const before = wireNets(sheet.wires, sheet.pins)
  const netOf = (key: string) => before.netOfPin(key) ?? `pin:${key}`
  const { find, join } = joined<string>()
  let blocked = false
  for (const [key, at] of frame.pins) {
    const own = netOf(key)
    const others = new Set<string>()
    for (const s of sheet.wires) if (!frame.replaced.has(s.id) && contains(s, at)) others.add(before.netOfSegment(s.id)!)
    for (const p of sheet.pins) if (!frame.pins.has(p.key) && p.at.x === at.x && p.at.y === at.y) others.add(netOf(p.key))
    others.delete(own)
    if (others.size >= 2) blocked = true
    for (const other of others) join(other, own)
  }
  const groups = new Map<string, string[]>()
  for (const p of sheet.pins) {
    const root = find(netOf(p.key))
    groups.set(root, [...(groups.get(root) ?? []), p.key])
  }
  return { blocked, partition: canonical(groups.values()) }
}

const by = (x: number, y: number) => [x * GRID, y * GRID] as const
const carried = (...objects: string[]) => ({ objects: new Set(objects) })
const tee = () => docOf([resistor("R1", 19, 2, 90), resistor("R2", 19, 14, 90)], [...path(at(20, 6), at(20, 10), at(20, 14)), seg(at(12, 10), at(20, 10))])
const branchOf = (doc: Schematic) => doc.wires.find((s) => s.a.y === at(0, 10).y && s.b.y === at(0, 10).y)!
const altDrag = (doc: Schematic, segment: string) => new SegmentDrag(doc, wiringFor(doc), segment, undefined, { detach: true })
const spine = [seg(at(20, 6), at(20, 14))]
const normal = (doc: Schematic) => normalFormViolations(doc.wires, pinsOf(doc.objects))
const freeTee = (x: number, y: number) => docOf([], [seg(at(x, y), at(x + 10, y)), seg(at(x + 5, y), at(x + 5, y + 5))])
const stemOf = (doc: Schematic) => doc.wires.find((s) => s.a.x === s.b.x)!
const segmentsOf = (doc: Schematic) => doc.wires.map((s) => [s.a.x / GRID, s.a.y / GRID, s.b.x / GRID, s.b.y / GRID])
const placeOf = (doc: Schematic, id: string) => {
  const o = doc.objects.find((p) => p.id === id)!
  return { x: o.x / GRID, y: o.y / GRID, rotation: o.rotation ?? 0, mirror: !!o.mirror }
}

describe("the rubber band", () => {
  describe("the wires of a dragged part", () => {
    it("keep a branch in place, joined to the moved pin by a short wire", () => {
      const sheet = stack(5)
      const { wires, pins, blocked } = drag(sheet, { parts: ["R1"] }, at(-1, 0))
      expect.soft(blocked, "the drop is clean").toBe(false)
      expect.soft(geometryOf(wires), "the spine put, a short wire to the moved pin").toEqual(geometryOf([...path(at(5, 2), at(5, 6), at(5, 10)), seg(at(4, 6), at(5, 6))]))
      expect.soft(junctionsOf(wireNets(wires, pins)), "the dot stays on the spine").toEqual([at(5, 6)])
      expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
      const lower = drag(sheet, { parts: ["R1"] }, at(-1, 1))
      expect.soft(geometryOf(lower.wires), "dragged down as well: the short wire one cell lower").toEqual(geometryOf([...path(at(5, 2), at(5, 7), at(5, 10)), seg(at(4, 7), at(5, 7))]))
      expect.soft(junctionsOf(wireNets(lower.wires, lower.pins)), "the dot where the short wire meets the spine").toEqual([at(5, 7)])
    })

    it("take the branch along when a short wire would run back over the lead", () => {
      const sheet = stack(4)
      const { wires, pins, blocked } = drag(sheet, { parts: ["R1"] }, at(1, 0))
      expect.soft(blocked, "the drop is clean").toBe(false)
      expect.soft(geometryOf(wires), "the spine one cell right, an L from R2 and from R3").toEqual(geometryOf(path(at(4, 2), at(5, 2), at(5, 6), at(5, 10), at(4, 10))))
      expect.soft(junctionsOf(wireNets(wires, pins)), "the dot on R1's pin").toEqual([at(5, 6)])
      expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
    })

    it("come back to exactly the starting geometry, in one drag or in two", () => {
      const sheet = stack(5)
      const there = drag(sheet, { parts: ["R1"] }, at(-1, 0))
      const back = drag({ ...sheet, pins: there.pins, wires: there.wires }, { parts: ["R1"] }, at(1, 0))
      expect.soft(geometryOf(back.wires), "two drags").toEqual(geometryOf(sheet.wires))
      const plan = planOf(sheet, { parts: ["R1"] })
      expect.soft(plan.frame(at(-1, 0)).pieces.length, "the way out draws the short wire").toBe(1)
      const home = plan.frame(at(0, 0))
      expect.soft({ pieces: home.pieces.length, replaced: home.replaced.size }, "back at the start, one drag draws nothing").toEqual({ pieces: 0, replaced: 0 })
      expect.soft(plan.commit(at(0, 0))?.edit, "and commits nothing").toEqual({})
    })

    it("grow between two butted pins pulled apart", () => {
      const sheet = sheetOf([lead("R1", at(0, 5), at(4, 5)), lead("R2", at(4, 5), at(8, 5))], [])
      const { wires, pins, blocked } = drag(sheet, { parts: ["R2"] }, at(2, 0))
      expect.soft(blocked, "the drop is clean").toBe(false)
      expect.soft(geometryOf(wires), "a wire from R1's pin to R2's").toEqual(geometryOf([seg(at(4, 5), at(6, 5))]))
      expect.soft(junctionsOf(wireNets(wires, pins)), "no dot").toEqual([])
      expect.soft(pinPartition(wireNets(wires, pins)), "still one net").toEqual([["R1:2", "R2:1"]])
      const slant = drag(sheet, { parts: ["R2"] }, at(2, 2))
      expect.soft(geometryOf(slant.wires), "pulled apart on a slant: out of R1 to the right, then down to R2").toEqual(geometryOf(path(at(4, 5), at(6, 5), at(6, 7))))
    })

    it("gain an L when the staying pin is left sideways", () => {
      const sheet = sheetOf([lead("R1", at(0, 4), at(4, 4)), lead("R2", at(8, 4), at(8, 8))], [seg(at(4, 4), at(8, 4))])
      const { wires, frame } = drag(sheet, { parts: ["R1"] }, at(0, -2))
      expect.soft(geometryOf(wires), "up out of R2's pin, then across to R1").toEqual(geometryOf(path(at(8, 4), at(8, 2), at(4, 2))))
      expect.soft(frame.pieces.filter((p) => p.kind === "jog").length, "the new piece is the jog itself").toBe(1)
    })

    it("leave a staying pin along its axis for one grid step, then jog", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(10, 0), at(14, 0))], [seg(at(4, 0), at(10, 0))])
      const moved = (dx: number, dy: number) => geometryOf(drag(sheet, { parts: ["R2"] }, at(dx, dy)).wires)
      expect.soft(moved(0, 2), "down two").toEqual(geometryOf(path(at(4, 0), at(5, 0), at(5, 2), at(10, 2))))
      expect.soft(moved(-3, 2), "and closer").toEqual(geometryOf(path(at(4, 0), at(5, 0), at(5, 2), at(7, 2))))
      expect.soft(moved(-5, 2), "one grid step away: an L, the jog at the moving pin").toEqual(geometryOf(path(at(4, 0), at(5, 0), at(5, 2))))
      expect.soft(moved(-6, 2), "level with the staying pin: straight down from it").toEqual(geometryOf([seg(at(4, 0), at(4, 2))]))
      expect.soft(moved(3, 0), "along the wire: it only stretches").toEqual(geometryOf([seg(at(4, 0), at(13, 0))]))
    })

    it("keep an L's shape, the bend sliding along the far leg", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(8, 4), at(8, 8))], path(at(4, 0), at(8, 0), at(8, 4)))
      expect.soft(geometryOf(drag(sheet, { parts: ["R1"] }, at(-1, 2)).wires), "the bend slid down two, the near leg longer by one").toEqual(geometryOf(path(at(3, 2), at(8, 2), at(8, 4))))
    })

    it("move a colour boundary with the part and bend where it was", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(12, 0), at(16, 0))], [seg(at(4, 0), at(8, 0), "red"), seg(at(8, 0), at(12, 0), "blue")])
      const { wires } = drag(sheet, { parts: ["R1"] }, at(0, 2))
      expect.soft(geometryOf(wires), "the vertex two down, a bend at its old place").toEqual(geometryOf([seg(at(4, 2), at(8, 2), "red"), seg(at(8, 2), at(8, 0), "blue"), seg(at(8, 0), at(12, 0), "blue")]))
    })

    it("move only the nearest vertex of a long straight run", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(2, 0)), lead("R5", at(14, 0), at(18, 0))], [seg(at(2, 0), at(5, 0), "red"), seg(at(5, 0), at(8, 0), "blue"), seg(at(8, 0), at(11, 0), "red"), seg(at(11, 0), at(14, 0), "blue")])
      const { wires } = drag(sheet, { parts: ["R1"] }, at(0, -1))
      expect.soft(geometryOf(wires), "the first vertex up a cell; the rest of the run where it was").toEqual(
        geometryOf([seg(at(2, -1), at(5, -1), "red"), seg(at(5, -1), at(5, 0), "blue"), seg(at(5, 0), at(8, 0), "blue"), seg(at(8, 0), at(11, 0), "red"), seg(at(11, 0), at(14, 0), "blue")]),
      )
    })

    it("carry a wire with an open far end whole", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0))], [seg(at(4, 0), at(8, 0))])
      expect.soft(geometryOf(drag(sheet, { parts: ["R1"] }, at(1, 3)).wires), "the stub keeps its length").toEqual(geometryOf([seg(at(5, 3), at(9, 3))]))
    })

    it("slide a T along its bus", () => {
      const sheet = sheetOf([lead("A", at(-4, 0), at(0, 0)), lead("B", at(12, 0), at(16, 0)), lead("R1", at(6, 4), at(6, 8))], [seg(at(0, 0), at(12, 0)), seg(at(6, 4), at(6, 0))])
      const { wires, pins } = drag(sheet, { parts: ["R1"] }, at(2, 1))
      expect.soft(geometryOf(wires), "the stem two cells right and one longer, the T with it").toEqual(geometryOf([seg(at(0, 0), at(8, 0)), seg(at(8, 0), at(12, 0)), seg(at(8, 5), at(8, 0))]))
      expect.soft(junctionsOf(wireNets(wires, pins)), "the dot moved with the T").toEqual([at(8, 0)])
    })

    it("move with both parts when both are dragged", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(8, 4), at(8, 8))], path(at(4, 0), at(8, 0), at(8, 4)))
      const { wires, frame } = drag(sheet, { parts: ["R1", "R2"] }, at(3, 2))
      expect.soft(geometryOf(wires), "the whole wire translated").toEqual(geometryOf(path(at(7, 2), at(11, 2), at(11, 6))))
      expect.soft(frame.pieces.filter((p) => p.kind === "jog"), "and no jog").toEqual([])
    })

    it("carry a bent open stub whole while the pin's net goes on to another part", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0)], [seg(at(4, 1), at(10, 1)), ...path(at(4, 1), at(4, -2), at(6, -2))])
      const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R1"]) }).landed(2 * GRID, 2 * GRID, newId)
      expect.soft(geometryOf(landed.doc.wires), "the bent stub moved by the drag, whole").toEqual(expect.arrayContaining(geometryOf(path(at(6, 3), at(6, 0), at(8, 0)))))
      expect.soft(partition(landed.doc), "R1 and R2 still joined").toEqual([["R1:2", "R2:1"]])
      expect.soft(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects)), "normal form").toEqual([])
    })

    it("take the colour of the wire they land on in their own net", () => {
      const sheet = sheetOf([lead("A", at(-4, 0), at(0, 0)), lead("B", at(10, 0), at(14, 0)), lead("R1", at(-2, 3), at(2, 3))], [seg(at(0, 0), at(10, 0), "red"), ...path(at(2, 3), at(6, 3), at(6, 0)).map((s) => ({ ...s, color: "blue" as const }))])
      const { wires, pins, blocked } = drag(sheet, { parts: ["R1"] }, at(0, -3))
      expect.soft(blocked, "the drop is clean").toBe(false)
      expect.soft(paintOf(wires)["h0:6"], "the stretch where the blue wire landed on the red one stays red").toBe("red")
      expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
    })

    it("are the only ones a frame redraws", () => {
      const sheet = stack(5)
      const extra = Array.from({ length: 200 }, (_, i) => seg(at(20 + (i % 10) * 3, 20 + Math.floor(i / 10) * 2), at(21 + (i % 10) * 3, 20 + Math.floor(i / 10) * 2)))
      const big: Sheet = { ...sheet, wires: [...sheet.wires, ...extra] }
      const frame = planOf(big, { parts: ["R1"] }).frame(at(1, 0))
      expect.soft([...frame.replaced].sort(), "the two spine wires and nothing else").toEqual(sheet.wires.map((s) => s.id).sort())
    })

    it("are all named by the drag before it moves", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 8, 4, 90)], path(at(4, 1), at(9, 1), at(9, 4)))
      const drag = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R1"]) })
      expect.soft([...drag.touched].sort(), "both pieces of the L: the one from R1 and the one its bend slides along").toEqual(doc.wires.map((s) => s.id).sort())
      expect.soft([...drag.frame(0, 2 * GRID).replaced].sort(), "and the frame does replace both").toEqual(doc.wires.map((s) => s.id).sort())
    })
  })

  describe("a jog", () => {
    it("moves outward until it clears a foreign pin", () => {
      const sheet = sheetOf([lead("R2", at(7, 3), at(7, 7)), lead("R4", at(5, 8), at(5, 12)), lead("R1", at(0, 3), at(4, 3))], [seg(at(4, 3), at(7, 3))])
      const { wires, pins, blocked, frame } = drag(sheet, { parts: ["R1"] }, at(0, 5))
      expect.soft(blocked, "the drop is clean").toBe(false)
      expect.soft(frame.reroutes, "a clean place was found without re-routing").toEqual([])
      expect.soft(geometryOf(wires), "the jog at the moving end, clear of R4's pin").toEqual(geometryOf(path(at(7, 3), at(4, 3), at(4, 8))))
      expect.soft(pinPartition(wireNets(wires, pins)), "R4 untouched").toEqual(pinPartition(wireNets(sheet.wires, sheet.pins)))
    })

    it("is staggered a grid step per wire of a bundle, and no net touches another", () => {
      const rows = [0, 1, 2, 3]
      const parts = rows.flatMap((y) => [lead(`L${y}`, at(0, y), at(4, y)), lead(`F${y}`, at(10, y), at(14, y))])
      const sheet = sheetOf(parts, rows.map((y) => seg(at(4, y), at(10, y))))
      for (const down of [1, 2, 3]) {
        const { wires, pins, blocked, frame } = drag(sheet, { parts: rows.map((y) => `L${y}`) }, at(0, down))
        expect.soft(blocked, `down ${down}: clean`).toBe(false)
        expect.soft(frame.reroutes, `down ${down}: every jog found a place`).toEqual([])
        expect.soft(pinPartition(wireNets(wires, pins)), `down ${down}: every net apart`).toEqual(pinPartition(wireNets(sheet.wires, sheet.pins)))
        expect.soft(normalFormViolations(wires, pins), `down ${down}: normal form`).toEqual([])
        const jogs = frame.pieces.filter((p) => p.kind === "jog").map((p) => p.a.x / GRID).sort((a, b) => a - b)
        expect.soft(jogs, `down ${down}: one jog per wire, each a grid step further out than the one below it`).toEqual([6, 7, 8, 9])
      }
    })

    it("with no clean place is laid anew on release, clear of every other net", () => {
      const blockers: WirePin[] = [4, 5, 6, 7, 8, 9, 10].map((x) => ({ key: `X${x}:1`, at: at(x, 1) }))
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(10, 0), at(14, 0))], [seg(at(4, 0), at(10, 0))], blockers)
      const { wires, pins, blocked, frame } = drag(sheet, { parts: ["R2"] }, at(0, 2))
      expect.soft(frame.blocked, "the offset itself is not blocked").toBe(false)
      expect.soft(frame.reroutes.length, "one wire to re-route").toBe(1)
      expect.soft(blocked, "the route was found").toBe(false)
      expect.soft(pinPartition(wireNets(wires, pins)), "no blocker joined").toEqual([["R1:2", "R2:1"]])
      expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
      const leaving = wires.find((s) => samePlace(s.a, at(4, 0)) || samePlace(s.b, at(4, 0)))!
      const arriving = wires.find((s) => samePlace(s.a, at(10, 2)) || samePlace(s.b, at(10, 2)))!
      expect.soft({ segments: wires.length, leaves: leaving.a.y === leaving.b.y, arrives: arriving.a.y === arriving.b.y }, "two bends between the blockers, out of R1 and into R2 along their axes").toEqual({ segments: 3, leaves: true, arrives: true })
    })

    it("with no clean place takes the whole run up to the next pin with it", () => {
      const blockers: WirePin[] = [8, 9, 10, 11, 12].map((x) => ({ key: `X${x}:1`, at: at(x, -1) }))
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(12, 4), at(12, 8))], [seg(at(4, 0), at(8, 0), "red"), seg(at(8, 0), at(12, 0), "blue"), seg(at(12, 0), at(12, 4), "blue")], blockers)
      const corner = sheet.wires.find((s) => s.a.x === at(12, 0).x && s.b.x === at(12, 0).x)!
      const { wires, pins, blocked, frame } = drag(sheet, { parts: ["R1"] }, at(0, -2))
      expect.soft(frame.reroutes.map((r) => r.run.map((s) => s.id)), "the run goes on round the corner to R2's pin").toEqual([[corner.id]])
      expect.soft(blocked, "a route was found").toBe(false)
      expect.soft(wires.some((s) => s.id === corner.id && samePlace(s.a, corner.a) && samePlace(s.b, corner.b)), "the piece round the corner was laid again").toBe(false)
      expect.soft(pinPartition(wireNets(wires, pins)), "no blocker joined").toEqual([["R1:2", "R2:1"]])
      expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
    })

    it("with nowhere to go blocks the drop", () => {
      const walls: WirePin[] = [at(9.5, 3), at(10, 2.5), at(10, 3.5)].map((at, i) => ({ key: `X${i}:1`, at }))
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(10, 0), at(14, 0))], [seg(at(4, 0), at(10, 0))], walls)
      const plan = planOf(sheet, { parts: ["R2"] })
      expect.soft(plan.frame(at(0, 3)).reroutes.length, "every jog would touch a wall, so a re-route is needed").toBe(1)
      expect.soft(plan.commit(at(0, 3)), "and none exists, so nothing is committed").toBeNull()
    })
  })

  describe("a dragged segment", () => {
    it("moves along its normal only, and its neighbours stretch", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4)], path(at(4, 1), at(7, 1), at(7, 5), at(10, 5)))
      const middle = doc.wires.find((s) => s.a.x === s.b.x)!
      const landed = new SegmentDrag(doc, wiringFor(doc), middle.id).landed(...by(1.2, 5))
      expect.soft(geometryOf(landed.doc.wires), "the upright piece one cell right").toEqual(geometryOf(path(at(4, 1), at(8, 1), at(8, 5), at(10, 5))))
    })

    it("takes its branch and the dot along, and leaves fixed pins along their axes", () => {
      const sheet = sheetOf([lead("R2", at(0, 2), at(4, 2)), lead("R1", at(0, 10), at(4, 10)), lead("R3", at(6, 6), at(10, 6))], [...path(at(4, 2), at(4, 6), at(4, 10)), seg(at(4, 6), at(6, 6))])
      const spine = sheet.wires.filter((s) => s.a.x === at(4, 0).x && s.b.x === at(4, 0).x)
      const offset = normalOffset(spine[0], { x: 1.2 * GRID, y: -2.7 * GRID })
      expect.soft(offset, "a segment moves only along its normal").toEqual(at(1, 0))
      const { wires, pins, blocked } = drag(sheet, { wires: spine.map((s) => s.id) }, offset)
      expect.soft(blocked, "the drop is clean").toBe(false)
      expect.soft(geometryOf(wires), "the spine a cell right").toEqual(geometryOf([...path(at(4, 2), at(5, 2), at(5, 6), at(5, 10), at(4, 10)), seg(at(5, 6), at(6, 6))]))
      expect.soft(sortedPoints(junctionsOf(wireNets(wires, pins))), "the dot moved with the spine").toEqual([at(5, 6)])
      expect.soft(pinPartition(wireNets(wires, pins)), "one net").toEqual(referencePartition(wires, pins))
    })

    it("leaves a pin on its own line by a dog-leg", () => {
      const sheet = sheetOf([lead("A", at(-4, 0), at(0, 0)), lead("B", at(12, 0), at(16, 0))], [seg(at(0, 0), at(6, 0), "red"), seg(at(6, 0), at(12, 0))])
      const middle = sheet.wires.find((s) => s.color === undefined)!
      const { wires } = drag(sheet, { wires: [middle.id] }, normalOffset(middle, at(0, 2)))
      expect.soft(geometryOf(wires), "out of A one step, down, along; at B a wire straight down").toEqual(
        geometryOf([seg(at(0, 0), at(1, 0), "red"), seg(at(1, 0), at(1, 2), "red"), seg(at(1, 2), at(6, 2), "red"), seg(at(6, 2), at(12, 2)), seg(at(12, 0), at(12, 2))]),
      )
    })

    it("joins two open ends of different nets, and knows it before the release", () => {
      const doc = docOf(
        [resistor("A", 0, 0), ground("G1", 3, 2), resistor("B", 14, 3), supply("V1", 13, 0, "VCC")],
        [seg(at(4, 1), at(4, 2)), seg(at(4, 1), at(6, 1)), seg(at(6, 1), at(6, 4)), seg(at(14, 2), at(14, 4)), seg(at(14, 4), at(8, 4))],
      )
      const before = wiringFor(doc)
      const upright = doc.wires.find((s) => s.a.x === at(6, 0).x && s.b.x === at(6, 0).x)!
      const drag = new SegmentDrag(doc, before, upright.id)
      expect.soft(drag.frame(...by(2, 0)).joins.length, "the join known before the release").toBe(1)
      const landed = drag.landed(...by(2, 0))
      expect.soft(netChanges(before.circuit.nets, wiringFor(landed.doc).circuit.nets).joined.length, "one join").toBe(1)
    })

    it("never lands the end it keeps on a pin on another part's pin", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 2)], [seg(at(4, 1), at(10, 1))])
      const landed = new SegmentDrag(doc, wiringFor(doc), doc.wires[0].id).landed(0, 2 * GRID)
      expect.soft(partition(landed.doc), "R1 and R2 kept apart").toEqual([])
      expect.soft(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects)), "normal form").toEqual([])
    })

    it("moves any way when it is attached to nothing", () => {
      const doc = docOf([resistor("R9", 20, 20)], [seg(at(6, 2), at(6, 10))])
      const landed = new SegmentDrag(doc, wiringFor(doc), doc.wires[0].id).landed(2 * GRID, -3 * GRID)
      expect.soft(segmentsOf(landed.doc), "the whole wire two right and three up").toEqual([[8, -1, 8, 7]])
    })

    it("takes a selected T with it whole, any way", () => {
      const doc = freeTee(8, 6)
      const selection = new Set(doc.wires.map((s) => s.id))
      const landed = new SegmentDrag(doc, wiringFor(doc), stemOf(doc).id, undefined, { selection }).landed(3 * GRID, 2 * GRID, newId)
      expect.soft(landed.refused, "nothing refused").toBeUndefined()
      expect.soft(geometryOf(landed.doc.wires), "the T three cells right and two down, shape unchanged").toEqual(geometryOf(freeTee(11, 8).wires))
    })

    it("takes a selected T off a pin, and the wire to the pin follows", () => {
      const doc = docOf([resistor("R1", 2, 5)], [
        { id: "lead", a: at(6, 6), b: at(8, 6) },
        { id: "a", a: at(8, 6), b: at(18, 6) },
        { id: "b", a: at(13, 6), b: at(13, 11) },
      ])
      const tSegments = doc.wires.filter((s) => s.a.x >= 8 * GRID && s.b.x >= 8 * GRID)
      const selection = new Set(tSegments.map((s) => s.id))
      const landed = new SegmentDrag(doc, wiringFor(doc), stemOf(doc).id, undefined, { selection }).landed(3 * GRID, 2 * GRID, newId)
      expect.soft(landed.refused, "nothing refused").toBeUndefined()
      const moved = landed.doc.wires.filter((s) => s.a.y === 8 * GRID && s.b.y === 8 * GRID)
      expect.soft(moved.length > 0, "the bar is now two rows lower").toBe(true)
      const touchesPin = landed.doc.wires.some((s) => (s.a.x === 6 * GRID && s.a.y === 6 * GRID) || (s.b.x === 6 * GRID && s.b.y === 6 * GRID))
      expect.soft(touchesPin, "a wire still ends on R1's pin").toBe(true)
    })
  })

  describe("a segment dragged with Alt", () => {
    it("leaves the wire it teed into, which closes up with no dot", () => {
      const doc = tee()
      const landed = altDrag(doc, branchOf(doc).id).landed(...by(-3, 0.2), newId)
      expect.soft(landed.at, "dropped where it was let go").toEqual(at(-3, 0))
      expect.soft(geometryOf(landed.doc.wires), "the wire three cells left, the upright whole").toEqual(geometryOf([...spine, seg(at(9, 10), at(17, 10))]))
      expect.soft(junctionsOf(viewOf(landed.doc)), "no dot left where it teed in").toEqual([])
      expect.soft(danglingEnds(viewOf(landed.doc)), "both its ends open").toEqual([at(9, 10), at(17, 10)])
      expect.soft(partition(landed.doc), "R1 and R2 still on one net").toEqual([["R1:2", "R2:1"]])
      expect.soft(normal(landed.doc), "normal form").toEqual([])
    })

    it("crosses that wire without joining it, as the band drew it", () => {
      const doc = tee()
      const drag = altDrag(doc, branchOf(doc).id)
      const frame = drag.frame(...by(3, 0))
      const landed = drag.landed(...by(3, 0), newId)
      expect.soft(geometryOf(landed.doc.wires), "the wire across the upright, the upright whole").toEqual(geometryOf([...spine, seg(at(15, 10), at(23, 10))]))
      expect.soft(junctionsOf(viewOf(landed.doc)), "no dot on the crossing").toEqual([])
      expect.soft(danglingEnds(viewOf(landed.doc)), "both its ends open").toEqual([at(15, 10), at(23, 10)])
      expect.soft(geometryOf(frame.pieces.map((p, i) => ({ id: `f${i}`, a: p.a, b: p.b }))), "the band draws exactly what the release commits").toEqual(geometryOf(landed.doc.wires))
      expect.soft(frame.blocked, "a clean offset").toBe(false)
      expect.soft(normal(landed.doc), "normal form").toEqual([])
    })

    it("goes where the pointer goes, not only across itself", () => {
      const doc = tee()
      const id = branchOf(doc).id
      const plain = new SegmentDrag(doc, wiringFor(doc), id)
      expect.soft(plain.landed(...by(-3, 0)).doc, "plain, left: nothing moves").toBe(doc)
      expect.soft(plain.landed(...by(3, 0)).doc, "plain, right: nothing moves").toBe(doc)
      const down = altDrag(doc, id).landed(...by(0, 2), newId)
      expect.soft(geometryOf(down.doc.wires), "Alt, down: its end lands on the upright two cells lower").toEqual(geometryOf(new SegmentDrag(doc, wiringFor(doc), id).landed(...by(0, 2), newId).doc.wires))
      expect.soft(junctionsOf(viewOf(down.doc)), "the dot where it meets the upright now").toEqual([at(20, 12)])
      const slant = altDrag(doc, id).landed(...by(-3, 2), newId)
      expect.soft(geometryOf(slant.doc.wires), "Alt, left and down: both at once").toEqual(geometryOf([...spine, seg(at(9, 12), at(17, 12))]))
    })

    it("goes alone and leaves its neighbours open", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4)], path(at(4, 1), at(7, 1), at(7, 5), at(10, 5)))
      const upright = doc.wires.find((s) => s.a.x === s.b.x)!
      expect.soft(new SegmentDrag(doc, wiringFor(doc), upright.id).landed(...by(-4, 3)).doc.wires.length, "plain, the same press keeps the wire whole").toBe(3)
      const drag = altDrag(doc, upright.id)
      expect.soft([...drag.touched], "the band lifts that segment and nothing else").toEqual([upright.id])
      const landed = drag.landed(...by(-4, 3), newId)
      expect.soft(geometryOf(landed.doc.wires), "the upright moved alone, both legs where they were").toEqual(geometryOf([seg(at(4, 1), at(7, 1)), seg(at(3, 4), at(3, 8)), seg(at(7, 5), at(10, 5))]))
      expect.soft(sortedPoints(danglingEnds(viewOf(landed.doc))), "the legs open where it left them, its own ends open where it landed").toEqual(sortedPoints([at(3, 4), at(3, 8), at(7, 1), at(7, 5)]))
      expect.soft(partition(landed.doc), "R1 and R2 parted").toEqual([])
      expect.soft(normal(landed.doc), "normal form").toEqual([])
    })

    it("grows no wire back to the pins it left", () => {
      const doc = docOf([resistor("R1", 10, 10), resistor("R2", 20, 10)], [seg(at(14, 11), at(20, 11))])
      const landed = altDrag(doc, doc.wires[0].id).landed(...by(0, 3), newId)
      expect.soft(geometryOf(landed.doc.wires), "the wire alone, three cells down").toEqual(geometryOf([seg(at(14, 14), at(20, 14))]))
      expect.soft(partition(landed.doc), "both pins open").toEqual([])
    })

    it("joins what its ends are dropped on, and knows it before the release", () => {
      const doc = docOf(
        [resistor("R1", 19, 2, 90), resistor("R2", 19, 14, 90), resistor("R3", 9, 20, 90), resistor("R6", 2, 15)],
        [...path(at(20, 6), at(20, 10), at(20, 14)), seg(at(10, 10), at(20, 10)), ...path(at(10, 11), at(10, 16), at(10, 20)), seg(at(6, 16), at(10, 16))],
      )
      const before = wiringFor(doc)
      const drag = new SegmentDrag(doc, before, branchOf(doc).id, undefined, { detach: true })
      expect.soft(drag.frame(...by(0, 2)).joins.length, "the join known before the release").toBe(1)
      const landed = drag.landed(...by(0, 2), newId)
      expect.soft(partition(landed.doc), "R3 and R6 joined to R1 and R2 through the dropped wire's ends").toEqual([["R1:2", "R2:1", "R3:1", "R6:2"]])
      expect.soft(netChanges(before.circuit.nets, wiringFor(landed.doc).circuit.nets).joined.length, "one join").toBe(1)
      expect.soft(normal(landed.doc), "normal form").toEqual([])
    })

    it("lands clear of another net's wire it would lie along", () => {
      const other = seg(at(6, 13), at(14, 13))
      const doc = docOf([resistor("R1", 19, 2, 90), resistor("R2", 19, 14, 90), resistor("R4", 2, 12)], [...path(at(20, 6), at(20, 10), at(20, 14)), seg(at(12, 10), at(20, 10)), other])
      const drag = altDrag(doc, branchOf(doc).id)
      expect.soft(drag.frame(...by(-4, 3)).blocked, "along R4's wire: blocked").toBe(true)
      const landed = drag.landed(...by(-4, 3), newId)
      expect.soft(landed.refused, "a drop, not a refusal").toBeUndefined()
      expect.soft(landed.at, "somewhere else").not.toEqual(at(-4, 3))
      expect.soft(drag.frame(landed.at.x, landed.at.y).blocked, "a clean offset").toBe(false)
      expect.soft(Math.abs(landed.at.x - at(-4, 3).x) + Math.abs(landed.at.y - at(-4, 3).y), "a cell away").toBe(GRID)
      expect.soft(partition(landed.doc), "R4 kept apart from R1 and R2").toEqual([["R1:2", "R2:1"]])
      expect.soft(normal(landed.doc), "normal form").toEqual([])
    })

    it("leaves a colour boundary, a corner and a socket as they were", () => {
      const coloured = docOf([resistor("R1", 19, 2, 90), resistor("R2", 19, 14, 90)], [seg(at(20, 6), at(20, 10)), { ...seg(at(20, 10), at(20, 14)), color: "red" }, seg(at(12, 10), at(20, 10))])
      const left = altDrag(coloured, branchOf(coloured).id).landed(...by(-3, 0), newId)
      expect.soft(geometryOf(left.doc.wires), "the upright still in two colours, joined where the colour changes").toEqual(geometryOf([seg(at(20, 6), at(20, 10)), { ...seg(at(20, 10), at(20, 14)), color: "red" }, seg(at(9, 10), at(17, 10))]))
      const corner = docOf([resistor("R1", 19, 2, 90), resistor("R7", 26, 9)], [...path(at(20, 6), at(20, 10), at(26, 10)), seg(at(12, 10), at(20, 10))])
      const cornerLeft = altDrag(corner, corner.wires.find((s) => s.a.y === s.b.y && Math.min(s.a.x, s.b.x) === at(12, 0).x)!.id).landed(...by(-3, 0), newId)
      expect.soft(geometryOf(cornerLeft.doc.wires), "a corner stays a corner").toEqual(geometryOf([...path(at(20, 6), at(20, 10), at(26, 10)), seg(at(9, 10), at(17, 10))]))
      expect.soft(normal(cornerLeft.doc), "normal form").toEqual([])
      const socket: WirePin = { key: "J1:1", at: at(20, 10), socket: true }
      const pins: WirePin[] = [socket, { key: "R1:1", at: at(20, 6) }, { key: "R2:1", at: at(20, 14) }]
      const wires = normalise([...path(at(20, 6), at(20, 10), at(20, 14)), seg(at(12, 10), at(20, 10))], pins, undefined, newId)
      const branch = wires.find((s) => s.a.y === s.b.y)!
      const plan = planDrag(WireSheet.of(wires, pins), new WireGraph().of(wires, pins), { pins: [], wires: [branch.id], detach: true })
      const done = plan.commit(at(-3, 0), newId)!
      const after = commitEdit(wires, pins, done.edit, newId).wires
      expect.soft(geometryOf(after), "both halves still end on the socket").toEqual(geometryOf([...path(at(20, 6), at(20, 10), at(20, 14)), seg(at(9, 10), at(17, 10))]))
      expect.soft(canonical(pinPartition(wireNets(after, pins))), "the socket still on R1's and R2's net").toEqual(canonical([["J1:1", "R1:1", "R2:1"]]))
    })

    it("is refused across a part's body", () => {
      const doc = docOf([resistor("R1", 19, 2, 90), resistor("R2", 19, 14, 90), resistor("R5", 10, 16)], [...path(at(20, 6), at(20, 10), at(20, 14)), seg(at(12, 10), at(20, 10))])
      const drag = altDrag(doc, branchOf(doc).id)
      expect.soft(drag.frame(...by(0, 7)).blocked, "over R5's body: blocked").toBe(true)
    })
  })

  describe("a dropped part", () => {
    it("keeps a straight wire attached as a Z that leaves each pin along its axis", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0)], [seg(at(4, 1), at(10, 1))])
      const landed = new PartDrag(doc, wiringFor(doc), carried("R2")).landed(...by(0, 2), newId)
      expect.soft(placeOf(landed.doc, "R2"), "R2 where it was dropped").toEqual({ x: 10, y: 2, rotation: 0, mirror: false })
      expect.soft(geometryOf(landed.doc.wires), "out of R1 one step, down, on into R2").toEqual(geometryOf(path(at(4, 1), at(5, 1), at(5, 3), at(10, 3))))
      expect.soft(partition(landed.doc), "still one net").toEqual([["R1:2", "R2:1"]])
      expect.soft(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects)), "normal form").toEqual([])
    })

    it("joins a wire that one of its pins lands on, with a dot", () => {
      const doc = docOf([resistor("R2", 0, 0), resistor("R3", 12, 0), resistor("R4", 20, 20, 90)], [seg(at(4, 1), at(12, 1))])
      const before = wiringFor(doc)
      const landed = new PartDrag(doc, before, carried("R4")).landed(...by(-13, -19), newId)
      expect.soft(junctionsOf(viewOf(landed.doc)), "the dot under R4's pin").toEqual([at(8, 1)])
      expect.soft(partition(landed.doc), "R4 on the net").toEqual([["R2:2", "R3:1", "R4:1"]])
      expect.soft(netChanges(before.circuit.nets, wiringFor(landed.doc).circuit.nets).joined, "no two nets joined").toEqual([])
    })

    it("leaves its wires behind when dragged with Alt", () => {
      const doc = docOf([resistor("A", 0, 0), resistor("B", 10, 0), resistor("C", 30, 0)], [seg(at(4, 1), at(10, 1))])
      const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["A", "B"]) }, { detach: true }).landed(0, 3 * GRID, newId)
      expect.soft(geometryOf(landed.doc.wires), "the wire where it was").toEqual(geometryOf([seg(at(4, 1), at(10, 1))]))
      expect.soft(partition(landed.doc), "the parts off it").toEqual([])
      expect.soft(sortedPoints(danglingEnds(viewOf(landed.doc))), "both ends hang where the pins were").toEqual([at(4, 1), at(10, 1)])
    })

    it("is blocked where a stretched wire would pass a foreign pin", () => {
      const sheet = sheetOf([lead("R1", at(0, 0), at(4, 0)), lead("R2", at(8, 4), at(8, 8)), lead("X", at(6, 2), at(6, -2))], path(at(4, 0), at(8, 0), at(8, 4)))
      const frame = planOf(sheet, { parts: ["R1"] }).frame(at(0, 2))
      expect.soft(frame.blocked, "the corner slides down to (8, 2) and the wire to it passes X's pin at (6, 2)").toBe(true)
      expect.soft(frame.conflicts.map((k) => k.at), "named where").toContainEqual(at(6, 2))
      expect.soft(planOf(sheet, { parts: ["R1"] }).commit(at(0, 2)), "nothing is committed").toBeNull()
      expect.soft(planOf(sheet, { parts: ["R1"] }).frame(at(0, 1)).blocked, "one cell less is clean").toBe(false)
      expect.soft(planOf(sheet, { parts: ["R1"] }).nearestClean(at(0, 2)), "and lands on the nearest clean offset").toEqual(at(0, 1))
    })

    it("joins another net's wire under its pin, but not a crossing of two", () => {
      const sheet = sheetOf([lead("A", at(0, 4), at(0, 8)), lead("B", at(10, 4), at(10, 8)), lead("C", at(5, -2), at(5, 2)), lead("D", at(5, 8), at(5, 12)), lead("R1", at(-6, 0), at(-2, 0))], [seg(at(0, 4), at(10, 4)), seg(at(5, 2), at(5, 8))])
      const before = wireNets(sheet.wires, sheet.pins)
      const onWire = planOf(sheet, { parts: ["R1"] }).frame(at(4, 4))
      expect.soft(onWire.blocked, "R1's right pin on the A–B wire").toBe(false)
      expect.soft(onWire.joins, "the join, known to the frame").toEqual([[before.netOfPin("A:1")!, before.netOfPin("R1:2") ?? "pin:R1:2"].sort()])
      const onCrossing = planOf(sheet, { parts: ["R1"] }).frame(at(7, 4))
      expect.soft(onCrossing.blocked, "R1's right pin on the crossing").toBe(true)
    })

    it("lands beside a crossing its pin was dropped on", () => {
      const doc = docOf(
        [resistor("A", -4, 4), resistor("B", 10, 4), resistor("C", 4, -4, 90), resistor("D", 4, 10, 90), resistor("R1", 14, 10)],
        [seg(at(0, 5), at(10, 5)), seg(at(5, 0), at(5, 10))],
      )
      const drag = new PartDrag(doc, wiringFor(doc), carried("R1"))
      expect.soft(drag.blocked(...by(-13, -6)), "R1's right pin on the crossing").toBe(true)
      const landed = drag.landed(...by(-13, -6), newId)
      expect.soft(landed.at, "somewhere else").not.toEqual(at(-13, -6))
      expect.soft(drag.blocked(landed.at.x, landed.at.y), "a clean offset").toBe(false)
      expect.soft(partition(landed.doc).some((g) => g.includes("A:2") && g.includes("C:2")), "the crossing's nets kept apart").toBe(false)
    })

    it("lands though a wire finds no way: the wire stays where it was and is named", () => {
      const fence = [seg(at(9.5, 5), at(7, 5)), seg(at(10, 4.5), at(10, 2.5)), seg(at(10, 5.5), at(10, 8))]
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0)], [seg(at(4, 1), at(10, 1)), ...fence])
      const drag = new PartDrag(doc, wiringFor(doc), carried("R2"))
      expect.soft(drag.blocked(...by(0, 4)), "the offset itself is not blocked").toBe(false)
      const landed = drag.landed(...by(0, 4), newId)
      expect.soft(landed.at, "dropped where it was let go").toEqual(at(0, 4))
      expect.soft(placeOf(landed.doc, "R2"), "R2 moved").toEqual({ x: 10, y: 4, rotation: 0, mirror: false })
      expect.soft(landed.unlaid.map((u) => [u.pin, u.kept]), "R2's wire named as not laid, and kept where it was").toEqual([["R2:1", true]])
      expect.soft(geometryOf(landed.doc.wires), "the wire where it was, the fence untouched").toEqual(geometryOf([seg(at(4, 1), at(10, 1)), ...fence]))
      expect.soft(partition(landed.doc), "no net joined to the fence, and R2's pin left open rather than wired through it").toEqual([])
      expect.soft(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects)), "normal form").toEqual([])
    })

    it("is refused when an unlaid wire would touch a carried pin of another net", () => {
      const fence = [seg(at(9.5, 5), at(7, 5)), seg(at(10, 4.5), at(10, 2.5)), seg(at(10, 5.5), at(10, 8))]
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0), resistor("R5", 6, -7, 90)], [seg(at(4, 1), at(10, 1)), ...fence])
      const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R2", "R5"]) }).landed(0, 4 * GRID, newId)
      expect.soft(landed.refused, "refused").toBeDefined()
      expect.soft(landed.doc, "nothing changed").toBe(doc)
    })

    it("draws and commits nothing once the document has moved on under it", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0)], [seg(at(4, 1), at(10, 1))])
      const graph = new WireGraph()
      const drag = new PartDrag(doc, wiringOf(graph, doc), { objects: new Set(["R2"]) })
      const changed = { ...doc, wires: doc.wires.map((s) => ({ ...s, color: "red" as const })) }
      wiringOf(graph, changed)
      expect.soft(() => drag.frame(0, 2 * GRID), "no throw").not.toThrow()
      expect.soft(drag.frame(0, 2 * GRID).pieces, "nothing drawn").toEqual([])
      expect.soft(drag.landed(0, 2 * GRID).refused, "nothing committed").toBeDefined()
    })
  })

  it("joins or splits no net by itself in 1200 random drags", () => {
    const wrong: string[] = []
    const same = (what: string, got: unknown, want: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
    }
    const tally = { clean: 0, rerouted: 0, routeless: 0, blockedOnCrossing: 0, blocked: 0 }
    for (let seed = 1; seed <= 400; seed++) {
      const { sheet, parts } = randomCase(seed)
      const rng = random(seed * 7919)
      for (let attempt = 0; attempt < 3; attempt++) {
        const carried = [rng.pick(parts), ...(rng.chance(0.3) ? [rng.pick(parts)] : [])]
        const offset = at(rng.int(-3, 3), rng.int(-3, 3))
        const where = `seed ${seed}, ${carried.join("+")} by (${offset.x / GRID}, ${offset.y / GRID})`
        const plan = planOf(sheet, { parts: carried })
        const frame = plan.frame(offset)
        for (const p of frame.pieces) same(`${where}: ${p.id} is horizontal or vertical`, (p.a.x === p.b.x) !== (p.a.y === p.b.y), true)
        const oracle = expectedAfter(sheet, frame)
        const stationary = sheet.wires.filter((s) => !frame.replaced.has(s.id))
        if (frame.blocked) {
          const unreal = frame.conflicts.filter((k) => !realContact(k, sheet, frame))
          same(`${where}: every conflict that blocks the offset is a real contact with another net`, unreal, [])
          if (oracle.blocked) tally.blockedOnCrossing++
          else tally.blocked++
          continue
        }
        same(`${where}: a pin on a crossing is blocked`, oracle.blocked, false)
        const done = plan.commit(offset, newId)
        if (!done) {
          tally.routeless++
          continue
        }
        const moved = new Map(done.pins.map((p) => [p.key, p]))
        const pins = sheet.pins.map((p) => moved.get(p.key) ?? p)
        const result = commitEdit(sheet.wires, pins, done.edit, newId).wires
        same(`${where}: normal form`, normalFormViolations(result, pins), [])
        same(`${where}: the graph agrees with the brute force`, canonical(pinPartition(wireNets(result, pins))), canonical(referencePartition(result, pins)))
        same(`${where}: no net joined or split but where a carried pin landed`, canonical(referencePartition(result, pins)), oracle.partition)
        if (frame.reroutes.length) tally.rerouted++
        else {
          tally.clean++
          const drawn = normalise([...stationary, ...frame.pieces.map((p) => ({ id: p.id, a: p.a, b: p.b, ...(p.color ? { color: p.color } : {}) }))], pins, undefined, newId)
          same(`${where}: what the frame draws is what the release commits`, geometryOf(drawn), geometryOf(result))
        }
        const back = planDrag(WireSheet.of(result, pins), wireNets(result, pins), { pins: keysOf(sheet, carried), heading: (key) => sheet.headings.get(key) }).commit(at(-offset.x / GRID, -offset.y / GRID), newId)
        if (!back || done.joins.length) continue
        const home = new Map(back.pins.map((p) => [p.key, p]))
        const pinsHome = pins.map((p) => home.get(p.key) ?? p)
        const returned = commitEdit(result, pinsHome, back.edit, newId).wires
        same(`${where}: dragged back, the circuit it started from`, canonical(referencePartition(returned, pinsHome)), canonical(referencePartition(sheet.wires, sheet.pins)))
      }
    }
    expect(wrong).toEqual([])
    expect(tally.clean, `most drags land clean: ${JSON.stringify(tally)}`).toBeGreaterThan(700)
  })
})
