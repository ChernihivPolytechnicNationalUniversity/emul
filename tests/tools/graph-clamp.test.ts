/**
 * The graph's clamps (src/components/graph/clamp.ts) and what the tab calls its curves
 * (channels.ts): a current is taken where it was clicked, counts the way its arrow points, and stays
 * on its wire while the drawing changes round it.
 */
import { describe, expect, it } from "vitest"
import { graphChannels, type GraphChannel } from "@/components/graph/channels"
import { clampRound, countsAgainst, followed, isOnWire, readTheSame, turnedRound, type ClampOn, type WireClamp } from "@/components/graph/clamp"
import { builder } from "@/schematic/builder"
import { GRID, type Point } from "@/schematic/geometry"
import { pinName } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { wiringOf, type Wiring } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { distanceToSegment, type WireSegment } from "@/schematic/wires/segment"
import { graphRun, valueAt } from "../lib/graph-run"

const cell = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const segment = (id: string, a: Point, b: Point): WireSegment => ({ id, a, b })
const lying = (...wires: WireSegment[]) => wiringOf(new WireGraph(), { objects: [], wires })
/** A clamp put round the wire that passes `at`. */
function putAt(w: Wiring, at: Point): WireClamp {
  const s = w.source.wires.find((one) => distanceToSegment(one, at) < 1)!
  return clampRound(w.runBySegment.get(s.id)!, s, at)
}
const RIGHT = { x: 1, y: 0 }
const LEFT = { x: -1, y: 0 }
const DOWN = { x: 0, y: 1 }

describe("a clamp round a wire", () => {
  it("sits where it was clicked, its arrow right or down whichever way the wire was drawn", () => {
    for (const across of [segment("s", cell(0, 0), cell(8, 0)), segment("s", cell(8, 0), cell(0, 0))]) expect(putAt(lying(across), { x: 77, y: 0.6 }), `${across.id}`).toEqual({ segment: "s", at: { x: 77, y: 0 }, toward: RIGHT })
    expect(putAt(lying(segment("s", cell(0, 8), cell(0, 0))), cell(0, 3)).toward).toEqual(DOWN)
  })

  it("counts the other way once turned, and as before when turned again", () => {
    const w = lying(segment("s", cell(0, 0), cell(8, 0)))
    const put = putAt(w, cell(3, 0))
    const back = turnedRound(put) as WireClamp
    const run = w.runBySegment.get("s")!
    expect([put, back].map((c) => countsAgainst(c, run))).toEqual([false, true])
    expect(turnedRound(back)).toEqual(put)
  })

  it("stays with the piece it is on when a wire is joined to its own", () => {
    const clamps = [2, 6].map((x) => turnedRound(putAt(lying(segment("s", cell(0, 0), cell(8, 0))), cell(x, 0))) as WireClamp)
    // Which of the two pieces keeps the name is not for the clamp to know.
    for (const [left, right] of [["s", "t"], ["t", "s"]]) {
      const w = lying(segment(left, cell(0, 0), cell(4, 0)), segment(right, cell(4, 0), cell(8, 0)), segment("u", cell(4, 0), cell(4, 5)))
      const on = clamps.map((c) => followed(c, w)!)
      expect(on.map((c) => c.segment), `${left} ${right}`).toEqual([left, right])
      expect(on.map((c) => [c.at, c.toward]), `${left} ${right}`).toEqual([[cell(2, 0), LEFT], [cell(6, 0), LEFT]])
    }
  })

  it("goes along with a wire that moves, keeping the way it counts, and goes with one that is taken away", () => {
    const put = turnedRound(putAt(lying(segment("s", cell(0, 0), cell(8, 0))), cell(3, 0))) as WireClamp
    const moved = followed(put, lying(segment("s", cell(8, 4), cell(0, 4))))!
    expect(moved).toEqual({ segment: "s", at: cell(3, 4), toward: LEFT })
    const shorter = followed(put, lying(segment("s", cell(5, 4), cell(8, 4))))!
    expect(shorter.at, "to the nearest spot there is left of it").toEqual(cell(5, 4))
    expect(followed(put, lying(segment("other", cell(0, 4), cell(8, 4))))).toBeNull()
  })

  it("is left as it is while its wire is", () => {
    const put = putAt(lying(segment("s", cell(0, 0), cell(8, 0))), cell(3, 0))
    expect(followed(put, lying(segment("s", cell(0, 0), cell(9, 0)))), "the same object: nothing to draw again").toBe(put)
  })

  it("reads one current with another on the same wire or pin", () => {
    const w = lying(segment("s", cell(0, 0), cell(4, 0)), segment("t", cell(4, 0), cell(4, 5)), segment("far", cell(0, 9), cell(4, 9)))
    const [onS, onT, far] = [putAt(w, cell(1, 0)), putAt(w, cell(4, 3)), putAt(w, cell(1, 9))]
    const pin = (object: string, name: string): ClampOn => ({ pin: { object, pin: name }, turned: false })
    const same = (a: ClampOn, b: ClampOn) => readTheSame(a, b, w.runBySegment)
    expect([same(onS, onT), same(onS, far), same(onS, pin("R", "1")), same(pin("R", "1"), pin("R", "1")), same(pin("R", "1"), pin("R", "2"))]).toEqual([true, false, false, true, false])
  })
})

