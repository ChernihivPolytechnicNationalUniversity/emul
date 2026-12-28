import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import type { Point } from "@/schematic/types"
import { danglingEnds, junctionsOf, pinPartition, WireGraph, wireNets } from "@/schematic/wires/graph"
import { normalise } from "@/schematic/wires/normal-form"
import type { WirePin, WireSegment } from "@/schematic/wires/segment"
import { counter, geometryOf } from "../lib/wire-reference"

const c = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
let serial = 0
const w = (a: Point, b: Point): WireSegment => ({ id: `w${++serial}`, a, b })
const path = (...pts: Point[]) => pts.slice(1).map((p, i) => w(pts[i], p))
const pin = (key: string, at: Point, socket = false): WirePin => ({ key, at, socket })
const settled = (wires: readonly WireSegment[], pins: readonly WirePin[]) => normalise(wires, pins, undefined, counter("n"))

describe("junction dots", () => {
  it("stand where three or more ends meet, a pin counting as one, and nowhere else", () => {
    const cross = [pin("A:1", c(0, 2)), pin("B:1", c(4, 2)), pin("C:1", c(2, 0)), pin("D:1", c(2, 4))]
    const cases: [string, WireSegment[], WirePin[], Point[], number][] = [
      ["a bend", path(c(0, 0), c(4, 0), c(4, 4)), [pin("A:1", c(0, 0)), pin("B:1", c(4, 4))], [], 1],
      ["a wire on a pin", [w(c(0, 0), c(4, 0))], [pin("A:1", c(0, 0)), pin("B:1", c(4, 0))], [], 1],
      ["two pins on one point", [], [pin("R1:2", c(4, 1)), pin("D1:1", c(4, 1))], [], 1],
      ["two wires crossing", [w(c(0, 2), c(4, 2)), w(c(2, 0), c(2, 4))], cross, [], 2],
      ["a T", [w(c(0, 0), c(8, 0)), w(c(4, 4), c(4, 0))], [pin("A:1", c(0, 0)), pin("B:1", c(8, 0)), pin("C:1", c(4, 4))], [c(4, 0)], 1],
      ["a pin with two wires", path(c(0, 0), c(4, 0), c(4, 4)), [pin("A:1", c(0, 0)), pin("R1:1", c(4, 0)), pin("B:1", c(4, 4))], [c(4, 0)], 1],
      ["a pin with two wires in line", path(c(0, 0), c(4, 0), c(8, 0)), [pin("A:1", c(0, 0)), pin("R1:1", c(4, 0)), pin("B:1", c(8, 0))], [c(4, 0)], 1],
      ["a pin with three wires", [w(c(0, 4), c(4, 4)), w(c(4, 0), c(4, 4)), w(c(8, 4), c(4, 4))], [pin("R1:1", c(4, 4)), pin("A:1", c(0, 4)), pin("B:1", c(4, 0)), pin("C:1", c(8, 4))], [c(4, 4)], 1],
      ["three pins on one point", [], [pin("A:1", c(2, 2)), pin("B:1", c(2, 2)), pin("C:1", c(2, 2))], [c(2, 2)], 1],
      ["branches from both sides of a wire", [w(c(0, 2), c(4, 2)), w(c(2, 0), c(2, 2)), w(c(2, 4), c(2, 2))], cross, [c(2, 2)], 1],
      ["a crossing split into four wires", [...path(c(0, 2), c(2, 2), c(4, 2)), ...path(c(2, 0), c(2, 2), c(2, 4))], cross, [c(2, 2)], 1],
    ]
    for (const [name, wires, pins, want, nets] of cases) {
      const view = wireNets(settled(wires, pins), pins)
      expect.soft(junctionsOf(view), name).toEqual(want)
      expect.soft(pinPartition(view), `${name}: nets`).toHaveLength(nets)
      expect.soft(pinPartition(view).flat(), `${name}: every pin on one`).toHaveLength(pins.length)
    }
  })

  it("keep the wires they join apart", () => {
    const four = [...path(c(0, 2), c(2, 2), c(4, 2)), ...path(c(2, 0), c(2, 2), c(2, 4))]
    expect.soft(geometryOf(settled(four, []))).toEqual(geometryOf(four))
    const through = path(c(2, 4), c(6, 4), c(10, 4))
    expect.soft(geometryOf(settled(through, [pin("R1:1", c(6, 4))])), "at a pin").toEqual(geometryOf(through))
  })

  it("go with the branch: the wire is whole again and the branch's pin open", () => {
    const pins = [pin("R2:2", c(0, 4)), pin("R3:1", c(8, 4)), pin("R1:1", c(4, 8))]
    const branch = w(c(4, 8), c(4, 4))
    const graph = new WireGraph()
    const before = settled([w(c(0, 4), c(8, 4)), branch], pins)
    const withBranch = graph.of(before, pins)
    expect.soft(junctionsOf(withBranch), "the dot while the branch is there").toEqual([c(4, 4)])
    expect.soft(withBranch.connected("R1:1"), "R1 on the net").toBe(true)
    const after = normalise(before.filter((s) => s.id !== branch.id), pins, { segments: [branch] }, counter("m"))
    const without = graph.of(after, pins)
    expect.soft(geometryOf(after), "one straight spine").toEqual(geometryOf([w(c(0, 4), c(8, 4))]))
    expect.soft(junctionsOf(without), "no dot").toEqual([])
    expect.soft(without.connected("R1:1"), "R1's pin open").toBe(false)
  })
})

