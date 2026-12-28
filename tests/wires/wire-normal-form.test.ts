import { describe, expect, it } from "vitest"
import type { Point } from "@/schematic/types"
import type { WireColorKey } from "@/schematic/wire-colors"
import { pinsOf } from "@/schematic/wire-edits"
import { danglingEnds, junctionsOf, pinPartition, WireGraph, wireNets } from "@/schematic/wires/graph"
import { commitEdit, normalise } from "@/schematic/wires/normal-form"
import { HALF_CELL, type WirePin, type WireSegment } from "@/schematic/wires/segment"
import { partitionDocuments } from "../lib/partition-documents"
import { canonical } from "../lib/pin-partition"
import { at, partition, path, seg, viewOf } from "../lib/wire-bench"
import { bruteDangling, bruteJunctions, counter, geometryOf, normalFormViolations, paintOf, random, referencePartition, sortedPoints } from "../lib/wire-reference"

const pin = (key: string, at: Point, socket = false): WirePin => ({ key, at, socket })
const ids = () => counter("n")

function commit(before: readonly WireSegment[], pins: readonly WirePin[], added: readonly WireSegment[], removed: readonly WireSegment[] = []) {
  const gone = new Set(removed.map((s) => s.id))
  const raw = [...before.filter((s) => !gone.has(s.id)), ...added]
  return { raw, wires: normalise(raw, pins, { segments: [...added, ...removed] }, ids()) }
}

type Edit = { added: WireSegment[]; removed: WireSegment[]; moved: Point[] }

const COLORS: (WireColorKey | undefined)[] = [undefined, undefined, undefined, "red", "blue"]
const SIDE = 10

type MovingPin = { key: string; at: Point; socket: boolean }

function randomEdit(rng: ReturnType<typeof random>, wires: readonly WireSegment[], pins: MovingPin[], fresh: () => string): Edit {
  const at = (x: number, y: number): Point => ({ x: Math.max(0, Math.min(SIDE, x)) * HALF_CELL, y: Math.max(0, Math.min(SIDE, y)) * HALF_CELL })
  const lattice = () => at(rng.int(0, SIDE), rng.int(0, SIDE))
  const color = () => rng.pick(COLORS)
  const seg = (a: Point, b: Point, colour = color()): WireSegment => (colour ? { id: fresh(), a, b, color: colour } : { id: fresh(), a, b })
  const run = (from: Point) => {
    const length = rng.int(1, 6) * (rng.chance(0.5) ? 1 : -1)
    return rng.chance(0.5) ? at(from.x / HALF_CELL + length, from.y / HALF_CELL) : at(from.x / HALF_CELL, from.y / HALF_CELL + length)
  }
  const inside = (s: WireSegment): Point => {
    const t = rng.next()
    return at(Math.round((s.a.x + (s.b.x - s.a.x) * t) / HALF_CELL), Math.round((s.a.y + (s.b.y - s.a.y) * t) / HALF_CELL))
  }
  const none: Edit = { added: [], removed: [], moved: [] }
  const kind = rng.int(0, 9)
  if (kind === 0 && wires.length) return { ...none, removed: [rng.pick(wires)] }
  if (kind === 1) {
    const moving = rng.pick(pins)
    const was = moving.at
    moving.at = lattice()
    return { ...none, moved: [was, moving.at] }
  }
  if (kind === 2 && wires.length) {
    const old = rng.pick(wires)
    return { ...none, removed: [old], added: [seg(old.a, old.b)] }
  }
  if (kind === 3 && wires.length) {
    const from = rng.pick(wires.flatMap((s) => [s.a, s.b]))
    return { ...none, added: [seg(from, run(from))] }
  }
  if (kind === 4 && wires.length) {
    const from = inside(rng.pick(wires))
    return { ...none, added: [seg(from, run(from))] }
  }
  if (kind === 5 && wires.length) {
    const along = rng.pick(wires)
    return { ...none, added: [seg(inside(along), inside(along))] }
  }
  if (kind === 6) {
    const from = rng.chance(0.5) ? rng.pick(pins).at : lattice()
    const corner = run(from)
    const to = corner.y === from.y ? at(corner.x / HALF_CELL, corner.y / HALF_CELL + rng.int(-5, 5)) : at(corner.x / HALF_CELL + rng.int(-5, 5), corner.y / HALF_CELL)
    const colour = color()
    return { ...none, added: [seg(from, corner, colour), seg(corner, to, colour)] }
  }
  if (kind === 7 && wires.length > 1) {
    const doomed = new Set<WireSegment>()
    for (let i = rng.int(1, 3); i > 0; i--) doomed.add(rng.pick(wires))
    return { ...none, removed: [...doomed] }
  }
  const from = rng.chance(0.4) ? rng.pick(pins).at : lattice()
  return { ...none, added: [seg(from, run(from))] }
}