describe("what the graph is to show", () => {
  /** 5 V behind 1 kΩ charges 1 µF, all in one row. `flipped`: every wire drawn from its other end. */
  function charging(flipped: boolean) {
    const { doc, place, wire } = builder(GRID)
    const source = place("dc-source", 0, 0, { value: "5 V" })
    const r = place("resistor", 8, 0, { value: "1 kΩ" })
    const c = place("capacitor", 16, 0, { value: "1 µF" })
    const ground = place("ground", 0, 8)
    const link = (a: PlacedObject, p: string, b: PlacedObject, q: string) => (flipped ? wire(b, q, a, p) : wire(a, p, b, q))
    link(source, "+", r, "1")
    link(r, "2", c, "1")
    link(c, "2", ground, "GND")
    link(source, "-", ground, "GND")
    return { doc, r, c }
  }
  const TAU = 1e-3

  function channelsOf(doc: Schematic, w: Wiring, clamps: ClampOn[]): GraphChannel[] {
    const label = (p: Point) => {
      const key = w.pins.find((q) => q.at.x === p.x && q.at.y === p.y)?.key
      return key ? pinName(doc.objects, { object: key.slice(0, key.indexOf(":")), pin: key.slice(key.indexOf(":") + 1) }) : "branch"
    }
    const ends = (id: string) => {
      const { points } = w.runById.get(id)!
      return { from: label(points[0]), to: label(points[points.length - 1]) }
    }
    return graphChannels({ held: [], tips: { a: null, b: null }, clamps: clamps.map((on, i) => ({ id: `c${i}`, on, color: "#0ea5e9" })) }, doc.objects, { runBySegment: w.runBySegment, ends })
  }
  /** What the graph shows of each channel at `t`. */
  function shown(doc: Schematic, channels: GraphChannel[], t: number) {
    const { curves } = graphRun(doc, Object.fromEntries(channels.map((c) => [c.curve, c.of])), 2 * TAU)
    return channels.map((c) => (c.turned ? -1 : 1) * valueAt(curves[c.curve], t))
  }

  it.each([false, true])("a current is positive where it flows the way the arrow points (wires drawn backwards: %s)", (flipped) => {
    const { doc, r, c } = charging(flipped)
    const w = wiringOf(new WireGraph(), doc)
    const between = w.runs.find((run) => run.points.every((p) => p.y === 0) || (run.points[0].x > r.x && run.points[0].x < c.x))!
    const s = between.segments.reduce((a, b) => (Math.abs(b.b.x - b.a.x) > Math.abs(a.b.x - a.a.x) ? b : a))
    const onWire = clampRound(between, s, { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 })
    expect(isOnWire(onWire) && onWire.toward).toEqual(RIGHT)
    const into: ClampOn = { pin: { object: c.id, pin: "1" }, turned: false }
    const channels = channelsOf(doc, w, [onWire, turnedRound(onWire), into, turnedRound(into)])
    expect(channels.map((one) => one.label)).toEqual(["I R1.2 → C1.1", "I C1.1 → R1.2", "I into C1.1", "I out of C1.1"])
    const amps = (5 / 1000) * Math.exp(-1)
    const [right, left, inward, outward] = shown(doc, channels, TAU)
    for (const [got, want] of [[right, amps], [left, -amps], [inward, amps], [outward, -amps]]) expect(got, `${got} ${want}`).toBeNearRel(want, 1e-3)
  })

  it("a probe that is held keeps the curve it had, and a probe pair says over what it reads", () => {
    const { doc, r, c } = charging(false)
    const at = { x: 0, y: 0 }
    const tip = (part: PlacedObject, pin: string) => ({ ref: { object: part.id, pin }, at, label: `${part.props!.ref}.${pin}` })
    const wires = { runBySegment: new Map(), ends: () => null }
    const [live] = graphChannels({ held: [], tips: { a: tip(r, "1"), b: tip(r, "2") }, clamps: [] }, doc.objects, wires)
    const [held, one] = graphChannels({ held: [{ id: "ch1", tips: { a: tip(r, "1"), b: tip(r, "2") }, color: "#f59e0b" }, { id: "ch2", tips: { a: tip(c, "1"), b: null }, color: "#0ea5e9" }], tips: { a: null, b: null }, clamps: [] }, doc.objects, wires)
    expect(live).toMatchObject({ id: "probe", live: true, unit: "V", label: "R1.1 → R1.2", name: "R1.1 → R1.2" })
    expect(held).toMatchObject({ id: "ch1", curve: live.curve, of: live.of })
    expect(one).toMatchObject({ label: "C1.1 → ground", name: "C1.1" })
    const [acrossR, onC] = shown(doc, [held, one], TAU)
    expect(acrossR).toBeNearRel(5 * Math.exp(-1), 1e-3)
    expect(onC).toBeNearRel(5 * (1 - Math.exp(-1)), 1e-3)
  })

  it("leaves out a clamp whose wire is gone", () => {
    const { doc } = charging(false)
    const w = wiringOf(new WireGraph(), doc)
    expect(channelsOf(doc, w, [{ segment: "nowhere", at: cell(0, 0), toward: RIGHT }])).toEqual([])
  })
})
