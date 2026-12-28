import { describe, expect, it } from "vitest"
import { withFieldAt } from "@/schematic/fields"
import { GRID } from "@/schematic/geometry"
import { placementCheck } from "@/schematic/placement"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { routeBetween } from "@/schematic/wires/router"
import { contains, type WireSegment } from "@/schematic/wires/segment"
import { bestShape, cells, shapeOf } from "../lib/route-reference"
import { board, laid, NUCLEO, offReference, path, pin, resistor, routed } from "../lib/route-scene"
import { at, docOf, part, partition, pinAt, seg } from "../lib/wire-bench"
import { random } from "../lib/wire-reference"

const QUARTERS = [0, 90, 180, 270]
const fits = (standing: PlacedObject[], next: PlacedObject) => !placementCheck({ objects: standing, routes: [], grid: GRID }, [next])(0, 0)

/** Two bends and 18 cells one way, three bends and 16 cells the other. */
function bendsOrLength() {
  const def = getDef("resistor")!
  const r2 = withFieldAt(withFieldAt(resistor("R2", 10, 6, 180), "ref", at(12, 8), GRID, def), "value", at(12, 8.5), GRID, def)
  return docOf([resistor("R1", 0, 0), r2, resistor("R3", 3, 3), resistor("R4", 11, 1, 90)])
}

/** R1 to R3's top pin past a wire of another net at x = 7. */
const pastWire = (top: number, bottom: number) => docOf([resistor("R1", 0, 0), resistor("R3", 9, 5, 90)], path([7, top], [7, bottom]))
const inOneRow = (wires: WireSegment[] = [], ...more: PlacedObject[]) => docOf([resistor("R1", 0, 0), resistor("R2", 12, 0), ...more], wires)