function untouchedBy(edit: Edit, before: readonly WireSegment[]): WireSegment[] {
  const points = [...edit.moved, ...edit.added.flatMap((s) => [s.a, s.b]), ...edit.removed.flatMap((s) => [s.a, s.b])]
  const on = (s: WireSegment, p: Point) =>
    s.a.y === s.b.y ? p.y === s.a.y && p.x >= Math.min(s.a.x, s.b.x) && p.x <= Math.max(s.a.x, s.b.x) : p.x === s.a.x && p.y >= Math.min(s.a.y, s.b.y) && p.y <= Math.max(s.a.y, s.b.y)
  const overlaps = (s: WireSegment, t: WireSegment) => {
    if (t.a.x === t.b.x && t.a.y === t.b.y) return false
    const flatS = s.a.y === s.b.y
    const flatT = t.a.y === t.b.y
    if (flatS !== flatT) return false
    if (flatS ? s.a.y !== t.a.y : s.a.x !== t.a.x) return false
    const k = (p: Point) => (flatS ? p.x : p.y)
    return Math.max(k(s.a), k(s.b)) >= Math.min(k(t.a), k(t.b)) && Math.min(k(s.a), k(s.b)) <= Math.max(k(t.a), k(t.b))
  }
  const removed = new Set(edit.removed)
  return before.filter((s) => !removed.has(s) && !points.some((p) => on(s, p)) && !edit.added.some((t) => overlaps(s, t)))
}