describe("junction ends left open", () => {
  it("are the wire's end in space, not one on a pin", () => {
    const pins = [pin("A:1", c(0, 0))]
    expect.soft(danglingEnds(wireNets([w(c(0, 0), c(4, 0))], pins)), "into space").toEqual([c(4, 0)])
    expect.soft(danglingEnds(wireNets([w(c(0, 0), c(4, 0))], [...pins, pin("B:1", c(4, 0))])), "onto a pin").toEqual([])
  })

  it("appear where a part was taken away, and close when it is put back", () => {
    const wires = [w(c(0, 0), c(4, 0)), w(c(8, 0), c(12, 0))]
    const board = [pin("A:1", c(0, 0)), pin("B:1", c(12, 0))]
    const part = [pin("R1:1", c(4, 0)), pin("R1:2", c(8, 0))]
    const graph = new WireGraph()
    expect.soft(danglingEnds(graph.of(wires, [...board, ...part])), "with the part").toEqual([])
    const gone = graph.of(wires, board)
    expect.soft([...danglingEnds(gone)].sort((p, q) => p.x - q.x), "without it").toEqual([c(4, 0), c(8, 0)])
    expect.soft(pinPartition(gone), "no circuit left through it").toEqual([])
    const back = graph.of(wires, [...board, ...part])
    expect.soft(danglingEnds(back), "back in place").toEqual([])
    expect.soft(pinPartition(back), "reconnected").toEqual([["A:1", "R1:1"], ["B:1", "R1:2"]])
  })

  it("do not include a pad the board leaves unconnected: a pin or a wire on it joins it", () => {
    const pad: WirePin = { key: "U1:CN8-1", at: c(5, 17), socket: true, kind: "nc" }
    expect.soft(pinPartition(wireNets([], [pad, pin("R1:1", c(5, 17))])), "butted").toEqual([["R1:1", "U1:CN8-1"]])
    expect.soft(pinPartition(wireNets([w(c(0, 17), c(5, 17))], [pad, pin("R2:1", c(0, 17))])), "wired").toEqual([["R2:1", "U1:CN8-1"]])
  })

  it("leave a pin open only when it has no wire and no other pin on it", () => {
    const nets = wireNets([w(c(0, 0), c(4, 0))], [pin("A:1", c(0, 0)), pin("B:1", c(9, 9)), pin("C:1", c(12, 12)), pin("D:1", c(12, 12))])
    expect.soft(nets.connected("A:1"), "wired").toBe(true)
    expect.soft(nets.connected("B:1"), "alone").toBe(false)
    expect.soft(nets.connected("C:1"), "butted").toBe(true)
  })
})
