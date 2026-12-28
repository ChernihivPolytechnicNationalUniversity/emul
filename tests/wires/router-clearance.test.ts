import { describe, expect, it } from "vitest"
import { bodiesOf } from "@/schematic/body-crossing"
import { checked } from "@/schematic/checker"
import { examples } from "@/schematic/examples"
import { withFieldAt } from "@/schematic/fields"
import { GRID, type Point } from "@/schematic/geometry"
import { stamped, upgraded } from "@/schematic/migrate"
import { footprints } from "@/schematic/placement"
import { getDef } from "@/schematic/registry"
import type { Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { isRerouteRefusal, rerouted, routeBetween } from "@/schematic/wires/router"
import { contains, passesInside, samePoint, segmentsMeet } from "@/schematic/wires/segment"
import { cells, shapeOf } from "../lib/route-reference"
import { board, comesBack, laid, legsOf, offReference, path, pictureOf, pin, resistor, routed } from "../lib/route-scene"
import { at, docOf, drawVia, newId, part, partition, pinAt, seg, wiringFor } from "../lib/wire-bench"
import { geometryOf } from "../lib/wire-reference"

type Leg = { readonly a: Point; readonly b: Point }

/** Legs closer than a quarter cell to a part's drawn outline, along it. */
function alongOutlines(doc: Schematic, legs: readonly Leg[]): string[] {
  const found: string[] = []
  for (const { object, contour } of bodiesOf(doc.objects)) {
    if (getDef(object.def)?.pinsAreSockets) continue
    for (const { a: p, b: q } of contour.flatMap((corners) => legsOf([...corners, corners[0]])))
      for (const { a, b } of legs) {
        const level = a.y === b.y
        if (level ? p.y !== q.y : p.x !== q.x) continue
        const [across, along] = level ? (["y", "x"] as const) : (["x", "y"] as const)
        if (Math.abs(a[across] - p[across]) >= GRID / 4) continue
        const shared = Math.min(Math.max(a[along], b[along]), Math.max(p[along], q[along])) - Math.max(Math.min(a[along], b[along]), Math.min(p[along], q[along]))
        if (shared > 1e-6) found.push(`${object.id}: ${JSON.stringify(cells([a, b]))}`)
      }
  }
  return found
}

const R1_TO_R3 = [resistor("R1", 0, 0), resistor("R3", 9, 5, 90)]
const OTHER_CORNER = [[4, 1], [4, 5], [10, 5]]
const upright = () => [resistor("R1", 0, 0, 90), resistor("R2", 0, 12, 90)]
const orthogonal = (route: readonly (readonly [number, number])[]) => route.every(([x, y], i) => i === 0 || x === route[i - 1][0] || y === route[i - 1][1])

describe("router clearance", () => {
  it("goes round a printed reference or value, wherever it was moved", () => {
    for (const field of ["ref", "value"] as const) {
      const print = withFieldAt(resistor("R3", 50, 50, 90), field, at(8.5, 1), GRID, getDef("resistor")!)
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 14, 0), print])
      const crossed = (d: Schematic) => checked(d).filter((f) => f.kind === "field-on-wire")
      const straight = laid(doc, [[4, 1], [14, 1]])
      expect.soft(crossed(straight), `${field}: straight across the print`).toHaveLength(1)
      expect.soft(crossed(laid(doc, routed(doc, "R1:2", "R2:1"))), `${field}: routed`).toEqual([])
      expect.soft(crossed(drawVia(doc, wiringFor(doc), at(4, 1), [], at(14, 1)).after!), `${field}: drawn from pin to pin`).toEqual([])
      const again = rerouted(straight, straight.wires[0].id, newId)
      expect.soft(isRerouteRefusal(again) ? again.refused : crossed(again), `${field}: laid again`).toEqual([])
    }
  })

  it("leaves a wire drawn or saved across a print where it is", () => {
    const print = withFieldAt(resistor("R3", 50, 50, 90), "value", at(8.5, 1), GRID, getDef("resistor")!)
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 14, 0), print])
    const straight = pictureOf(path([4, 1], [14, 1]))
    const drawn = drawVia(doc, wiringFor(doc), at(4, 1), [at(10, 1)], at(14, 1)).after!
    expect.soft(geometryOf(drawn.wires), "through a clicked corner").toEqual(straight)
    expect.soft(geometryOf(upgraded(stamped(drawn)).doc.wires), "saved as segments").toEqual(straight)
    const saved = { ...doc, wires: [{ id: "w", from: { object: "R1", pin: "2" }, to: { object: "R2", pin: "1" } }] }
    expect.soft(geometryOf(upgraded(saved).doc.wires), "saved from pin to pin").toEqual(straight)
  })

  it("reaches an op-amp's supply pin inside the part's box from outside its outline", () => {
    const amp = part("U1", "opamp-tl072", 10, 10)
    const [x, y] = cells([pinAt(amp, "V+")])![0]
    const { box } = footprints(amp, GRID)!.body
    expect.soft(x * GRID > box.x && x * GRID < box.x + box.w && y * GRID > box.y && y * GRID < box.y + box.h, "V+ lies inside the box").toBe(true)
    const doc = docOf([amp, resistor("R1", x - 1, y - 8, 90)])
    expect.soft(routed(doc, "R1:2", "U1:V+")).toEqual([[x, y - 4], [x, y]])
    expect.soft(checked(laid(doc, routed(doc, "R1:2", "U1:V+"))).filter((f) => f.kind === "wire-through-body")).toEqual([])
  })

  it("does not reach a point inside a body", () => {
    expect(routeBetween(docOf([resistor("R9", 0, 0)]), { at: at(2, 1) }, { at: at(6, 1) })).toBeNull()
  })

  it("keeps off the drawn outline of a chip whose pins have no leads", () => {
    const wrong: string[] = []
    for (const def of ["ne555", "opamp-generic", "opamp-lm358", "tp4056", "mt3608"]) {
      let routes = 0
      for (const rotation of [0, 90, 180, 270]) {
        const doc = docOf([part("U1", def, 0, 0, rotation), resistor("R9", 14, 14)])
        const keys = pinsOf(doc.objects).map((p) => p.key)
        for (const from of keys.filter((k) => k.startsWith("U1")))
          for (const to of keys.filter((k) => k > from || k.startsWith("R9"))) {
            const route = routeBetween(doc, pin(from), pin(to))
            if (!route) continue
            routes++
            for (const leg of alongOutlines(doc, legsOf(route))) wrong.push(`${def} at ${rotation}°, ${from} to ${to}: ${leg}`)
          }
      }
      expect.soft(routes, `${def}: routes`).toBeGreaterThan(10)
    }
    expect(wrong).toEqual([])
    const doc = docOf([part("U1", "tp4056", 0, 0)])
    const [[x, vcc], [, ce]] = cells([pinAt(doc.objects[0], "VCC"), pinAt(doc.objects[0], "CE")])!
    expect(routed(doc, "U1:VCC", "U1:CE"), "two pins of one edge: out a cell, down, back in").toEqual([[x, vcc], [x - 1, vcc], [x - 1, ce], [x, ce]])
  })

  it("leaves no example's wire along an outline or across a jumper's shunt", () => {
    const wrong: string[] = []
    for (const example of examples) {
      const doc = example.build(GRID)
      wrong.push(...alongOutlines(doc, doc.wires).map((leg) => `${example.id}: along ${leg}`))
      for (const p of pinsOf(doc.objects)) {
        if (!p.shunt) continue
        const far = { x: p.at.x + p.shunt.x, y: p.at.y + p.shunt.y }
        for (const s of doc.wires) if (passesInside(s, p.at) || contains(s, far) || (segmentsMeet(s, { a: p.at, b: far }) && !samePoint(s.a, p.at) && !samePoint(s.b, p.at))) wrong.push(`${example.id}: ${p.key}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("keeps off the shunts of the Open746I-C's power jumper", () => {
    const doc = docOf([board("open746i-c"), resistor("Ra", 10, 16), resistor("Rb", 24, 16), resistor("Rc", 14, 6, 90)])
    const shunted = pinsOf(doc.objects).filter((p) => p.shunt)
    expect.soft(shunted.map((p) => p.key).sort()).toEqual(["U1:VBAT", "U1:VCP-CTS", "U1:VCP-RTS", "U1:VCP-RX", "U1:VCP-TX", "U1:VREF+"])
    const ends = ["Ra:1", "Ra:2", "Rb:1", "Rb:2", "Rc:1", "Rc:2", "U1:VBAT", "U1:VREF+"]
    const wrong: string[] = []
    let routes = 0
    for (const from of ends)
      for (const to of ends.filter((k) => k > from && k.slice(0, 2) !== from.slice(0, 2))) {
        const route = routeBetween(doc, pin(from), pin(to))
        if (!route) continue
        routes++
        for (const p of shunted) {
          const far = { x: p.at.x + p.shunt!.x, y: p.at.y + p.shunt!.y }
          for (const s of legsOf(route)) if (contains(s, far) || (segmentsMeet(s, { a: p.at, b: far }) && !samePoint(s.a, p.at) && !samePoint(s.b, p.at))) wrong.push(`${from} to ${to}: on ${p.key}'s shunt`)
        }
      }
    expect(routes).toBeGreaterThan(10)
    expect(wrong).toEqual([])
  })

  it("crosses another net's wire between whole cells, and never passes its end there", () => {
    const across = routeBetween(docOf([], path([3.5, 0], [3.5, 8])), { at: at(1, 4) }, { at: at(6, 4) })
    expect.soft(cells(across)).toEqual([[1, 4], [6, 4]])
    const doc = docOf([], path([3.5, 4], [3.5, 8]))
    expect.soft(offReference(doc, { at: at(1, 4) }, { at: at(6, 4) }), "round the end").toBeNull()
    expect.soft(routeBetween(doc, { at: at(1, 4) }, { at: at(6, 4) })!.length).toBeGreaterThan(2)
  })

  it("pays for crossing another net's diagonal as for any wire, and never turns on it", () => {
    for (const [name, a, b] of [
      ["crossed between whole cells", at(6, -1), at(9, 4)],
      ["crossed on a whole cell", at(5, -1), at(9, 3)],
      ["under the corner", at(8, -1), at(12, 3)],
      ["ending on the corner", at(10, 1), at(12, -1)],
    ] as const) {
      const doc = docOf(R1_TO_R3, [seg(a, b)])
      expect.soft(routed(doc, "R1:2", "R3:1"), name).toEqual(OTHER_CORNER)
      expect.soft(offReference(doc, pin("R1:2"), pin("R3:1")), name).toBeNull()
      expect.soft(partition(laid(doc, OTHER_CORNER as [number, number][])), name).toEqual([["R1:2", "R3:1"]])
    }
    const only = docOf(upright(), [seg(at(-3, 7), at(3, 9))])
    expect.soft(routed(only, "R1:2", "R2:1"), "straight across a steep one").toEqual([[1, 4], [1, 12]])
  })

  it("takes more bends rather than turn on another net's diagonal", () => {
    const doc = docOf([...R1_TO_R3, resistor("R5", 14, 4)], [seg(at(7, -2), at(14, 5)), ...path([4, 0], [4, -3]), ...path([4, 2], [4, 5]), ...path([9, 5], [6, 5]), ...path([11, 5], [12, 5])])
    const route = routed(doc, "R1:2", "R3:1")!
    expect.soft(route, "the only route of one bend turns at (10, 1), on the diagonal").not.toContainEqual([10, 1])
    expect.soft(partition(laid(doc, route))).toEqual([["R1:2", "R3:1"]])
  })

  it("never passes the end of another net's diagonal, on a whole cell or a half", () => {
    for (const [name, objects, wire, end] of [
      ["on a whole cell", [resistor("R1", 0, 0), resistor("R2", 12, 0)], seg(at(8, 1), at(9, -2)), at(8, 1)],
      ["on a half cell", upright(), seg(at(1, 8.5), at(4, 10)), at(1, 8.5)],
    ] as const) {
      const doc = docOf([...objects], [wire])
      const route = routed(doc, "R1:2", "R2:1")!
      expect.soft(orthogonal(route), name).toBe(true)
      expect.soft(legsOf(route.map(([x, y]) => at(x, y))).some((leg) => contains(leg, end)), name).toBe(false)
      expect.soft(partition(laid(doc, route)), name).toEqual([["R1:2", "R2:1"]])
    }
  })

  it("leaves no example's wire coming back through a point it passed", () => {
    const wrong = examples.flatMap((example) => {
      const doc = example.build(GRID)
      return wiringFor(doc).runs.filter((r) => comesBack(r.points)).map((r) => `${example.id}: ${JSON.stringify(cells(r.points))}`)
    })
    expect(wrong).toEqual([])
  })

  it("is judged by a reference that sees what a route may not do", () => {
    const { faults } = shapeOf(docOf([]), [at(0, 0), at(0, 0.5)])
    expect.soft(faults).toEqual(["(0, 0.5) is off the whole-cell grid"])
    const turning = [at(4, 1), at(10, 1), at(10, 5)]
    expect.soft(shapeOf(docOf(R1_TO_R3, [seg(at(6, -1), at(9, 4))]), turning)).toEqual({ crossings: 1, bends: 1, length: 10, faults: [] })
    expect.soft(shapeOf(docOf(R1_TO_R3, [seg(at(8, -1), at(12, 3))]), turning).faults.join(), "a turn on a wire").toContain("turns at (10, 1)")
    expect.soft(shapeOf(docOf(R1_TO_R3, [seg(at(10, 1), at(12, -1))]), turning).faults.join(), "a wire's end").toContain("touches the end")
    const header = docOf([board("nucleo-f429zi")])
    expect.soft(shapeOf(header, [at(6, 19), at(-2, 19)]).faults, "along a socket's row").toEqual([])
    expect.soft(shapeOf(header, [at(5, 19), at(5, 26)]).faults.join(), "down a header").toContain("passes along the header column")
  })
})
