import { describe, expect, it } from "vitest"
import { builder } from "@/schematic/builder"
import { flowVertices, runsOf } from "@/schematic/circuit"
import { GRID } from "@/schematic/geometry"
import { pinKey, type Point } from "@/schematic/types"
import { junctionsOf, pinPartition, WireGraph } from "@/schematic/wires/graph"
import { commitEdit, normalise } from "@/schematic/wires/normal-form"
import type { WirePin, WireSegment } from "@/schematic/wires/segment"
import { at, seg, wiringFor } from "../lib/wire-bench"
import { counter, sortedPoints } from "../lib/wire-reference"

const pin = (key: string, at: Point, socket = false): WirePin => ({ key, at, socket })
const ids = () => counter("n")

describe("the wire graph", () => {
  it("makes a wire's two pins, and two touching pins, one node", () => {
    const { doc, place, wire } = builder(GRID)
    const r1 = place("resistor", 0, 0)
    const r2 = place("resistor", 10, 0)
    const r3 = place("resistor", 14, 0)
    const gnd = place("ground", 20, 4)
    wire(r1, "2", r2, "1")
    wire(r3, "2", gnd, "GND")
    const { nets } = wiringFor(doc)
    const netOf = (obj: { id: string }, pin: string) => nets.netOfPin(pinKey(obj.id, pin))
    expect.soft(netOf(r1, "2") === netOf(r2, "1"), "a wire joins its two pins").toBe(true)
    expect.soft(netOf(r2, "2") === netOf(r3, "1"), "touching pins join without a wire").toBe(true)
    expect.soft(netOf(r3, "2") === netOf(gnd, "GND"), "the ground is on R3's far pin").toBe(true)
    expect.soft(netOf(r1, "1") === netOf(r1, "2"), "a component does not join its own pins").toBe(false)
    expect.soft(nets.nets.length, "two nets").toBe(2)
  })

  it("refuses two wires with one id and stays as it was", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(1, 0)), pin("C:1", at(2, 0)), pin("D:1", at(3, 0))]
    const twins: WireSegment[] = [{ id: "same", a: at(0, 0), b: at(1, 0) }, { id: "same", a: at(2, 0), b: at(3, 0) }]
    expect.soft(() => normalise(twins, pins), "normalised whole").toThrow(/share the id same/)
    const graph = new WireGraph()
    const one = graph.of([twins[0]], pins)
    expect.soft(() => graph.of(twins, pins), "fed to the graph").toThrow(/share the id same/)
    expect.soft(pinPartition(one), "the graph unchanged by the refused input").toEqual([["A:1", "B:1"]])
    expect.soft(() => graph.apply({ added: [twins[1]] }), "applied as a delta").toThrow(/share the id same/)
    expect.soft(pinPartition(graph.of([twins[0]], pins)), "and still unchanged").toEqual([["A:1", "B:1"]])
  })

  it("answers through a view until its next edit, then the old view refuses", () => {
    const pins: WirePin[] = [{ key: "A:1", at: at(0, 0), kind: "power" }, { key: "B:1", at: at(4, 0), kind: "analog" }, { key: "C:1", at: at(0, 4) }, { key: "D:1", at: at(4, 4) }]
    const graph = new WireGraph()
    const a = seg(at(0, 0), at(4, 0))
    const b = seg(at(0, 4), at(4, 4))
    const kept = graph.of([a], pins)
    const net = kept.netOfSegment(a.id)!
    expect.soft({ pins: [...kept.pinsOf(net)].sort(), kinds: [...kept.kindsOf(net)] }, "before").toEqual({ pins: ["A:1", "B:1"], kinds: ["power", "analog"] })
    const now = graph.of([a, b], pins)
    for (const [what, read] of [["nets", () => kept.nets], ["pinsOf", () => kept.pinsOf(net)], ["netOfSegment", () => kept.netOfSegment(a.id)], ["junctions", () => kept.junctions()]] as const)
      expect.soft(read, `the old view's ${what}`).toThrow(/out of date/)
    expect.soft(now.netOfSegment(a.id), "the new view keeps the old net's id").toBe(net)
    const after = graph.apply({ removed: [b] })
    expect.soft(pinPartition(after), "an edit after the refused reads lands on the true state").toEqual([["A:1", "B:1"]])
  })

  it("refuses a delta that does not match it and stays as it was", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(4, 0))]
    const a = seg(at(0, 0), at(4, 0))
    const graph = new WireGraph()
    graph.of([a], pins)
    expect.soft(() => graph.apply({ removed: [seg(at(0, 0), at(4, 0))] }), "removing a wire it does not hold").toThrow(/not in the graph/)
    expect.soft(() => graph.apply({ removed: [a, a] }), "removing one twice").toThrow(/removed twice/)
    expect.soft(() => graph.apply({ pinsRemoved: [pin("A:1", at(9, 9))] }), "removing a pin from where it is not").toThrow(/not in the graph as given/)
    expect.soft(pinPartition(graph.of([a], pins)), "unchanged").toEqual([["A:1", "B:1"]])
  })

  it("gives the same view for pins and wires handed over again as new objects", () => {
    const pins = () => [pin("A:1", at(0, 0)), pin("B:1", at(4, 0))]
    const wires = [seg(at(0, 0), at(4, 0))]
    const graph = new WireGraph()
    const first = graph.of(wires, pins())
    expect.soft(graph.of(wires, pins()), "value-equal pins").toBe(first)
    expect.soft(graph.of([...wires], pins()), "a new array of the same wires").toBe(first)
  })

  it("takes an edit's delta to where a diff of the whole document leads", () => {
    const pins = [pin("A:1", at(0, 0)), pin("B:1", at(8, 0)), pin("C:1", at(4, 4))]
    const spine = seg(at(0, 0), at(8, 0))
    const byDelta = new WireGraph()
    const byDiff = new WireGraph()
    byDelta.of([spine], pins)
    byDiff.of([spine], pins)
    const branch = seg(at(4, 4), at(4, 0))
    const edit = commitEdit([spine], pins, { add: [branch] }, ids())
    expect.soft(edit.removed, "the spine replaced").toEqual([spine])
    expect.soft(edit.added.map((s) => s.id).sort(), "by its two halves, and the branch").toEqual([branch.id, spine.id, "n1"].sort())
    const delta = byDelta.apply(edit)
    const diff = byDiff.of(edit.wires, pins)
    expect.soft(pinPartition(delta), "partition").toEqual(pinPartition(diff))
    expect.soft(sortedPoints(junctionsOf(delta)), "dots").toEqual(sortedPoints(junctionsOf(diff)))
  })

  it("keeps endpoints apart beyond the range of numeric point codes", () => {
    for (const offset of [0.25, -(2 ** 25), 2 ** 25, 2 ** 30]) {
      const wires: WireSegment[] = [{ id: "a", a: { x: offset, y: 0 }, b: { x: offset + 24, y: 0 } }, { id: "b", a: { x: offset + 24, y: 0 }, b: { x: offset + 24, y: 24 } }, { id: "c", a: { x: offset, y: 0.5 }, b: { x: offset + 24, y: 0.5 } }]
      const pins: WirePin[] = [{ key: "A:1", at: wires[0].a }, { key: "B:1", at: wires[2].a }]
      const runs = runsOf(wires, pins)
      expect.soft(runs.map((run) => run.segments.map((segment) => segment.id)), `${offset}`).toEqual([["a", "b"], ["c"]])
      expect.soft(flowVertices(runs, pins).runs, `${offset}`).toEqual([{ id: "a", a: "p:A:1", b: "r:a:b" }, { id: "c", a: "p:B:1", b: "r:c:b" }])
    }
  })

  describe("keeping a net's identity", () => {
    const shifted = (p: Point): Point => ({ x: p.x + 3 * GRID, y: p.y + GRID })
    const wires: WireSegment[] = [{ id: "a", a: at(0, 0), b: at(4, 0) }, { id: "b", a: at(4, 0), b: at(4, 3) }]
    const pins: WirePin[] = [{ key: "R1:2", at: at(0, 0), out: { x: 1, y: 0 } }, { key: "R2:1", at: at(4, 3), out: { x: 0, y: -1 } }]
    const tokenOf = (view: ReturnType<WireGraph["of"]>, key: string) => view.token(view.netOfPin(key)!)

    it("keeps it when the whole drawing moves, not when a wire or a pin changes too", () => {
      const moved = { wires: wires.map((s) => ({ ...s, a: shifted(s.a), b: shifted(s.b) })), pins: pins.map((p) => ({ ...p, at: shifted(p.at) })) }
      const graph = new WireGraph()
      const first = tokenOf(graph.of(wires, pins), "R1:2")
      expect.soft(tokenOf(graph.of(moved.wires, moved.pins), "R1:2"), "moved: the same net").toBe(first)
      const plain = new WireGraph()
      const kept = tokenOf(plain.of(wires, pins), "R1:2")
      expect.soft(tokenOf(plain.of(moved.wires.map((s) => (s.id === "b" ? { ...s, color: "red" as const } : s)), moved.pins), "R1:2"), "moved and recoloured: a net derived again").not.toBe(kept)
      const turned = new WireGraph()
      const before = tokenOf(turned.of(wires, pins), "R1:2")
      expect.soft(tokenOf(turned.of(moved.wires, moved.pins.map((p) => (p.key === "R1:2" ? { ...p, out: { x: -1, y: 0 } } : p))), "R1:2"), "moved with a pin facing back: a net derived again").not.toBe(before)
    })

    it("takes a pin that faces another way as a new pin", () => {
      const graph = new WireGraph()
      graph.of(wires, pins)
      const view = graph.of(wires, pins.map((p) => (p.key === "R1:2" ? { ...p, out: { x: 0, y: 1 } } : p)))
      expect.soft(view.pin("R1:2")!.out, "facing down now").toEqual({ x: 0, y: 1 })
    })
  })
})
