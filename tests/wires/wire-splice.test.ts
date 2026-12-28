import { describe, expect, it } from "vitest"
import { checked } from "@/schematic/checker"
import { GRID, type Point } from "@/schematic/geometry"
import { stamped, upgraded } from "@/schematic/migrate"
import { freeSpot } from "@/schematic/placement"
import { PartDrag } from "@/schematic/rubber-band"
import type { Schematic } from "@/schematic/types"
import { pinsOf, placedObject } from "@/schematic/wire-edits"
import { junctionsOf } from "@/schematic/wires/graph"
import { at, docOf, newId, part, partition, resistor, seg, viewOf, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations, sortedPoints } from "../lib/wire-reference"

const c = (v: number) => v * GRID
const line = () => docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), resistor("R3", 6, 4)], [seg(at(4, 1), at(16, 1))])
const covers = (doc: Schematic, from: Point, to: Point) =>
  doc.wires.some((s) => s.a.y === from.y && s.b.y === from.y && Math.min(s.a.x, s.b.x) <= from.x && Math.max(s.a.x, s.b.x) >= to.x) ||
  doc.wires.filter((s) => s.a.y === from.y && s.b.y === from.y && Math.min(s.a.x, s.b.x) < to.x && Math.max(s.a.x, s.b.x) > from.x).reduce((sum, s) => sum + Math.min(to.x, Math.max(s.a.x, s.b.x)) - Math.max(from.x, Math.min(s.a.x, s.b.x)), 0) >= to.x - from.x
const dropped = (doc: Schematic, id: string, dx: number, dy: number, detach = false) => new PartDrag(doc, wiringFor(doc), { objects: new Set([id]) }, { detach }).landed(c(dx), c(dy), newId)
const throughBody = (doc: Schematic) => checked(doc).filter((f) => f.kind === "wire-through-body")

