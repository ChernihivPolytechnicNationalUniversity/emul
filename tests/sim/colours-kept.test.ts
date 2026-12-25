import { describe, expect, it } from "vitest"
import { withColoursKept } from "@/schematic/colours-kept"
import { GRID } from "@/schematic/geometry"
import { upgraded } from "@/schematic/migrate"
import { netsIn, type Net } from "@/schematic/topology"
import type { WireColorKey } from "@/schematic/wire-colors"
import { seededIds, type WirePin, type WireSegment } from "@/schematic/wires/segment"

const at = (x: number, y: number) => ({ x: x * GRID, y: y * GRID })
const wire = (id: string, from: [number, number], to: [number, number], color?: WireColorKey): WireSegment => ({ id, a: at(...from), b: at(...to), ...(color && { color }) })
const pin = (key: string, x: number, y: number): WirePin => ({ key, at: at(x, y) })
const pins = [pin("U1:A", 0, 0), pin("R1:1", 10, 0)]
const drawn = (wires: WireSegment[], among = pins): Net[] => netsIn(wires, among)
const kept = (before: WireSegment[], after: WireSegment[], among = pins) => withColoursKept(drawn(before), drawn(after, among), among, seededIds(["colours"], new Set()))
const twoColours = [wire("a", [0, 0], [6, 0], "red"), wire("b", [6, 0], [10, 0], "blue")]

describe("a net keeps the colours it was drawn in", () => {
  it("leaves the drawing alone when none is gone", () => {
    expect(kept(twoColours, [wire("a", [0, 0], [4, 0], "red"), wire("b", [4, 0], [10, 0], "blue")])).toEqual({ wires: null, gone: [] })
  })

  it("paints the redrawn stretch nearest to where the colour was, and leaves the wires the user drew", () => {
    const now = [wire("a", [0, 0], [0, 3], "red"), wire("n1", [0, 3], [10, 3], "red"), wire("n2", [10, 3], [10, 0], "red")]
    const { wires, gone } = kept(twoColours, now)
    expect(gone).toEqual([])
    expect(wires!.map((w) => [w.id, w.color])).toEqual([["a", "red"], ["n1", "red"], ["n2", "blue"]])
  })

  it("splits the only stretch there is, never where another net crosses it", () => {
    const stranger = wire("x", [5, -2], [5, 2])
    const { wires, gone } = kept(twoColours, [wire("n", [0, 0], [10, 0], "red"), stranger])
    expect(gone).toEqual([])
    const parts = wires!.filter((w) => w.id !== "x")
    expect(parts.map((w) => w.color).sort()).toEqual(["blue", "red"])
    expect(parts[0].b).toEqual(parts[1].a)
    expect(parts[0].b).not.toEqual(at(5, 0))
    expect(netsIn(wires!, pins)).toHaveLength(2)
  })

  it("counts the plain colour as one of them", () => {
    const { wires } = kept([wire("a", [0, 0], [6, 0]), wire("b", [6, 0], [10, 0], "blue")], [wire("n", [0, 0], [10, 0], "blue")])
    expect(wires!.map((w) => w.color).sort()).toEqual(["blue", undefined])
  })

  it("names the colour that is gone when the pins stand too close for two", () => {
    const close = [pin("U1:A", 0, 0), pin("R1:1", 0.5, 0)]
    expect(kept(twoColours, [wire("n", [0, 0], [0.5, 0], "red")], close)).toEqual({ wires: null, gone: [{ pin: "R1:1", gone: ["blue"], left: ["red"] }] })
  })

  it("does not paint over a wire that stands as it was drawn", () => {
    const before = [wire("a", [0, 0], [10, 0], "red"), wire("b", [0, 0], [0, 3], "blue"), wire("c", [0, 3], [10, 3], "blue"), wire("d", [10, 3], [10, 0], "blue")]
    expect(kept(before, [wire("a", [0, 0], [10, 0], "red")])).toEqual({ wires: null, gone: [{ pin: "R1:1", gone: ["blue"], left: ["red"] }] })
  })
})

describe("wires from before the segments, drawn one on the other", () => {
  const part = (id: string, x: number) => ({ id, def: "resistor", x: x * GRID, y: 10 * GRID, props: { ref: id } })
  const wireBetween = (id: string, color?: WireColorKey) => ({ id, from: { object: "R1", pin: "2" }, to: { object: "R2", pin: "1" }, ...(color && { color }) })

  it("both keep their colour in the one wire they become", () => {
    const { doc, notes } = upgraded({ objects: [part("R1", 10), part("R2", 40)], wires: [wireBetween("a", "blue"), wireBetween("b", "green")], parts: {}, version: 3 })
    expect(doc.wires.map((w) => w.color).sort()).toEqual(["blue", "green"])
    expect(notes).toEqual([])
  })
})
