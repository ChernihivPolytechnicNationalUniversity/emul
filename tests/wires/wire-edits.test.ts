import { describe, expect, it } from "vitest"
import type { HdlNetlist } from "emul-shared/hdl"
import { builder } from "@/schematic/builder"
import { GRID, objectRect, type Point } from "@/schematic/geometry"
import { withLibrary } from "@/schematic/registry"
import { pinKey, type HdlModule, type PlacedObject, type Schematic } from "@/schematic/types"
import { pasteLanding, pastedInto } from "@/schematic/use-schematic"
import { laysClear } from "@/schematic/wire-draw"
import { clipOf, connectPins, moved, nearestOn, pinsOf, placedObject, recoloured, removed, reoriented, tapWireAt, travellingWires, wiringOf, withModule } from "@/schematic/wire-edits"
import { chainOf } from "@/schematic/wire-select"
import { danglingEnds, junctionsOf, WireGraph } from "@/schematic/wires/graph"
import { normalise } from "@/schematic/wires/normal-form"
import type { WireSegment } from "@/schematic/wires/segment"
import counter from "../data/hdl/counter.json"
import counter2 from "../data/hdl/counter2.json"
import { netChanges } from "../lib/net-changes"
import { at, cell, docOf, ground, newId, part, partition, pinAt, resistor, seg, viewOf, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations, sortedPoints } from "../lib/wire-reference"

const c = (v: number) => v * GRID
const wire = (id: string, a: Point, b: Point, color?: WireSegment["color"]): WireSegment => ({ id, a, b, ...(color && { color }) })

function spineThroughR1() {
  const r1 = resistor("R1", 8, 0, 90)
  const tap = pinAt(r1, "2")
  const r2 = resistor("R2", 0, 0)
  const r3 = resistor("R3", 0, 0)
  const left: PlacedObject = { ...r2, x: r2.x + tap.x - c(4) - pinAt(r2, "2").x, y: r2.y + tap.y - pinAt(r2, "2").y }
  const right: PlacedObject = { ...r3, x: r3.x + tap.x + c(4) - pinAt(r3, "1").x, y: r3.y + tap.y - pinAt(r3, "1").y }
  const doc: Schematic = { objects: [r1, left, right], wires: [wire("a", pinAt(left, "2"), tap), wire("b", tap, pinAt(right, "1"))], parts: {} }
  return { doc, r1, left, right, tap }
}

function pointsOf(doc: Schematic, id: string) {
  const points = wiringFor(doc).runs.find((r) => r.segments.some((s) => s.id === id))!.points
  return points[0].x > points.at(-1)!.x ? points.toReversed() : points
}

const endsAt = (doc: Schematic, p: Point) => doc.wires.filter((w) => (w.a.x === p.x && w.a.y === p.y) || (w.b.x === p.x && w.b.y === p.y)).length