describe("the normal form of wires", () => {
  it("splits a wire where another ends on its interior, and the point is a junction", () => {
    const pins = [pin("R1:2", at(0, 0)), pin("R2:1", at(8, 0)), pin("R3:1", at(4, 4))]
    const spine = seg(at(0, 0), at(8, 0))
    const { wires } = commit([spine], pins, [seg(at(4, 4), at(4, 0))])
    expect.soft(geometryOf(wires), "the spine in two at the branch").toEqual(geometryOf([seg(at(0, 0), at(4, 0)), seg(at(4, 0), at(8, 0)), seg(at(4, 0), at(4, 4))]))
    expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
    expect.soft(junctionsOf(wireNets(wires, pins)), "the dot").toEqual([at(4, 0)])
    expect.soft(pinPartition(wireNets(wires, pins)), "one net").toEqual([["R1:2", "R2:1", "R3:1"]])
  })

  it("merges a wire drawn along its own net into it, with a dot on the pin between", () => {
    const pins = [pin("R2:2", at(2, 4)), pin("R1:1", at(6, 4)), pin("R3:1", at(10, 4))]
    const { wires } = commit([seg(at(2, 4), at(6, 4))], pins, [seg(at(2, 4), at(10, 4))])
    expect.soft(geometryOf(wires), "R2 to R1's pin, R1's pin to R3").toEqual(geometryOf([seg(at(2, 4), at(6, 4)), seg(at(6, 4), at(10, 4))]))
    expect.soft(normalFormViolations(wires, pins), "normal form").toEqual([])
    expect.soft(junctionsOf(wireNets(wires, pins)), "a dot on R1's pin").toEqual([at(6, 4)])
  })

  it("leaves a bend as it is when a pin lands on it, and the pin makes it a dot", () => {
    const bend = path(at(0, 0), at(4, 0), at(4, 4))
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(4, 4)), pin("R1:1", at(4, 0))]
    const wires = normalise(bend, pins, { points: [at(4, 0)] }, ids())
    expect.soft(wires, "nothing to split: the corner is already a vertex").toBe(bend)
    expect.soft(junctionsOf(wireNets(wires, pins)), "the dot").toEqual([at(4, 0)])
  })

  it("keeps two collinear wires of different colours apart and merges two of one colour", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(8, 0))]
    const red = seg(at(0, 0), at(4, 0), "red")
    const blue = seg(at(4, 0), at(8, 0), "blue")
    const { wires: coloured } = commit([red], pins, [blue])
    expect.soft(geometryOf(coloured), "the colour boundary is a vertex").toEqual(geometryOf([red, blue]))
    expect.soft(normalFormViolations(coloured, pins), "normal form").toEqual([])
    expect.soft(junctionsOf(wireNets(coloured, pins)), "and no dot").toEqual([])
    const { wires: plain } = commit([seg(at(0, 0), at(4, 0), "red")], pins, [seg(at(4, 0), at(8, 0), "red")])
    expect.soft(geometryOf(plain), "one red wire").toEqual(geometryOf([seg(at(0, 0), at(8, 0), "red")]))
  })

  it("is pure and has the normal document as its fixed point, so undo is exact", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(8, 0)), pin("C:1", at(4, 4))]
    const before = normalise([seg(at(0, 0), at(8, 0))], pins, undefined, ids())
    const saved = JSON.stringify(before)
    const { wires: after } = commit(before, pins, [seg(at(4, 4), at(4, 0))])
    expect.soft(JSON.stringify(before), "the edit did not touch the document it started from").toBe(saved)
    expect.soft(normalise(after, pins, undefined, ids()), "redo lands on a fixed point").toBe(after)
    expect.soft(normalise(before, pins, undefined, ids()), "undo lands on a fixed point").toBe(before)
  })

  it("leaves no vertex where a wire started along the wire it runs on", () => {
    const pins = [pin("R2:2", at(2, 4)), pin("R1:1", at(6, 4)), pin("R3:1", at(10, 0))]
    const spine = seg(at(2, 4), at(6, 4))
    const { raw, wires } = commit([spine], pins, path(at(3, 4), at(6, 4), at(10, 4), at(10, 0)))
    expect.soft(geometryOf(wires), "no vertex left where the new wire started").toEqual(geometryOf([spine, ...path(at(6, 4), at(10, 4), at(10, 0))]))
    expect.soft(wires.find((s) => s.id === spine.id), "the old wire keeps its identity").toBe(spine)
    expect.soft(junctionsOf(wireNets(wires, pins)), "the dot where the new wire leaves").toEqual([at(6, 4)])
    expect.soft(pinPartition(wireNets(wires, pins)), "the same circuit as the raw drawing").toEqual(referencePartition(raw, pins))
  })

  it("splits a wire where one drawn along it turns off", () => {
    const pins = [pin("R2:2", at(2, 4)), pin("R1:1", at(6, 4)), pin("R3:1", at(4, 0))]
    const { wires } = commit([seg(at(2, 4), at(6, 4))], pins, path(at(3, 4), at(4, 4), at(4, 0)))
    expect.soft(geometryOf(wires), "the spine split where the wire leaves").toEqual(geometryOf([seg(at(2, 4), at(4, 4)), seg(at(4, 4), at(6, 4)), seg(at(4, 4), at(4, 0))]))
    expect.soft(junctionsOf(wireNets(wires, pins)), "the dot at the leaving point").toEqual([at(4, 4)])
  })

  it("makes an end dropped on an open end a bend, or one straight wire, never a dot", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(4, 4)), pin("C:1", at(8, 0))]
    const stub = seg(at(0, 0), at(4, 0))
    const { wires: bent } = commit([stub], pins, [seg(at(4, 4), at(4, 0))])
    expect.soft(geometryOf(bent), "a corner").toEqual(geometryOf([stub, seg(at(4, 4), at(4, 0))]))
    expect.soft(junctionsOf(wireNets(bent, pins)), "no dot at the corner").toEqual([])
    expect.soft(danglingEnds(wireNets(bent, pins)), "no dangling end").toEqual([])
    const { wires: straight } = commit([stub], pins, [seg(at(8, 0), at(4, 0))])
    expect.soft(geometryOf(straight), "collinear: one wire").toEqual(geometryOf([seg(at(0, 0), at(8, 0))]))
  })

  it("passes a board's socket, and stops at one that a wire ends on", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(8, 0)), pin("U1:P1", at(4, 0), true)]
    const passing = normalise(path(at(0, 0), at(2, 0), at(8, 0)), pins, undefined, ids())
    expect.soft(geometryOf(passing), "one wire past the socket").toEqual(geometryOf([seg(at(0, 0), at(8, 0))]))
    expect.soft(pinPartition(wireNets(passing, pins)), "the socket is not on the net").toEqual([["A:1", "B:1"]])
    const ending = normalise(path(at(0, 0), at(4, 0), at(8, 0)), pins, undefined, ids())
    expect.soft(geometryOf(ending), "two wires meeting on the socket").toEqual(geometryOf(path(at(0, 0), at(4, 0), at(8, 0))))
    expect.soft(pinPartition(wireNets(ending, pins)), "the socket is on the net").toEqual([["A:1", "B:1", "U1:P1"]])
    expect.soft(junctionsOf(wireNets(ending, pins)), "two wires on a socket: the dot inside its ring").toEqual([at(4, 0)])
    const symbol = [pin("A:1", at(0, 0)), pin("B:1", at(8, 0)), pin("R1:1", at(4, 0))]
    const across = normalise([seg(at(0, 0), at(8, 0))], symbol, undefined, ids())
    expect.soft(geometryOf(across), "a symbol's pin on a wire splits it (N3)").toEqual(geometryOf(path(at(0, 0), at(4, 0), at(8, 0))))
  })

  it("leaves a crossing alone and joins four ends at a point", () => {
    const pins = [pin("A:1", at(0, 2)), pin("B:1", at(4, 2)), pin("C:1", at(2, 0)), pin("D:1", at(2, 4))]
    const crossing = normalise([seg(at(0, 2), at(4, 2)), seg(at(2, 0), at(2, 4))], pins, undefined, ids())
    expect.soft(crossing.length, "two wires").toBe(2)
    expect.soft(pinPartition(wireNets(crossing, pins)), "two nets").toEqual([["A:1", "B:1"], ["C:1", "D:1"]])
    const fourWay = normalise([...path(at(0, 2), at(2, 2), at(4, 2)), seg(at(2, 0), at(2, 4))], pins, undefined, ids())
    expect.soft(fourWay.length, "two collinear ends on a crossing split the crossing wire too").toBe(4)
    expect.soft(pinPartition(wireNets(fourWay, pins)), "one net").toEqual([["A:1", "B:1", "C:1", "D:1"]])
    expect.soft(junctionsOf(wireNets(fourWay, pins)), "a dot").toEqual([at(2, 2)])
  })

  it("drops zero-length pieces and refuses an end off the half-cell lattice", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(4, 0))]
    expect.soft(geometryOf(normalise([seg(at(0, 0), at(4, 0)), seg(at(2, 0), at(2, 0))], pins, undefined, ids())), "a point is no wire").toEqual(geometryOf([seg(at(0, 0), at(4, 0))]))
    expect.soft(() => normalise([seg({ x: 5, y: 0 }, at(1, 0))], pins), "off the lattice").toThrow(/off the half-cell lattice/)
    expect.soft(geometryOf(normalise([seg({ x: HALF_CELL, y: 0 }, at(2, 0))], pins, undefined, ids())), "a half cell is on it").toEqual([`(1, 0)→(4, 0)`])
  })

  it("keeps a split wire's id on its first piece, with its direction and place", () => {
    const x = seg(at(0, 4), at(4, 4))
    const backwards = seg(at(8, 0), at(0, 0))
    const y = seg(at(0, 8), at(4, 8))
    const pins = [pin("R1:1", at(4, 0))]
    const out = normalise([x, backwards, y], pins, undefined, ids())
    expect.soft(out.map((s) => s.id), "order and ids").toEqual([x.id, backwards.id, "n1", y.id])
    expect.soft(out[1], "the first piece along the line keeps the id, running right to left like the wire").toEqual({ id: backwards.id, a: at(4, 0), b: at(0, 0) })
    expect.soft(out[2], "the second piece, the same way").toEqual({ id: "n1", a: at(8, 0), b: at(4, 0) })
    expect.soft(out[0], "an untouched neighbour is the same object").toBe(x)
  })

  it("refuses a pin on a wire but off the half-cell lattice", () => {
    expect.soft(() => normalise([seg(at(0, 0), at(4, 0))], [pin("X:1", { x: 30, y: 0 })]), "a pin at 30 px").toThrow(/off the half-cell lattice/)
    expect.soft(normalise([seg(at(0, 0), at(4, 0))], [pin("X:1", { x: 30, y: 5 })], undefined, ids()).length, "off the lattice and off the wire: no harm").toBe(1)
    const gap = [seg(at(0, 0), at(1, 0)), seg(at(2, 0), at(3, 0))]
    expect.soft(normalise(gap, [pin("X:1", { x: 30, y: 0 })], undefined, ids()), "in the gap between two wires on its line: no harm").toBe(gap)
    expect.soft(normalise(gap, [pin("X:1", { x: 30, y: 0 })], { segments: gap }, ids()), "the same, local").toBe(gap)
    const column = [seg(at(0, 0), at(0, 1)), seg(at(0, 2), at(0, 3))]
    expect.soft(normalise(column, [pin("X:1", { x: 0, y: 30 })], undefined, ids()), "in a vertical gap").toBe(column)
  })

  it("touches only the wires through the points an edit changed", () => {
    const pins: WirePin[] = []
    const sheet: WireSegment[] = []
    for (let row = 0; row < 200; row++) for (let col = 0; col < 10; col++) sheet.push(seg(at(col * 6, row * 2), at(col * 6 + 4, row * 2)))
    const added = seg(at(2, 100), at(2, 101))
    const wires = normalise([...sheet, added], pins, { segments: [added] }, ids())
    const same = sheet.filter((s) => wires.includes(s)).length
    expect.soft(same, "2 000 wires, one split by the new branch").toBe(sheet.length - 1)
    expect.soft(wires.length, "the split wire is two now, plus the branch").toBe(sheet.length + 2)
    expect.soft(normalise(sheet, pins, { segments: [] }, ids()), "nothing touched: the same array").toBe(sheet)
  })

  it("lists as a delta only what differs", () => {
    const a = seg(at(0, 0), at(4, 0))
    const again = commitEdit([a], [], { remove: [a], add: [a] }, ids())
    expect.soft({ added: again.added, removed: again.removed }, "removed and put back").toEqual({ added: [], removed: [] })
    const twice = commitEdit([a], [], { remove: [a, a] }, ids())
    expect.soft(twice.removed, "removed twice, listed once").toEqual([a])
  })

  it("holds after every random edit, locally as globally, with the circuit as drawn", () => {
    const wrong: string[] = []
    const same = (what: string, got: unknown, want: unknown) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)
    }
    const SEQUENCES = 120
    const STEPS = 40
    let checked = 0
    for (let seed = 1; seed <= SEQUENCES; seed++) {
      const rng = random(seed)
      const fresh = counter(`s${seed}-`)
      const pins: MovingPin[] = Array.from({ length: 6 }, (_, i) => ({ key: `P${i}:1`, at: { x: rng.int(0, SIDE) * HALF_CELL, y: rng.int(0, SIDE) * HALF_CELL }, socket: i >= 4 }))
      const graph = new WireGraph()
      const deltaGraph = new WireGraph()
      let wires: readonly WireSegment[] = []
      let lastPins: WirePin[] = []
      for (let step = 0; step < STEPS; step++) {
        const edit = randomEdit(rng, wires, pins, fresh)
        const livePins = pins.map((p) => ({ ...p, at: { ...p.at } }))
        const gone = new Set(edit.removed.map((s) => s.id))
        const raw = [...wires.filter((s) => !gone.has(s.id)), ...edit.added]
        const local = normalise(raw, livePins, { segments: [...edit.added, ...edit.removed], points: edit.moved }, fresh)
        const global = normalise(raw, livePins, undefined, counter("g"))
        const where = `seed ${seed} step ${step}`
        const problems = normalFormViolations(local, livePins)
        same(`${where}: normal form`, problems, [])
        same(`${where}: local and global agree`, geometryOf(local), geometryOf(global))
        same(`${where}: idempotent`, normalise(local, livePins, undefined, counter("i")) === local, true)
        same(`${where}: every stretch keeps the colour of the wire that was there first`, Object.entries(paintOf(local)).sort(), Object.entries(paintOf(raw)).sort())
        const nets = graph.of(local, livePins)
        const fresher = wireNets(local, livePins)
        const want = referencePartition(raw, livePins)
        same(`${where}: the graph kept up to date gives the raw drawing's circuit`, canonical(pinPartition(nets)), want)
        same(`${where}: a graph built afresh gives it too`, canonical(pinPartition(fresher)), want)
        same(`${where}: dots`, sortedPoints(junctionsOf(nets)), bruteJunctions(local, livePins))
        same(`${where}: dangling ends`, sortedPoints(danglingEnds(nets)), bruteDangling(local, livePins))
        for (const s of local) same(`${where}: ${s.id} on a net`, nets.netOfSegment(s.id) !== undefined, true)
        const committed = commitEdit(wires, livePins, { add: edit.added, remove: edit.removed, points: edit.moved }, counter(`c${seed}-${step}-`))
        same(`${where}: committing gives the same document`, geometryOf(committed.wires), geometryOf(local))
        const moved = (p: WirePin, q: WirePin | undefined) => !q || q.at.x !== p.at.x || q.at.y !== p.at.y
        const viaDelta = deltaGraph.apply({ added: committed.added, removed: committed.removed, pinsAdded: livePins.filter((p) => moved(p, lastPins.find((q) => q.key === p.key))), pinsRemoved: lastPins.filter((p) => moved(p, livePins.find((q) => q.key === p.key))) })
        same(`${where}: the graph fed the edit's delta`, canonical(pinPartition(viaDelta)), want)
        same(`${where}: its dots`, sortedPoints(junctionsOf(viaDelta)), bruteJunctions(committed.wires, livePins))
        lastPins = livePins
        const kept = untouchedBy(edit, wires)
        same(`${where}: wires the edit does not reach are the same objects`, kept.filter((s) => !local.includes(s)).map((s) => s.id), [])
        if (problems.length) break
        wires = committed.wires
        checked++
      }
    }
    expect(wrong).toEqual([])
    expect(checked, "every edit of every sequence checked").toBe(SEQUENCES * STEPS)
  })

  it("holds for every example and stored file, with the nets a brute force finds", { tags: ["slow"] }, async () => {
    for (const { name, doc } of await partitionDocuments()) {
      const pins = pinsOf(doc.objects)
      expect.soft(normalFormViolations(doc.wires, pins), `${name}: normal form`).toEqual([])
      expect.soft(canonical(pinPartition(viewOf(doc))), `${name}: the graph agrees with the brute-force reference`).toEqual(partition(doc))
    }
  })
})