describe("router cost", () => {
  it("joins near pins with no stub and no hook", () => {
    const near: [string, PlacedObject[], string, string, number[][]][] = [
      ["one cell apart", [resistor("R1", 0, 0), resistor("R2", 5, 0)], "R1:2", "R2:1", [[4, 1], [5, 1]]],
      ["on one point", [resistor("R1", 0, 0), resistor("R2", 4, 0)], "R1:2", "R2:1", [[4, 1]]],
      ["side by side, both facing up", [resistor("R4", 12, 0, 90), resistor("R5", 14, 0, 90)], "R4:1", "R5:1", [[13, 0], [15, 0]]],
      ["side by side, both facing down", [resistor("R4", 12, 0, 90), resistor("R5", 14, 0, 90)], "R4:2", "R5:2", [[13, 4], [15, 4]]],
      ["one facing across, one up", [resistor("R3", 0, 6), part("D1", "led", 4, 7, 90)], "R3:2", "D1:1", [[4, 7], [5, 7]]],
      ["one above the other, both facing left", [resistor("R1", 0, 0), resistor("R2", 0, 4)], "R1:1", "R2:1", [[0, 1], [0, 5]]],
      ["facing a turned part two rows down", [resistor("R6", 12, 7), resistor("R7", 13, 9, 180)], "R6:2", "R7:1", [[16, 8], [17, 8], [17, 10]]],
    ]
    for (const [name, objects, from, to, want] of near) expect.soft(routed(docOf(objects), from, to), name).toEqual(want)
  })

  it("is the cheapest for every pair of pin directions up to three cells apart", () => {
    const wrong: string[] = []
    let scenes = 0
    for (const ra of QUARTERS)
      for (const rb of QUARTERS)
        for (let dx = -3; dx <= 3; dx++)
          for (let dy = -3; dy <= 3; dy++) {
            const r1 = resistor("R1", 0, 0, ra)
            const probe = resistor("R2", 0, 0, rb)
            const [from, to] = [pinAt(r1, "2"), pinAt(probe, "1")]
            const r2 = { ...probe, x: from.x + dx * GRID - to.x, y: from.y + dy * GRID - to.y }
            if (!fits([r1], r2)) continue
            scenes++
            const off = offReference(docOf([r1, r2]), pin("R1:2"), pin("R2:1"))
            if (off) wrong.push(`R1 at ${ra}°, R2 at ${rb}°, ${dx},${dy} apart: ${off}`)
          }
    expect(scenes).toBeGreaterThan(600)
    expect(wrong).toEqual([])
  })

  it("weighs a crossing between one bend and two, then bends, then length", () => {
    const cases: [string, Schematic, string, { crossings: number; bends: number; length: number }][] = [
      ["round a body", inOneRow([], resistor("R9", 7, -1, 90)), "R2:1", { crossings: 0, bends: 2, length: 14 }],
      ["off a row another net takes", inOneRow(path([6, 1], [10, 1])), "R2:1", { crossings: 0, bends: 2, length: 10 }],
      ["the corner that crosses nothing", pastWire(-1, 3), "R3:1", { crossings: 0, bends: 1, length: 10 }],
      ["one crossing, not two bends", inOneRow(path([8, -3], [8, 5])), "R2:1", { crossings: 1, bends: 0, length: 8 }],
      ["one more bend, not a crossing", pastWire(-1, 6), "R3:1", { crossings: 0, bends: 2, length: 16 }],
      ["a longer way with fewer bends", bendsOrLength(), "R2:1", { crossings: 0, bends: 2, length: 18 }],
    ]
    for (const [name, doc, to, want] of cases) {
      const route = routed(doc, "R1:2", to)
      const target = pinAt(doc.objects.find((o) => o.id === to.slice(0, 2))!, "1")
      expect.soft(shapeOf(doc, (route ?? []).map(([x, y]) => at(x, y))), name).toEqual({ ...want, faults: [] })
      expect.soft(bestShape(doc, at(4, 1), target), `${name}: the reference`).toEqual(want)
      expect.soft(partition(laid(doc, route)), `${name}: joins the two pins alone`).toEqual([["R1:2", to]])
    }
    expect(bestShape(bendsOrLength(), at(4, 1), at(14, 7), "length before bends")).toMatchObject({ bends: 3, length: 16 })
  })

  it("is the cheapest however far outside the two pins it leads", () => {
    // Over the wire's top: up from (4, 1), six cells across, down to (10, 5). Two bends at any height beat a bend and a crossing.
    for (const top of [-1, -3, -8, -20, -50, -100])
      expect.soft(routed(pastWire(top, 6), "R1:2", "R3:1"), `the wire ends at y = ${top}`).toEqual([[4, 1], [4, top - 1], [10, top - 1], [10, 5]])
  })

  it("is the cheapest among long wires of other nets at random", () => {
    const wrong: string[] = []
    let compared = 0
    for (let seed = 1; seed <= 120; seed++) {
      const rnd = random(seed * 7907)
      const r1 = resistor("R1", 0, 0, rnd.pick(QUARTERS))
      const r2 = resistor("R2", rnd.int(6, 14), rnd.int(-8, 8), rnd.pick(QUARTERS))
      if (!fits([r1], r2)) continue
      const wires = Array.from({ length: rnd.int(1, 4) }, () => {
        const along = [rnd.int(-30, 0), rnd.int(2, 30)]
        const across = rnd.int(-10, 16)
        return rnd.chance(0.5) ? seg(at(across, along[0]), at(across, along[1])) : seg(at(along[0], across), at(along[1], across))
      })
      const doc = docOf([r1, r2], wires)
      if (wires.some((w) => pinsOf(doc.objects).some((p) => contains(w, p.at)))) continue
      compared++
      const off = offReference(doc, pin("R1:2"), pin("R2:1"))
      if (off) wrong.push(`seed ${seed}: ${off}`)
    }
    expect(compared).toBeGreaterThan(40)
    expect(wrong).toEqual([])
  })

  it("runs the first leg of an equal route along the start pin's axis", () => {
    const beside = docOf([resistor("R1", 0, 0), resistor("R2", 5, 1)])
    expect.soft(routed(beside, "R1:2", "R2:1")).toEqual([[4, 1], [5, 1], [5, 2]])
    expect.soft(routed(beside, "R2:1", "R1:2")).toEqual([[5, 2], [4, 2], [4, 1]])
    const upright = docOf([resistor("R1", 0, 0), resistor("R2", 4, 2, 90)])
    expect.soft(routed(upright, "R1:2", "R2:1")).toEqual([[4, 1], [5, 1], [5, 2]])
    expect.soft(routed(upright, "R2:1", "R1:2"), "from a pin facing up").toEqual([[5, 2], [5, 1], [4, 1]])
  })

  it("does not depend on the order of the parts and wires in the document", () => {
    const slip = docOf([board(NUCLEO), resistor("R1", -6, 18), resistor("R4", -12, 19)], path([5, 19], [-2, 19]))
    for (const [doc, from, to] of [[bendsOrLength(), "R1:2", "R2:1"], [slip, "U1:CN8-6", "R4:2"], [pastWire(-1, 6), "R1:2", "R3:1"]] as const)
      expect.soft(routed({ ...doc, objects: doc.objects.toReversed(), wires: doc.wires.toReversed() }, from, to), `${from} to ${to}`).toEqual(routed(doc, from, to))
  })

  it("runs to and from a point with no pin", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R9", 7, -1, 90)])
    expect.soft(offReference(doc, pin("R1:2"), { at: at(12, 1) }), "from a pin").toBeNull()
    expect.soft(offReference(doc, { at: at(12, 1) }, pin("R1:2")), "to a pin").toBeNull()
    expect.soft(cells(routeBetween(docOf([]), { at: at(2, 3) }, { at: at(5, 7) }))?.length, "one corner").toBe(3)
    expect.soft(offReference(docOf([]), { at: at(2, 3) }, { at: at(5, 7) }), "between two points").toBeNull()
  })
})
