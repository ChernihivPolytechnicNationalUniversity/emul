/**
 * The label canvas paints again only where something changed (src/components/field/text-patch.ts):
 * where an object is drawn now, and where it was drawn before, so that a part that shrinks or turns
 * in place leaves none of its old text behind.
 */
import { describe, expect, it } from "vitest"
import { changedArea, type Drawn } from "@/components/field/text-patch"
import type { Rect } from "@/schematic/geometry"
import type { PlacedObject } from "@/schematic/types"

const WIDTH: Record<string, number> = { "breadboard-63": 66, "breadboard-30": 33, resistor: 4 }
const placed = (o: PlacedObject): Rect | null => (o.def in WIDTH ? { x: o.x, y: o.y, w: WIDTH[o.def], h: o.def === "resistor" ? 2 : 21 } : null)

const board: PlacedObject = { id: "bb", def: "breadboard-63", x: 0, y: 0 }
const resistors: PlacedObject[] = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, def: "resistor", x: i * 6, y: 40 }))
const drawn = (objects: readonly PlacedObject[]): Drawn => ({ surface: "s", objects, bare: new Map(objects.map((o) => [o.id, ""])) })
const bare = (objects: readonly PlacedObject[]) => new Map(objects.map((o) => [o.id, ""]))

describe("the label canvas's repaint", () => {
  it("clears what a breadboard made shorter no longer covers", () => {
    const before = [board, ...resistors]
    const after = [{ ...board, def: "breadboard-30" }, ...resistors]
    expect(changedArea(drawn(before), after, bare(after), placed)).toEqual({ x: 0, y: 0, w: 66, h: 21 })
  })

  it("covers where a part was and where it went", () => {
    const before = [board, ...resistors]
    const moved = { ...resistors[0], x: 100, y: 50 }
    const after = [board, moved, ...resistors.slice(1)]
    expect(changedArea(drawn(before), after, bare(after), placed)).toEqual({ x: 0, y: 40, w: 104, h: 12 })
  })

  it("paints nothing when nothing changed, and everything when much did", () => {
    const before = [board, ...resistors]
    expect(changedArea(drawn(before), before, bare(before), placed)).toBe("nothing")
    const shifted = before.map((o) => ({ ...o, x: o.x + 1 }))
    expect(changedArea(drawn(before), shifted, bare(shifted), placed)).toBe("everything")
  })

  it("clears where a removed part was", () => {
    const before = [board, ...resistors]
    const after = [board, ...resistors.slice(1)]
    expect(changedArea(drawn(before), after, bare(after), placed)).toEqual({ x: 0, y: 40, w: 4, h: 2 })
  })
})