describe("a two-pin part dropped on a wire", () => {
  it("goes into it in series: the wire is cut under its body, with no dot", () => {
    const landed = dropped(line(), "R3", 0, -4)
    expect.soft(landed.at, "R3 lands where it was let go").toEqual({ x: 0, y: c(-4) })
    expect.soft(geometryOf(landed.doc.wires), "the wire cut between (6, 1) and (10, 1)").toEqual(geometryOf([seg(at(4, 1), at(6, 1)), seg(at(10, 1), at(16, 1))]))
    expect.soft(partition(landed.doc), "R1–R3–R2 in series").toEqual([
      ["R1:2", "R3:1"],
      ["R2:1", "R3:2"],
    ])
    expect.soft(junctionsOf(viewOf(landed.doc)), "a pin and one end: no dot").toEqual([])
    expect.soft(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects)), "normal form").toEqual([])
  })

  it("goes into it in series whatever its symbol", () => {
    for (const def of ["capacitor", "inductor", "diode", "led", "zener"]) {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), part("X3", def, 6, 4)], [seg(at(4, 1), at(16, 1))])
      const landed = dropped(doc, "X3", 0, -4)
      expect.soft(geometryOf(landed.doc.wires), `${def}: cut under its body`).toEqual(geometryOf([seg(at(4, 1), at(6, 1)), seg(at(10, 1), at(16, 1))]))
      expect.soft(partition(landed.doc), `${def}: in series`).toEqual([
        ["R1:2", "X3:1"],
        ["R2:1", "X3:2"],
      ])
    }
  })

  it("goes into an upright wire too, whichever way the wire was drawn", () => {
    for (const reversed of [false, true]) {
      const wire = reversed ? seg(at(1, 16), at(1, 4)) : seg(at(1, 4), at(1, 16))
      const doc = docOf([resistor("R1", 0, 0, 90), resistor("R2", 0, 16, 90), resistor("R3", 6, 6, 90)], [wire])
      const landed = dropped(doc, "R3", -6, 0)
      expect.soft(geometryOf(landed.doc.wires), `${reversed ? "drawn upwards" : "drawn downwards"}: cut between (1, 6) and (1, 10)`).toEqual(geometryOf([seg(at(1, 4), at(1, 6)), seg(at(1, 10), at(1, 16))]))
      expect.soft(partition(landed.doc), `${reversed ? "drawn upwards" : "drawn downwards"}: in series`).toEqual([
        ["R1:2", "R3:1"],
        ["R2:1", "R3:2"],
      ])
    }
  })

  it("replaces a wire its pins span, and leaves one half when one pin is on an end", () => {
    const whole = dropped(docOf([resistor("R1", 0, 0), resistor("R2", 8, 0), resistor("R3", 4, 4)], [seg(at(4, 1), at(8, 1))]), "R3", 0, -4)
    expect.soft(whole.doc.wires, "no wire left").toEqual([])
    expect.soft(partition(whole.doc), "R1–R3–R2 butted").toEqual([
      ["R1:2", "R3:1"],
      ["R2:1", "R3:2"],
    ])
    const half = dropped(docOf([resistor("R1", 0, 0), resistor("R2", 12, 0), resistor("R3", 4, 4)], [seg(at(4, 1), at(12, 1))]), "R3", 0, -4)
    expect.soft(geometryOf(half.doc.wires), "the half from (8, 1) to R2").toEqual(geometryOf([seg(at(8, 1), at(12, 1))]))
    expect.soft(partition(half.doc), "in series").toEqual([
      ["R1:2", "R3:1"],
      ["R2:1", "R3:2"],
    ])
    expect.soft(normalFormViolations(half.doc.wires, pinsOf(half.doc.objects)), "normal form").toEqual([])
  })

  it("goes into it from the palette, where it was let go", () => {
    expect.soft(freeSpot({ objects: [], routes: wiringFor(docOf([], [seg(at(5, 1), at(15, 1))])).routes, grid: GRID }, [resistor("R2", 8, 0)]), "both pins on one straight wire: not moved").toEqual({ x: 0, y: 0 })
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0)], [seg(at(4, 1), at(16, 1))])
    const added = placedObject(doc, resistor("R3", 6, 0), newId)
    expect.soft(geometryOf(added.wires), "cut under R3").toEqual(geometryOf([seg(at(4, 1), at(6, 1)), seg(at(10, 1), at(16, 1))]))
    expect.soft(partition(added), "in series").toEqual([
      ["R1:2", "R3:1"],
      ["R2:1", "R3:2"],
    ])
  })

  it("goes into it with Alt held, its own old wires left behind", () => {
    const doc = docOf([resistor("R1", 2, 2)], [
      { id: "own", a: at(6, 3), b: at(9, 3) },
      { id: "line", a: at(10, 10), b: at(24, 10) },
    ])
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["R1"]) }, { detach: true }).landed(c(12), c(7), newId)
    expect.soft(landed.refused, "nothing refused").toBeUndefined()
    const moved = landed.doc.objects.find((o) => o.id === "R1")!
    expect.soft([moved.x / GRID, moved.y / GRID], "R1 now at (14, 9)").toEqual([14, 9])
    expect.soft(geometryOf(landed.doc.wires), "the line cut under R1's body, the old wire left where it was").toEqual(geometryOf([
      { id: "own", a: at(6, 3), b: at(9, 3) },
      { id: "l", a: at(10, 10), b: at(14, 10) },
      { id: "r", a: at(18, 10), b: at(24, 10) },
    ]))
  })

  it("connects with a dot and cuts nothing when only one pin is on the wire", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), resistor("R3", 5, 4, 90)], [seg(at(4, 1), at(16, 1))])
    const landed = dropped(doc, "R3", 0, -3)
    expect.soft(covers(landed.doc, at(4, 1), at(16, 1)), "nothing cut").toBe(true)
    expect.soft(sortedPoints(junctionsOf(viewOf(landed.doc))), "a dot at R3's pin").toEqual([at(6, 1)])
    expect.soft(partition(landed.doc), "one net").toEqual([["R1:2", "R2:1", "R3:1"]])
  })

  it("lands clear of the wire when it has three pins", () => {
    const doc = docOf([resistor("R1", 8, -8, 90), resistor("R2", 8, 8, 90), { id: "Q1", def: "npn", x: c(12), y: c(-6), props: { ref: "Q1" } }], [seg(at(9, -4), at(9, 8))])
    const landed = dropped(doc, "Q1", -6, 5)
    expect.soft(landed.at.x === c(-6) && landed.at.y === c(5), "not over the wire, where collector and emitter would sit on it").toBe(false)
    expect.soft(throughBody(landed.doc), "no wire through Q1").toEqual([])
    expect.soft(covers(landed.doc, at(9, -4), at(9, 8)), "the wire whole").toBe(true)
  })

  it("lands clear of a branch point between its pins", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), resistor("R4", 7, 6, 90), resistor("R3", 6, -6)], [seg(at(4, 1), at(16, 1)), seg(at(8, 1), at(8, 6))])
    const landed = dropped(doc, "R3", 0, 6)
    expect.soft(landed.at.x === 0 && landed.at.y === c(6), "not over the branch point").toBe(false)
    expect.soft(throughBody(landed.doc), "no wire through R3").toEqual([])
    expect.soft(covers(landed.doc, at(4, 1), at(16, 1)), "the spine stays whole").toBe(true)
    expect.soft(partition(landed.doc).find((g) => g.includes("R4:1")), "R4 still on the spine").toEqual(expect.arrayContaining(["R1:2", "R2:1", "R4:1"]))
  })

  it("leaves each half its colour and a colour boundary where it was", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), resistor("R3", 6, 4)], [seg(at(4, 1), at(12, 1), "red"), seg(at(12, 1), at(16, 1), "blue")])
    expect(geometryOf(dropped(doc, "R3", 0, -4).doc.wires)).toEqual(geometryOf([seg(at(4, 1), at(6, 1), "red"), seg(at(10, 1), at(12, 1), "red"), seg(at(12, 1), at(16, 1), "blue")]))
    const across = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), resistor("R3", 10, 4)], [seg(at(4, 1), at(12, 1), "red"), seg(at(12, 1), at(16, 1), "blue")])
    const landed = dropped(across, "R3", 0, -4)
    expect.soft(geometryOf(landed.doc.wires), "cut across the boundary").toEqual(geometryOf([seg(at(4, 1), at(10, 1), "red"), seg(at(14, 1), at(16, 1), "blue")]))
  })

  it("is not spliced when an old document with it is opened", () => {
    const doc = docOf([resistor("R1", 0, 0), resistor("R2", 16, 0), resistor("R3", 6, 0)], [seg(at(4, 1), at(16, 1))])
    const reopened = upgraded(JSON.parse(JSON.stringify(stamped(doc)))).doc
    expect.soft(partition(reopened), "R3 shorted as drawn").toEqual(partition(doc))
    expect.soft(covers(reopened, at(4, 1), at(16, 1)), "the wire whole").toBe(true)
  })
})