describe("wire edits", () => {
  describe("deleting", () => {
    it("merges the two halves of a spine when the part between them goes", () => {
      const { doc, r1, left, right } = spineThroughR1()
      expect.soft(junctionsOf(viewOf(doc)).map(cell), "before: a dot on R1's pin").toEqual([cell(pinAt(r1, "2"))])
      const after = removed(doc, new Set([r1.id]), new Set(), newId)
      expect.soft(after.objects.map((o) => o.id), "R1 gone").toEqual([left.id, right.id])
      expect.soft(after.wires.map((s) => [cell(s.a), cell(s.b)].sort()), "one straight segment").toEqual([[cell(pinAt(left, "2")), cell(pinAt(right, "1"))].sort()])
      expect.soft(junctionsOf(viewOf(after)), "no dot").toEqual([])
      expect.soft(partition(after), "R2 and R3 still joined").toEqual([["R2:2", "R3:1"]])
    })

    it("leaves a wire hanging where its part was, and drops the part's state", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 10, 0)
      const doc: Schematic = { objects: [r1, r2], wires: [wire("w", pinAt(r1, "2"), pinAt(r2, "1"))], parts: { "R2:SW": { on: true }, "R1:SW": { on: false } } }
      const after = removed(doc, new Set([r2.id]), new Set(), newId)
      expect.soft(after.wires, "the wire stays").toEqual(doc.wires)
      expect.soft(danglingEnds(viewOf(after)).map(cell), "its end hangs where R2's pin was").toEqual([cell(pinAt(r2, "1"))])
      expect.soft(Object.keys(after.parts), "R2's state gone").toEqual(["R1:SW"])
    })

    it("splits a net and turns both dots into bends when the segment between them goes", () => {
      const doc = docOf(
        [resistor("R1", 0, 0), resistor("R2", 2, 4, 90), resistor("R3", 16, 0), resistor("R4", 9, 4, 90)],
        [seg(at(4, 1), at(16, 1)), seg(at(3, 4), at(3, 3)), seg(at(3, 3), at(6, 3)), seg(at(6, 3), at(6, 1)), seg(at(10, 4), at(10, 1))],
      )
      const before = wiringFor(doc)
      expect.soft(sortedPoints(junctionsOf(before.view)), "two dots").toEqual([at(6, 1), at(10, 1)])
      const between = doc.wires.find((s) => s.a.y === c(1) && s.b.y === c(1) && Math.min(s.a.x, s.b.x) === c(6))!
      const after = removed(doc, new Set(), new Set([between.id]), newId)
      expect.soft(junctionsOf(viewOf(after)), "no dot left").toEqual([])
      const change = netChanges(before.circuit.nets, wiringFor(after).circuit.nets)
      expect.soft(change.split.length, "one net split").toBe(1)
    })

    it("takes a whole branch with its dot, and the spine is one wire again", () => {
      const doc = docOf([resistor("R2", 0, 0), resistor("R3", 12, 0), resistor("R1", 7, 4, 90)], [seg(at(4, 1), at(12, 1)), seg(at(8, 4), at(8, 3), "red"), seg(at(8, 3), at(8, 1), "blue")])
      const wiring = wiringFor(doc)
      const branch = doc.wires.find((s) => s.color === "red")!
      const after = removed(doc, new Set(), new Set(chainOf(wiring, branch.id)), newId)
      expect.soft(geometryOf(after.wires), "the spine, whole again").toEqual(geometryOf([seg(at(4, 1), at(12, 1))]))
      expect.soft(junctionsOf(viewOf(after)), "no dot").toEqual([])
    })
  })

  describe("moving", () => {
    it("leaves the wires of a part moved alone where they were", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 10, 0)
      const doc: Schematic = { objects: [r1, r2], wires: [wire("w", pinAt(r1, "2"), pinAt(r2, "1"))], parts: {} }
      const after = moved(doc, new Map([[r2.id, { x: r2.x, y: r2.y }]]), 0, c(6), newId)
      expect.soft(after.wires, "the wire where it was").toEqual(doc.wires)
      expect.soft(partition(after), "nothing joined").toEqual([])
      expect.soft(danglingEnds(viewOf(after)).map(cell), "one end dangling").toEqual([cell(pinAt(r2, "1"))])
    })

    it("carries the wiring between the parts it moves, and nothing that leads elsewhere", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 10, 0)
      const r3 = resistor("R3", 30, 0)
      const doc: Schematic = { objects: [r1, r2, r3], wires: [wire("between", pinAt(r1, "2"), pinAt(r2, "1")), wire("away", pinAt(r2, "2"), pinAt(r3, "1"))], parts: {} }
      expect.soft([...travellingWires(doc, new Set([r1.id, r2.id]))], "only the wire between them").toEqual(["between"])
      const after = moved(doc, new Map([r1, r2].map((o) => [o.id, { x: o.x, y: o.y }])), 0, c(6), newId)
      const between = after.wires.find((s) => s.id === "between")!
      expect.soft([cell(between.a), cell(between.b)], "moved with them").toEqual([cell(pinAt(r1, "2")), cell(pinAt(r2, "1"))].map(([x, y]) => [x, y + 6]))
      expect.soft(after.wires.find((s) => s.id === "away"), "the wire to R3 stays").toEqual(doc.wires[1])
      expect.soft(partition(after), "R1 and R2 still joined, R3 left").toEqual([["R1:2", "R2:1"]])
    })

    it("carries a run between two moved pins although its net goes on to another part", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 8, 0)
      const r3 = resistor("R3", 16, 0)
      const join = pinAt(r2, "1")
      const below = { x: join.x, y: join.y + c(3) }
      const under = { x: pinAt(r3, "1").x, y: below.y }
      const doc: Schematic = { objects: [r1, r2, r3], wires: [wire("between", pinAt(r1, "2"), join), wire("down", join, below), wire("across", below, under), wire("up", under, pinAt(r3, "1"))], parts: {} }
      expect.soft([...travellingWires(doc, new Set(["R1", "R2"]))].sort(), "the wire between them goes, the run on to R3 stays").toEqual(["between"])
    })

    it("carries a net whole, an open branch included", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 10, 0)
      const a = pinAt(r1, "2")
      const b = pinAt(r2, "1")
      const mid = { x: a.x + c(3), y: a.y }
      const doc: Schematic = { objects: [r1, r2], wires: [wire("l", a, mid), wire("r", mid, b), wire("branch", mid, { x: mid.x, y: mid.y + c(3) })], parts: {} }
      expect.soft([...travellingWires(doc, new Set([r1.id, r2.id]))].sort(), "the branch goes along").toEqual(["branch", "l", "r"])
    })

    it("joins a wire that a moved pin lands on", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 20, 0)
      const r3 = resistor("R3", 0, 10, 90)
      const doc: Schematic = { objects: [r1, r2, r3], wires: [wire("w", pinAt(r1, "2"), pinAt(r2, "1"))], parts: {} }
      const target = { x: pinAt(r1, "2").x + c(6), y: pinAt(r1, "2").y }
      const p = pinAt(r3, "1")
      const after = moved(doc, new Map([[r3.id, { x: r3.x, y: r3.y }]]), target.x - p.x, target.y - p.y, newId)
      expect.soft(after.wires.length, "split in two").toBe(2)
      expect.soft(partition(after), "R3 on the net").toEqual([["R1:2", "R2:1", "R3:1"]])
      expect.soft(normalFormViolations(after.wires, pinsOf(after.objects)), "normal form").toEqual([])
    })

    it("merges a spine that a moved pin no longer cuts", () => {
      const { doc, r1 } = spineThroughR1()
      const after = moved(doc, new Map([[r1.id, { x: r1.x, y: r1.y }]]), c(4), 0, newId)
      expect.soft(after.wires.length, "one wire").toBe(1)
      expect.soft(normalFormViolations(after.wires, pinsOf(after.objects)), "normal form").toEqual([])
    })

    it("merges a spine that a turned pin no longer cuts", () => {
      const { doc, r1, left, right } = spineThroughR1()
      const turned: Schematic = { ...doc, objects: doc.objects.map((o) => (o.id === r1.id ? { ...o, rotation: 0 as const, x: o.x - c(6), y: o.y - c(6) } : o)) }
      const after = reoriented(doc, turned, new Set([r1.id]), newId)
      expect.soft(after.wires.length, "one segment").toBe(1)
      expect.soft(partition(after), "R2 and R3 joined, R1 off the spine").toEqual([["R2:2", "R3:1"]])
      expect.soft([left.id, right.id].every((id) => after.objects.some((o) => o.id === id)), "the others untouched").toBe(true)
    })
  })

  describe("the order wires are drawn in", () => {
    it("survives a change of colour, so a crossing keeps which wire breaks the other", () => {
      const h = wire("h", { x: 0, y: c(1) }, { x: c(2), y: c(1) })
      const v = wire("v", { x: c(1), y: 0 }, { x: c(1), y: c(2) })
      const doc: Schematic = { objects: [], wires: [h, v], parts: {} }
      const red = recoloured(doc, [["h", "red"]], newId)
      expect.soft(red.wires.map((s) => `${s.id}:${s.color ?? ""}`), "h first still").toEqual(["h:red", "v:"])
      expect.soft(recoloured(red, [["h", undefined]], newId).wires.map((s) => s.id), "and back").toEqual(["h", "v"])
    })

    it("survives a move, so a crossing keeps which wire breaks the other", () => {
      const r1 = resistor("R1", 0, 4)
      const r2 = resistor("R2", 10, 4)
      const a = pinAt(r1, "2")
      const b = pinAt(r2, "1")
      const h = wire("h", a, b)
      const v = wire("v", { x: a.x + c(3), y: a.y - c(2) }, { x: a.x + c(3), y: a.y + c(2) })
      const doc: Schematic = { objects: [r1, r2, resistor("R3", 0, 20)], wires: [h, v], parts: {} }
      const carried = moved(doc, new Map([r1, r2].map((o) => [o.id, { x: o.x, y: o.y }])), c(1), 0, newId)
      expect.soft(carried.wires.map((s) => s.id), "h, moved along, still first").toEqual(["h", "v"])
      expect.soft(carried.wires[0].a.x, "and moved").toBe(a.x + c(1))
    })
  })

  describe("colour", () => {
    it("splits a run where one piece is recoloured, and merges it when the colour is back", () => {
      const a = { x: 0, y: 0 }
      const m = { x: c(4), y: 0 }
      const b = { x: c(8), y: 0 }
      const doc: Schematic = { objects: [], wires: [wire("w", a, b)], parts: {} }
      const split: Schematic = { ...doc, wires: [wire("w", a, m), wire("x", m, b)] }
      const red = recoloured(split, [["x", "red"]], newId)
      expect.soft(red.wires.map((s) => s.color ?? "black"), "two colours, two segments").toEqual(["black", "red"])
      const back = recoloured(red, [["x", undefined]], newId)
      expect.soft(back.wires.length, "merged again").toBe(1)
    })
  })

  describe("connecting two pins", () => {
    it("lays a straight wire on one level, and an orthogonal one on the grid from a 45° pin", () => {
      const level = builder(GRID)
      const straight = level.wire(level.place("resistor", 0, 0), "2", level.place("resistor", 10, 0), "1")
      expect.soft(pointsOf(level.doc, straight.id), "one segment, no stub vertex").toEqual([at(4, 1), at(10, 1)])
      const slanted = builder(GRID)
      const off = slanted.wire(slanted.place("resistor", 0, 0, {}, 45), "2", slanted.place("resistor", 12, 6), "1")
      const points = pointsOf(slanted.doc, off.id)
      expect.soft(points.filter((p) => p.x % GRID || p.y % GRID), "every vertex, the pin included, on the grid").toEqual([])
      expect.soft(points.slice(1).filter((p, i) => p.x !== points[i].x && p.y !== points[i].y), "every piece orthogonal").toEqual([])
    })

    it("goes round a part in the way", () => {
      const { doc, place, wire } = builder(GRID)
      const [a, b, between] = [place("resistor", 0, 0), place("resistor", 20, 0), place("resistor", 10, 0)]
      const points = pointsOf(doc, wire(a, "2", b, "1").id)
      const r = objectRect(between, GRID)
      const through = points.slice(1).filter((p, i) => Math.max(p.x, points[i].x) > r.x && Math.min(p.x, points[i].x) < r.x + r.w && Math.max(p.y, points[i].y) > r.y && Math.min(p.y, points[i].y) < r.y + r.h)
      expect(through).toEqual([])
    })

    it("keeps clear of another net that lies on the straight way", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 14, 0)
      const g1 = resistor("G1", 0, 10)
      const g2 = resistor("G2", 14, 10)
      const from = pinAt(r1, "2")
      const to = pinAt(r2, "1")
      const foreign = [wire("f1", pinAt(g1, "2"), { x: from.x + c(3), y: pinAt(g1, "2").y }), wire("f2", { x: from.x + c(3), y: pinAt(g1, "2").y }, { x: from.x + c(3), y: from.y }), wire("f3", { x: from.x + c(3), y: from.y }, { x: to.x - c(3), y: from.y }), wire("f4", { x: to.x - c(3), y: from.y }, { x: to.x - c(3), y: pinAt(g2, "1").y }), wire("f5", { x: to.x - c(3), y: pinAt(g2, "1").y }, pinAt(g2, "1"))]
      const doc: Schematic = { objects: [r1, r2, g1, g2], wires: foreign, parts: {} }
      const after = connectPins(doc, { object: r1.id, pin: "2" }, { object: r2.id, pin: "1" }, [], undefined, newId)
      expect.soft(partition(after), "two nets, kept apart").toEqual([["G1:2", "G2:1"], ["R1:2", "R2:1"]])
      expect.soft(normalFormViolations(after.wires, pinsOf(after.objects)), "normal form").toEqual([])
    })

    it("refuses an outer header pin that another net's wire already passes", () => {
      const board: PlacedObject = part("U1", "nucleo-f429zi", 0, 0)
      const inner = pinAt(board, "CN8-6")
      const outer = pinAt(board, "CN8-5")
      const r4: PlacedObject = { id: "R4", def: "resistor", x: inner.x - c(18), y: inner.y - c(1), props: { ref: "R4" } }
      const r1: PlacedObject = { id: "R1", def: "resistor", x: outer.x - c(12), y: outer.y + c(4), props: { ref: "R1" } }
      const passing = connectPins({ objects: [board, r4, r1], wires: [], parts: {} }, { object: "U1", pin: "CN8-6" }, { object: "R4", pin: "2" }, [], undefined, newId)
      expect.soft(passing.wires.some((s) => s.a.y === outer.y && s.b.y === outer.y && Math.min(s.a.x, s.b.x) < outer.x && Math.max(s.a.x, s.b.x) > outer.x), "the inner pin's wire passes the outer pin").toBe(true)
      expect.soft(connectPins(passing, { object: "U1", pin: "CN8-5" }, { object: "R1", pin: "2" }, [], undefined, newId), "refused: the same document").toBe(passing)
    })

    it("lays the same wire with the store's wiring, without it, and with one of another document", () => {
      const { doc } = spineThroughR1()
      const r4 = resistor("R4", 0, 6)
      const withR4: Schematic = { ...doc, objects: [...doc.objects, r4] }
      const ids = () => {
        let n = 0
        return () => `k${n++}`
      }
      const known = wiringFor(withR4)
      const stale = wiringOf(new WireGraph(), { ...withR4, wires: [] })
      const plain = connectPins(withR4, { object: "R4", pin: "2" }, { object: "R2", pin: "2" }, [], undefined, ids())
      expect.soft(plain.wires.length, "a wire laid").toBeGreaterThan(withR4.wires.length)
      expect.soft(connectPins(withR4, { object: "R4", pin: "2" }, { object: "R2", pin: "2" }, [], undefined, ids(), known).wires, "the same with the store's wiring").toEqual(plain.wires)
      expect.soft(connectPins(withR4, { object: "R4", pin: "2" }, { object: "R2", pin: "2" }, [], undefined, ids(), stale).wires, "the same with a wiring of another document").toEqual(plain.wires)
      const tapped = tapWireAt(withR4, "a", withR4.wires[0].a, { object: "R4", pin: "2" }, [], undefined, ids())
      expect.soft(tapWireAt(withR4, "a", withR4.wires[0].a, { object: "R4", pin: "2" }, [], undefined, ids(), known).wires, "a tap the same with the store's wiring").toEqual(tapped.wires)
    })

    it("lays a wire between two branch points on one row straight, either way round", () => {
      const { doc, wire, node } = builder(GRID)
      const left = node(1, 1)
      const right = node(11, 1)
      wire(left, "J", right, "J")
      wire(right, "J", left, "J")
      for (const s of doc.wires) expect.soft(s.a.y === GRID && s.b.y === GRID, JSON.stringify(s)).toBe(true)
    })
  })

  describe("tapping a wire", () => {
    it("splits it at the nearest grid point with a dot, both halves on its row and of its colour", () => {
      const { doc: built, place, wire } = builder(GRID)
      const r1 = place("resistor", 0, 0)
      const r2 = place("resistor", 16, 0)
      const r3 = place("resistor", 8, 6)
      const w = wire(r1, "2", r2, "1")
      w.color = "blue"
      const doc: Schematic = { ...built }
      const beside = { x: 9 * GRID + 5, y: 1 * GRID + 7 }
      const tapped = tapWireAt(doc, w.id, beside, { object: r3.id, pin: "1" })
      const tap = { x: 9 * GRID, y: GRID }
      expect.soft(tapped.objects.length, "no part added").toBe(doc.objects.length)
      expect.soft(endsAt(tapped, tap), "three wire ends where the tap projects, snapped along the wire").toBe(3)
      expect.soft(wiringFor(tapped).dots, "the branch is a dot").toContainEqual(tap)
      expect.soft(tapped.wires.filter((x) => x.a.y === GRID && x.b.y === GRID && x.color === "blue").length, "both halves keep the colour").toBe(2)
      const { nets } = wiringFor(tapped)
      const net = nets.netOfPin(pinKey(r1.id, "2"))
      expect.soft([pinKey(r2.id, "1"), pinKey(r3.id, "1")].every((k) => nets.netOfPin(k) === net), "R1, R2 and R3 are one net").toBe(true)

      expect.soft(geometryOf(tapWireAt(doc, w.id, beside, { object: r1.id, pin: "2" }).wires), "a tap from the wire's own end lies along it and merges into it").toEqual(geometryOf(doc.wires))
      expect.soft(tapWireAt(doc, "nope", beside, { object: r3.id, pin: "1" }) === doc, "an unknown wire changes nothing").toBe(true)
      const into = tapped.wires.filter((x) => x.a.y !== x.b.y && [x.a, x.b].some((p) => p.x === tap.x && p.y === tap.y))
      expect.soft(into.map((x) => x.a.x === x.b.x), "the tap comes up into the wire rather than along it").toEqual([true])
    })

    it("lands on the wire itself, at its end when the pointer is past it", () => {
      const s = wire("s", { x: 0, y: 0 }, { x: c(4), y: 0 })
      expect.soft(nearestOn(s, { x: c(10), y: c(1) }), "past the far end").toEqual({ x: c(4), y: 0 })
      expect.soft(nearestOn(s, { x: -c(3), y: 0 }), "before the near end").toEqual({ x: 0, y: 0 })
      expect.soft(nearestOn(s, { x: c(2.2), y: c(5) }), "along it, on the grid").toEqual({ x: c(2), y: 0 })
    })
  })

  describe("placing and rebuilding", () => {
    it("joins a wire that a placed pin lands on", () => {
      const g = (id: string, x: number) => ground(id, x, 0)
      const a = g("A", 0)
      const b = g("B", 10)
      const rail = wire("rail", pinAt(a, "GND"), pinAt(b, "GND"))
      const doc: Schematic = { objects: [a, b], wires: [rail], parts: {} }
      const placed = placedObject(doc, g("C", 5), newId)
      expect.soft(placed.wires.length, "split in two at the new pin").toBe(2)
      expect.soft(normalFormViolations(placed.wires, pinsOf(placed.objects)), "normal form").toEqual([])
      expect.soft(viewOf(placed).netOfPin("C:GND"), "on the rail's net").toBe(viewOf(placed).netOfPin("A:GND"))
    })

    it("merges a spine that a rebuilt module no longer has a pin on", () => {
      const wide: HdlModule = { id: "hdl:cnt", name: "cnt", files: [], netlist: counter as unknown as HdlNetlist, built: "w4" }
      const narrow: HdlModule = { ...wide, netlist: counter2 as unknown as HdlNetlist, built: "w2" }
      const part: PlacedObject = { id: "U1", def: wide.id, x: 0, y: 0, props: { ref: "U1" } }
      const q3 = withLibrary([wide], () => pinAt(part, "carry"))
      const through = [wire("spine", { x: q3.x, y: q3.y - c(0.5) }, { x: q3.x, y: q3.y + c(0.5) })]
      const cut = withLibrary([wide], () => normalise(through, pinsOf([part]), undefined, newId))
      expect.soft(cut.length, "the pin cuts a wire through it in two").toBe(2)
      const rebuilt = withModule({ objects: [part], wires: [...cut], parts: {}, library: [wide] }, narrow, newId)
      expect.soft(rebuilt.wires.length, "one wire where the pin was").toBe(1)
      expect.soft(withLibrary(rebuilt.library, () => normalFormViolations(rebuilt.wires, pinsOf(rebuilt.objects))), "normal form").toEqual([])
    })

    it("sees a rebuilt module's new pin in the same document", () => {
      const narrow: HdlModule = { id: "hdl:cnt", name: "cnt", files: [], netlist: counter2 as unknown as HdlNetlist, built: "w2" }
      const wide: HdlModule = { ...narrow, netlist: counter as unknown as HdlNetlist, built: "w4" }
      const part: PlacedObject = { id: "U1", def: wide.id, x: 0, y: 0, props: { ref: "U1" } }
      const carry = withLibrary([wide], () => pinAt(part, "carry"))
      const doc: Schematic = { objects: [part], wires: [wire("w", carry, { x: carry.x + c(3), y: carry.y })], parts: {} }
      const carried = new Set([part.id])
      expect.soft(withLibrary([narrow], () => [...travellingWires(doc, carried)]), "no pin at the wire's end before the rebuild").toEqual([])
      expect.soft(withLibrary([wide], () => [...travellingWires(doc, carried)]), "the new pin carries its wire").toEqual(["w"])
    })
  })

  describe("copying", () => {
    it("takes the picked parts, the wiring among them and their state, nothing else", () => {
      const r1 = resistor("R1", 0, 0)
      const r2 = resistor("R2", 10, 0)
      const r3 = resistor("R3", 30, 0)
      const doc: Schematic = { objects: [r1, r2, r3], wires: [wire("between", pinAt(r1, "2"), pinAt(r2, "1")), wire("away", pinAt(r2, "2"), pinAt(r3, "1"))], parts: { "R1:X": { on: true }, "R3:X": { on: true } } }
      const clip = clipOf(doc, new Set([r1.id, r2.id]))!
      expect.soft(clip.objects.map((o) => o.id), "the two parts").toEqual([r1.id, r2.id])
      expect.soft(clip.wires.map((s) => s.id), "the wire between them").toEqual(["between"])
      expect.soft(Object.keys(clip.parts), "their state").toEqual(["R1:X"])
      expect.soft(clipOf(doc, new Set()), "nothing picked").toBeNull()
    })

    it("takes a picked half of a branch, and nothing beyond it", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 12, 0), resistor("R3", 7, 4, 90)], [seg(at(4, 1), at(12, 1)), seg(at(8, 4), at(8, 1))])
      const enclosed = doc.wires.filter((s) => [s.a, s.b].every((p) => p.x >= c(-1) && p.x <= c(9) && p.y >= c(-1) && p.y <= c(3))).map((s) => s.id)
      const clip = clipOf(doc, new Set(["R1"]), wiringFor(doc), new Set(enclosed))!
      expect.soft(clip.objects.map((o) => o.id), "R1").toEqual(["R1"])
      expect.soft(geometryOf(clip.wires), "the piece wholly inside, from R1 to the T, and nothing beyond").toEqual(geometryOf([seg(at(4, 1), at(8, 1))]))
    })

    it("pastes wires in their shape, and joins a wire that a pasted end lands on", () => {
      const doc = docOf([resistor("R2", 0, 10), resistor("R3", 12, 10)], [seg(at(4, 11), at(12, 11))])
      const clip = { objects: [resistor("R1", 7, 4, 90)], wires: [seg(at(8, 8), at(8, 9))], parts: {} }
      const after = pastedInto(doc, clip, 0, c(2), (old) => `${old}'`, newId)
      expect.soft(geometryOf(after.wires.filter((s) => s.a.x === s.b.x)), "the pasted wire two cells lower, its end on the spine").toEqual(geometryOf([seg(at(8, 10), at(8, 11))]))
      expect.soft(junctionsOf(viewOf(after)), "the spine split where it landed").toEqual([at(8, 11)])
      expect.soft(partition(after), "the pasted resistor's pin on the spine's net").toEqual([["R1':2", "R2:2", "R3:1"]])
    })

    it("lands a paste clear of other nets", () => {
      const doc = docOf([resistor("A", 0, 0), resistor("B", 10, 0), resistor("C", 20, 0), resistor("D", 30, 0)], [seg(at(4, 1), at(10, 1)), seg(at(24, 1), at(30, 1))])
      const wiring = wiringFor(doc)
      const clip = { objects: [resistor("P", -6, 0), resistor("Q", 40, 0)], wires: [seg(at(-2, 1), at(40, 1))], parts: {} }
      const scene = { objects: doc.objects, routes: wiring.routes, grid: GRID }
      const shifted = (clipped: typeof clip, p: Point) => clipped.wires.map((s) => ({ a: { x: s.a.x + p.x, y: s.a.y + p.y }, b: { x: s.b.x + p.x, y: s.b.y + p.y } }))
      const landing = pasteLanding(scene, clip, { x: 0, y: 0 }, (clipped, p) => laysClear(wiring, shifted(clipped, p)))
      expect.soft(landing.clear, "a clean place found").toBe(true)
      const after = pastedInto(doc, landing.clip, landing.at.x, landing.at.y, (old) => `copy${old}`, newId)
      expect.soft(netChanges(wiringFor(doc).circuit.nets, wiringFor(after).circuit.nets).joined, "no net joined").toEqual([])
    })
  })
})
