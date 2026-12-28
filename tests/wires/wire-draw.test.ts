import { describe, expect, it } from "vitest"
import { refusedStretches } from "@/schematic/conflict-marks"
import { GRID, objectRect, type Point } from "@/schematic/geometry"
import type { Schematic } from "@/schematic/types"
import { drawEndAt, drawnTo, flipPosture, isRefusal, laysClear, pointerAt, previewOf, startDrawing, withCorner, withoutCorner, type DrawEnd, type Drawing, type LineMode } from "@/schematic/wire-draw"
import { connectPins, pinsOf } from "@/schematic/wire-edits"
import { danglingEnds, junctionsOf } from "@/schematic/wires/graph"
import { routeAround } from "@/schematic/wires/router"
import { samePoint } from "@/schematic/wires/segment"
import { diagonalNormalFormViolations } from "../lib/diagonal-reference"
import { netChanges } from "../lib/net-changes"
import { at, begin, cells, docOf, drawVia, ground, newId, part, partition, path, pinAt, resistor, seg, supply, viewOf, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations, sortedPoints } from "../lib/wire-reference"

const field = (p: Point): DrawEnd => ({ kind: "field", at: p })
const towards = (d: Drawing, ...points: Point[]) => points.reduce(pointerAt, d)

function drawing(doc: Schematic, from: Point, mode: LineMode = "90") {
  const wiring = wiringFor(doc)
  return { wiring, d: begin(wiring, from, mode) }
}

function drawn(doc: Schematic, from: Point, target: Point, moves: Point[] = [target]): Schematic {
  const { wiring, d } = drawing(doc, from)
  const result = drawnTo(doc, wiring, towards(d, ...moves), drawEndAt(wiring, target), newId)
  if (isRefusal(result)) throw new Error(`refused: ${result.refused} at (${result.at.x / GRID}, ${result.at.y / GRID})`)
  return result
}

function lay(doc: Schematic, from: Point, to: Point, mode: LineMode = "90", corners: Point[] = []) {
  const { wiring, d } = drawing(doc, from, mode)
  const held = corners.reduce((d: Drawing, p) => {
    const corner = withCorner(doc, wiring, pointerAt(d, p), p)
    if (isRefusal(corner)) throw new Error(corner.refused)
    return corner
  }, d)
  const target = drawEndAt(wiring, to)
  const aimed = pointerAt(held, to)
  const preview = previewOf(doc, wiring, aimed, target)
  expect.soft(preview.refused, "the preview allows every contact on the route").toBeNull()
  expect.soft(refusedStretches(preview.points, preview.refused), "no conflict stretch in the preview").toEqual([])
  const after = drawnTo(doc, wiring, aimed, target, newId)
  expect.soft(isRefusal(after), "the click lays the preview").toBe(false)
  if (isRefusal(after)) throw new Error(after.refused)
  const expected = docOf(doc.objects, [...doc.wires, ...preview.points.slice(1).map((p, i) => seg(preview.points[i], p))])
  expect.soft(geometryOf(after.wires), "the laid geometry equals the preview in normal form").toEqual(geometryOf(expected.wires))
  expect.soft(diagonalNormalFormViolations(after.wires, pinsOf(after.objects)), "every contact is split in normal form").toEqual([])
  return { after, preview }
}

function foreignStub() {
  return docOf([resistor("A", 0, 0), resistor("R4", 6, 4, 90)], [seg(at(4, 1), at(10, 1))])
}

type Case = [def: string, pin: string, rotation: number, resistor: [number, number, number], to: string]
function bench([def, pin, rotation, [x, y, r], to]: Case) {
  const [U, R] = [part("U", def, 100, 100, rotation), resistor("R", x, y, r)]
  return { from: pinAt(U, pin), to: pinAt(R, to), doc: docOf([U, R]), asked: [[`R:${to}`, `U:${pin}`]] }
}

describe("drawing a wire", () => {
  describe("its way while the pointer moves", () => {
    it("leaves a pin along its axis when the pointer is ahead, whichever way it moved first", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const { wiring, d } = drawing(doc, at(4, 1))
      expect.soft(previewOf(doc, wiring, pointerAt(d, at(8, 4))).points, "out of R1's right pin to the right, then down").toEqual([at(4, 1), at(8, 1), at(8, 4)])
      expect.soft(previewOf(doc, wiring, pointerAt(d, at(9, 1))).points, "level ahead: one straight leg").toEqual([at(4, 1), at(9, 1)])
      expect.soft(previewOf(doc, wiring, towards(d, at(4, 3), at(8, 4))).points, "moved down first, still out along the pin").toEqual([at(4, 1), at(8, 1), at(8, 4)])
    })

    it("turns at the pin itself when the pointer is beside or behind it", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const { wiring, d } = drawing(doc, at(4, 1))
      expect.soft(previewOf(doc, wiring, pointerAt(d, at(4, 5))).points, "straight below the pin: straight down").toEqual([at(4, 1), at(4, 5)])
      expect.soft(previewOf(doc, wiring, pointerAt(d, at(2, 4))).points, "behind and below: down from the pin, then back").toEqual([at(4, 1), at(4, 4), at(2, 4)])
    })

    it("keeps the axis the pointer first moved along elsewhere, and / flips it", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const { wiring, d } = drawing(doc, at(10, 10))
      const down = towards(d, at(10, 12), at(14, 15))
      expect.soft(previewOf(doc, wiring, down).points, "moved down first: down, then across").toEqual([at(10, 10), at(10, 15), at(14, 15)])
      expect.soft(previewOf(doc, wiring, flipPosture(down)).points, "`/`: across, then down").toEqual([at(10, 10), at(14, 10), at(14, 15)])
      const across = towards(d, at(13, 10), at(14, 15))
      expect.soft(previewOf(doc, wiring, across).points, "moved across first: across, then down").toEqual([at(10, 10), at(14, 10), at(14, 15)])
    })

    it("fixes a corner at a click and gives it back on Backspace", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const { wiring, d } = drawing(doc, at(10, 10))
      const first = pointerAt(d, at(14, 12))
      expect.soft(previewOf(doc, wiring, first).points, "the first L").toEqual([at(10, 10), at(14, 10), at(14, 12)])
      const clicked = withCorner(doc, wiring, first, at(14, 12))
      if (isRefusal(clicked)) throw new Error("a corner on empty field is never refused")
      expect.soft(previewOf(doc, wiring, pointerAt(clicked, at(16, 16))).points, "the next L leaves the corner across the last leg").toEqual([at(10, 10), at(14, 10), at(14, 12), at(16, 12), at(16, 16)])
      const back = withoutCorner(pointerAt(clicked, at(14, 12)))
      expect.soft(previewOf(doc, wiring, back).points, "Backspace: as before the click").toEqual(previewOf(doc, wiring, first).points)
    })

    it("gives back a flipped posture on Backspace, from bare field and from a pin", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const { wiring, d } = drawing(doc, at(10, 10))
      const flipped = flipPosture(pointerAt(d, at(14, 12)))
      const before = previewOf(doc, wiring, pointerAt(flipped, at(16, 16))).points
      const clicked = withCorner(doc, wiring, pointerAt(flipped, at(14, 12)), at(14, 12))
      if (isRefusal(clicked)) throw new Error("refused")
      expect.soft(previewOf(doc, wiring, pointerAt(withoutCorner(clicked), at(16, 16))).points, "as before the click, flipped").toEqual(before)

      const pin = drawing(doc, at(4, 1))
      const out = flipPosture(pointerAt(pin.d, at(8, 4)))
      const cornered = withCorner(doc, pin.wiring, out, at(8, 4))
      if (isRefusal(cornered)) throw new Error("refused")
      expect.soft(previewOf(doc, pin.wiring, pointerAt(withoutCorner(cornered), at(10, 5))).points, "down from the pin first, as flipped").toEqual([at(4, 1), at(4, 5), at(10, 5)])
    })

    it("goes round a body the plain L would cross on its way to a pin", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4), resistor("R9", 6, -2, 90)])
      const { wiring, d } = drawing(doc, at(4, 1))
      const target = drawEndAt(wiring, at(10, 5))
      const preview = previewOf(doc, wiring, pointerAt(d, at(10, 5)), target)
      const body = objectRect(doc.objects[2], GRID)
      const through = preview.points.slice(1).some((p, i) => {
        const q = preview.points[i]
        return Math.max(p.x, q.x) > body.x && Math.min(p.x, q.x) < body.x + body.w && Math.max(p.y, q.y) > body.y && Math.min(p.y, q.y) < body.y + body.h
      })
      expect.soft(preview.routed, "the router's path, not the plain L").toBe(true)
      expect.soft(through, "it does not cross R9").toBe(false)
      expect.soft(preview.points.at(-1), "and still ends on R2's pin").toEqual(at(10, 5))
    })

    it("goes round the target part's own body", () => {
      const doc = docOf([resistor("R1", 0, 4), resistor("R2", 10, 4)])
      const { wiring, d } = drawing(doc, at(4, 5))
      const target = drawEndAt(wiring, at(14, 5))
      const preview = previewOf(doc, wiring, pointerAt(d, at(14, 5)), target)
      expect.soft(preview.routed, "the router's path").toBe(true)
      expect.soft(preview.refused, "not refused over R2's other pin").toBeNull()
    })

    it("goes round every contact on its way and joins none of them", () => {
      const objects = [resistor("R1", 0, 0), resistor("R2", 10, 4), resistor("R9", 6, -2, 90)]
      const base = docOf(objects)
      const start = at(4, 1)
      const target = at(10, 5)
      const { wiring, d } = drawing(base, start)
      const baseline = previewOf(base, wiring, pointerAt(d, target), drawEndAt(wiring, target))
      expect.soft(baseline.routed, "the obstructed L needs completion").toBe(true)
      const leg = baseline.points.slice(1).map((b, i) => ({ a: baseline.points[i], b })).find((s) => Math.abs(s.a.x - s.b.x) + Math.abs(s.a.y - s.b.y) >= 3 * GRID)!
      const vertical = leg.a.x === leg.b.x
      for (const kind of ["pin", "end", "half-cell end", "diagonal end", "half-cell diagonal end", "bend", "T"]) {
        const distance = kind.startsWith("half-cell") ? GRID / 2 : GRID
        const contact = { x: leg.a.x + Math.sign(leg.b.x - leg.a.x) * distance, y: leg.a.y + Math.sign(leg.b.y - leg.a.y) * distance }
        const side = (across: number, along = 0) => ({ x: contact.x + (vertical ? across : along) * GRID, y: contact.y + (vertical ? along : across) * GRID })
        const wires = [seg(contact, side(-1, kind.includes("diagonal") || kind === "bend" || kind === "T" ? 0.5 : 0))]
        if (kind === "bend" || kind === "T") wires.push(seg(contact, side(-1, -0.5)))
        if (kind === "T") wires.push(seg(contact, side(1)))
        const doc = kind === "pin"
          ? docOf([...objects, resistor("R3", contact.x / GRID - (vertical ? 0 : 1), contact.y / GRID - (vertical ? 1 : 0), vertical ? 0 : 90)])
          : docOf(objects, wires)
        const { after, preview } = lay(doc, start, target)
        expect.soft(preview.routed, `${kind}: completed by the router`).toBe(true)
        expect.soft(preview.points, `${kind}: a route of its own, off the contact`).not.toEqual(baseline.points)
        expect.soft(junctionsOf(viewOf(after)), `${kind}: no dot but the ones there before`).toEqual(junctionsOf(viewOf(doc)))
        expect.soft(partition(after), `${kind}: only the two pins asked for are joined`).toEqual([["R1:2", "R2:1"]])
        expect.soft(viewOf(after).nets.length, `${kind}: a stub keeps its own net`).toBe(kind === "pin" ? 1 : 2)
      }
    })

    it("shorts no third pin while an equally cheap clean route exists", () => {
      for (const c of [["potentiometer", "W", 0, [108, 99, 90], "2"], ["pnp", "B", 180, [93, 102, 0], "1"]] satisfies Case[]) {
        const { from, to, doc, asked } = bench(c)
        const wiring = wiringFor(doc)
        const clean = routeAround(wiring, { pin: { object: "U", pin: c[1] } }, { pin: { object: "R", pin: c[4] } })!
        const got = drawVia(doc, wiring, from, [], to)
        expect.soft(got.routed, `${c[0]}: the app's own route`).toBe(true)
        expect.soft(clean.length, `${c[0]}: the clean route has as many bends`).toBeLessThanOrEqual(got.points.length)
        expect.soft(partition(got.after!), `${c[0]}: drawn ${cells(got.points)}, clean ${cells(clean)}`).toEqual(asked)
      }
    })

    it("reaches by hand every pin that a clean route reaches", () => {
      for (const c of [
        ["ne555", "RESET", 0, [103, 99, 0], "2"],
        ["hc-sr04p", "ECHO", 0, [108, 109, 90], "1"],
        ["ky-040", "VCC", 0, [109, 102, 90], "1"],
        ["weact-blackpill-f401cc", "P2-8", 90, [96, 107, 180], "2"],
      ] satisfies Case[]) {
        const { from, to, doc, asked } = bench(c)
        expect.soft(partition(connectPins(doc, { object: "U", pin: c[1] }, { object: "R", pin: c[4] })), `${c[0]}: a clean way exists`).toEqual(asked)
        expect.soft(drawVia(doc, wiringFor(doc), from, [], to).refused, c[0]).toBeUndefined()
      }
    })

    it("fixes at a click the very line the preview showed", () => {
      const U = part("U", "weact-blackpill-f401cc", 100, 100)
      const doc = docOf([U])
      const wiring = wiringFor(doc)
      const from = pinAt(U, "P1-11")
      const to = at(116, 101)
      const aimed = pointerAt(begin(wiring, from), to)
      const shown = previewOf(doc, wiring, aimed)
      const laid = withCorner(doc, wiring, aimed, to)
      if (isRefusal(laid)) throw Error(laid.refused)
      expect(cells([from, ...laid.corners])).toBe(cells(shown.points))
    })
  })

  describe("its start and its end", () => {
    it("ends on a pin and joins the two pins", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 4)])
      const after = drawn(doc, at(4, 1), at(10, 5))
      expect.soft(geometryOf(after.wires), "out of R1 along its axis, then down onto R2's pin").toEqual(geometryOf(path(at(4, 1), at(10, 1), at(10, 5))))
      expect.soft(partition(after), "one net").toEqual([["R1:2", "R2:1"]])
      expect.soft(danglingEnds(viewOf(after)), "no open end").toEqual([])
      expect.soft(normalFormViolations(after.wires, pinsOf(after.objects)), "normal form").toEqual([])
    })

    it("branches off a wire's interior with a dot, started or finished there", () => {
      const doc = docOf([resistor("R2", 0, 0), resistor("R3", 12, 0), resistor("R1", 7, 4, 90)], [seg(at(4, 1), at(12, 1))])
      expect.soft(drawEndAt(wiringFor(doc), at(8, 1)).kind, "a point on a wire").toBe("wire")
      for (const [how, after] of [["finished", drawn(doc, at(8, 4), at(8, 1))], ["started", drawn(doc, at(8, 1), at(8, 4))]] as const) {
        expect.soft(sortedPoints(junctionsOf(viewOf(after))), `${how} there: the dot at the T`).toEqual([at(8, 1)])
        expect.soft(partition(after), `${how} there: three pins on one net`).toEqual([["R1:1", "R2:2", "R3:1"]])
      }
    })

    it("continues a wire from its open end, or into it, as one straight wire", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0)], [seg(at(4, 1), at(6, 1))])
      const into = drawn(doc, at(10, 1), at(6, 1))
      expect.soft(geometryOf(into.wires), "one wire from R1 to R2").toEqual(geometryOf([seg(at(4, 1), at(10, 1))]))
      expect.soft(junctionsOf(viewOf(into)), "no dot").toEqual([])
      const { wiring, d } = drawing(doc, at(6, 1))
      expect.soft(drawEndAt(wiring, at(6, 1)).kind, "the end is an end").toBe("end")
      const from = drawnTo(doc, wiring, pointerAt(d, at(9, 1)), field(at(9, 1)), newId)
      if (isRefusal(from)) throw new Error(from.refused)
      expect.soft(geometryOf(from.wires), "one longer wire").toEqual(geometryOf([seg(at(4, 1), at(9, 1))]))
    })

    it("ends on bare field with its end left open", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const { wiring, d } = drawing(doc, at(4, 1))
      const after = drawnTo(doc, wiring, pointerAt(d, at(8, 3)), field(at(8, 3)), newId)
      if (isRefusal(after)) throw new Error(after.refused)
      expect.soft(geometryOf(after.wires), "out and down").toEqual(geometryOf(path(at(4, 1), at(8, 1), at(8, 3))))
      expect.soft(danglingEnds(viewOf(after)), "the end hangs where it was finished").toEqual([at(8, 3)])
    })

    it("starts on bare field with its start left open", () => {
      const doc = docOf([resistor("R1", 0, 0)])
      const after = drawn(doc, at(8, 3), at(4, 1))
      expect.soft(geometryOf(after.wires), "across first, the way the pointer moved, then up onto the pin").toEqual(geometryOf(path(at(8, 3), at(4, 3), at(4, 1))))
      expect.soft(danglingEnds(viewOf(after)), "the start hangs").toEqual([at(8, 3)])
    })

    it("runs along the wire it started on, and splits it only where it leaves", () => {
      const doc = docOf([resistor("R2", 0, 0), resistor("R1", 7, 1, 90), resistor("R3", 12, 0)], [seg(at(4, 1), at(8, 1))])
      const after = drawn(doc, at(6, 1), at(12, 1))
      expect.soft(geometryOf(after.wires), "the spine and the new wire, split only at R1's pin").toEqual(geometryOf([seg(at(4, 1), at(8, 1)), seg(at(8, 1), at(12, 1))]))
      expect.soft(junctionsOf(viewOf(after)), "the dot on R1's pin").toEqual([at(8, 1)])
      expect.soft(partition(after), "one net").toEqual([["R1:1", "R2:2", "R3:1"]])

      const shorter = docOf([resistor("R2", 0, 0), resistor("R1", 7, 1, 90)], [seg(at(4, 1), at(8, 1))])
      const { wiring, d } = drawing(shorter, at(5, 1))
      const turned = drawnTo(shorter, wiring, towards(d, at(7, 1), at(6, 4)), field(at(6, 4)), newId)
      if (isRefusal(turned)) throw new Error(turned.refused)
      expect.soft(geometryOf(turned.wires), "the spine split at the leaving point").toEqual(geometryOf([seg(at(4, 1), at(6, 1)), seg(at(6, 1), at(8, 1)), seg(at(6, 1), at(6, 4))]))
      expect.soft(junctionsOf(viewOf(turned)), "the dot at the leaving point").toEqual([at(6, 1)])
    })

    it("ends on another net's wired pin and joins the two nets", () => {
      const doc = docOf(
        [resistor("R2", 0, 0), ground("G1", 3, 2), resistor("R1", 7, 1, 90), supply("V1", 7, -3, "VCC")],
        [seg(at(4, 1), at(4, 2)), seg(at(8, -1), at(8, 1))],
      )
      const { wiring, d } = drawing(doc, at(4, 1))
      expect.soft(previewOf(doc, wiring, pointerAt(d, at(8, 1)), drawEndAt(wiring, at(8, 1))).refused, "allowed").toBeNull()
      expect.soft(netChanges(wiring.circuit.nets, wiringFor(drawn(doc, at(4, 1), at(8, 1))).circuit.nets).joined.length, "one join").toBe(1)
    })

    it("joins two open ends of different nets", () => {
      const doc = docOf(
        [resistor("A", 0, 0), ground("G1", 3, 2), resistor("B", 14, 0), supply("V1", 13, -3, "VCC")],
        [seg(at(4, 1), at(4, 2)), seg(at(4, 1), at(6, 1)), seg(at(14, -1), at(14, 1)), seg(at(14, 1), at(10, 1))],
      )
      const { wiring, d } = drawing(doc, at(6, 1))
      const preview = previewOf(doc, wiring, pointerAt(d, at(10, 1)), drawEndAt(wiring, at(10, 1)))
      expect.soft(preview.refused, "allowed").toBeNull()
      const after = drawn(doc, at(6, 1), at(10, 1))
      expect.soft(netChanges(wiringFor(doc).circuit.nets, wiringFor(after).circuit.nets).joined.length, "one join").toBe(1)
    })
  })

  describe("what it passes", () => {
    it("connects every free pin it passes, down a column and along a row", () => {
      const doc = docOf([0, 3, 6, 9].map((y, i) => resistor(`R${i + 1}`, 0, y)))
      const points = [1, 4, 7, 10].map((y) => at(0, y))
      const { after, preview } = lay(doc, points[0], points.at(-1)!)
      expect.soft(preview.points, "a single straight vertical stroke").toEqual([points[0], points.at(-1)!])
      expect.soft(preview.routed, "passing pins does not invoke completion").toBe(false)
      expect.soft(geometryOf(after.wires), "split at each middle pin").toEqual(geometryOf(points.slice(1).map((p, i) => seg(points[i], p))))
      expect.soft(partition(after), "all left pins are one net").toEqual([["R1:1", "R2:1", "R3:1", "R4:1"]])
      expect.soft(sortedPoints(junctionsOf(viewOf(after))), "a dot at each through pin").toEqual(points.slice(1, -1))
      expect.soft(danglingEnds(viewOf(after)), "both ends finish on pins").toEqual([])

      const row = docOf([0, 3, 6, 9].map((x, i) => resistor(`R${i + 1}`, x, 0, 90)))
      const along = [1, 4, 7, 10].map((x) => at(x, 0))
      const { after: rowAfter } = lay(row, along[0], along[3])
      expect.soft(geometryOf(rowAfter.wires), "split at both intermediate pins").toEqual(geometryOf(path(...along)))
      expect.soft(partition(rowAfter), "all four pins joined").toEqual([["R1:1", "R2:1", "R3:1", "R4:1"]])
    })

    it("connects an open end it passes as a dotted T", () => {
      const { after } = lay(docOf([], [seg(at(0, 0), at(0, 4))]), at(-4, 0), at(4, 0))
      expect.soft(geometryOf(after.wires), "the horizontal stroke split at the open end").toEqual(geometryOf([seg(at(-4, 0), at(0, 0)), seg(at(0, 0), at(4, 0)), seg(at(0, 0), at(0, 4))]))
      expect.soft(junctionsOf(viewOf(after)), "three ends give one dot").toEqual([at(0, 0)])
      expect.soft(viewOf(after).nets.length, "the stub and stroke are one net").toBe(1)
      expect.soft(sortedPoints(danglingEnds(viewOf(after))), "the former top end is no longer dangling").toEqual([at(-4, 0), at(0, 4), at(4, 0)])
    })

    it("connects a bend, a T and a four-way junction it passes", () => {
      for (const kind of ["bend", "T", "junction"]) {
        const wires = [seg(at(0, 0), at(-2, 2)), seg(at(0, 0), at(2, 2))]
        if (kind !== "bend") wires.push(seg(at(0, 0), at(0, -4)))
        if (kind === "junction") wires.push(seg(at(0, 0), at(0, 4)))
        const { after } = lay(docOf([], wires), at(-4, 0), at(4, 0))
        expect.soft(after.wires.filter((s) => samePoint(s.a, at(0, 0)) || samePoint(s.b, at(0, 0))).length, `${kind}: every arm ends on the joined point`).toBe(wires.length + 2)
        expect.soft(junctionsOf(viewOf(after)), `${kind}: the joined point has a dot`).toEqual([at(0, 0)])
        expect.soft(viewOf(after).nets.length, `${kind}: all arms share a net`).toBe(1)
      }
    })

    it("connects a pin and an open end exactly on its diagonal, at 45° and at any angle", () => {
      for (const mode of ["45", "any"] as const) {
        const end = mode === "45" ? at(8, 8) : at(12, 6)
        const pin = mode === "45" ? at(4, 4) : at(4, 2)
        const contact = mode === "45" ? at(6, 6) : at(6, 3)
        const doc = docOf([resistor("R1", pin.x / GRID, pin.y / GRID - 1)], [seg(contact, at(contact.x / GRID, contact.y / GRID + 4))])
        const { after, preview } = lay(doc, at(0, 0), end, mode)
        expect.soft(preview.points, `${mode}: the diagonal is kept as drawn`).toEqual([at(0, 0), end])
        expect.soft(preview.routed, `${mode}: diagonal drawing does not use completion`).toBe(false)
        expect.soft(sortedPoints(junctionsOf(viewOf(after))), `${mode}: dots on the pin and the stub's end`).toEqual([pin, contact])
        expect.soft(viewOf(after).nets.length, `${mode}: the pin, stroke and stub are one net`).toBe(1)
      }
    })

    it("joins the net of a wired pin it passes", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 7, 1, 90), resistor("R3", 12, 0), resistor("R4", 7, -6, 90)], [seg(at(8, -2), at(8, 1))])
      const { after } = lay(doc, at(4, 1), at(12, 1))
      expect.soft(partition(after), "both pins of the old net join the drawn net").toEqual([["R1:2", "R2:1", "R3:1", "R4:2"]])
      expect.soft(junctionsOf(viewOf(after)), "the connected pin has three wire ends and a dot").toEqual([at(8, 1)])
    })

    it("starts on bare field and connects every pin it passes", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 3), resistor("R3", 0, 6)])
      const { after } = lay(doc, at(0, -2), at(0, 10))
      expect.soft(partition(after), "all passed pins join the stroke").toEqual([["R1:1", "R2:1", "R3:1"]])
      expect.soft(sortedPoints(danglingEnds(viewOf(after))), "both field ends remain open").toEqual([at(0, -2), at(0, 10)])
    })

    it("goes on past a fixed corner and keeps the pin passed before it", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 0, 3)])
      const { after } = lay(doc, at(0, 1), at(-4, 7), "90", [at(0, 7)])
      expect.soft(partition(after), "the intermediate pin joins before the click-placed corner").toEqual([["R1:1", "R2:1"]])
      expect.soft(junctionsOf(viewOf(after)), "the pin keeps its dot after continuation").toEqual([at(0, 4)])
    })

    // ГОСТ 2.721-74 item 5
    it("crosses another wire's interior without a connection or a dot", () => {
      const { after } = lay(docOf([], [seg(at(0, -4), at(0, 4))]), at(-4, 0), at(4, 0))
      expect.soft(after.wires.length, "neither interior splits").toBe(2)
      expect.soft(viewOf(after).nets.length, "the crossing still has two nets").toBe(2)
      expect.soft(junctionsOf(viewOf(after)), "no dot at an interior crossing").toEqual([])
    })

    it("passes a free board socket without joining it", () => {
      const doc = docOf([{ id: "B", def: "nucleo-f429zi", x: 0, y: 0 }, resistor("A", -8, 16), resistor("Z", 8, 16)])
      const wiring = wiringFor(doc)
      const { d } = drawing(doc, at(-4, 17))
      const preview = previewOf(doc, wiring, pointerAt(d, at(8, 17)), drawEndAt(wiring, at(8, 17)))
      expect.soft(preview.refused, "passing the sockets is allowed").toBeNull()
      const after = drawnTo(doc, wiring, pointerAt(d, at(8, 17)), drawEndAt(wiring, at(8, 17)), newId)
      if (isRefusal(after)) throw new Error(after.refused)
      expect.soft(partition(after), "only A and Z joined").toEqual([["A:2", "Z:1"]])
    })
  })

  describe("what refuses it", () => {
    it("is refused along another net's wire, in the preview and at the click", () => {
      const doc = foreignStub()
      const { wiring, d } = drawing(doc, at(7, 4))
      const moved = pointerAt(d, at(12, 1))
      const preview = previewOf(doc, wiring, moved)
      expect.soft(preview.points, "up out of R4's pin, then along the stub").toEqual([at(7, 4), at(7, 1), at(12, 1)])
      expect.soft(preview.refused?.refused, "along a wire of another net").toBe("along")
      expect.soft(isRefusal(withCorner(doc, wiring, moved, at(12, 1))), "the corner click is refused").toBe(true)
      expect.soft(isRefusal(drawnTo(doc, wiring, moved, field(at(12, 1)), newId)), "finishing there is refused").toBe(true)
    })

    it("is refused along a net it touched earlier in the same drawing", () => {
      const doc = docOf([], [seg(at(-4, 2), at(0, 4)), seg(at(0, 4), at(3, 4))])
      const { wiring, d } = drawing(doc, at(-4, 0))
      const corner = withCorner(doc, wiring, pointerAt(d, at(-4, 4)), at(-4, 4))
      expect.soft(isRefusal(corner), "passing the first end is allowed").toBe(false)
      if (isRefusal(corner)) throw new Error(corner.refused)
      const aimed = pointerAt(corner, at(4, 4))
      const target = drawEndAt(wiring, at(4, 4))
      expect.soft(previewOf(doc, wiring, aimed, target).refused?.refused, "contact does not exempt later overlap").toBe("along")
      const after = drawnTo(doc, wiring, aimed, target, newId)
      expect.soft(isRefusal(after) && after.refused, "the click is refused too").toBe("along")
    })

    // ГОСТ 2.721-74 item 5, the note: no bend on another line
    it("is refused with a corner on another net's pin", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R7", 8, 0)])
      const { wiring, d } = drawing(doc, at(4, 1))
      const preview = previewOf(doc, wiring, pointerAt(d, at(8, 4)))
      expect.soft(preview.points, "out, then down: the corner on R7's pin").toEqual([at(4, 1), at(8, 1), at(8, 4)])
      expect.soft(preview.refused?.refused, "a corner on a foreign pin").toBe("corner")
    })

    it("neither starts nor ends on a crossing", () => {
      const doc = docOf([resistor("A", -4, 4), resistor("B", 10, 4), resistor("C", 4, -4, 90), resistor("D", 4, 10, 90), resistor("R1", 12, 10)], [seg(at(0, 5), at(10, 5)), seg(at(5, 0), at(5, 10))])
      const wiring = wiringFor(doc)
      expect.soft(drawEndAt(wiring, at(5, 5)).kind, "the point is a crossing").toBe("crossing")
      expect.soft(isRefusal(startDrawing(wiring, drawEndAt(wiring, at(5, 5)))), "no wire starts there").toBe(true)
      const { d } = drawing(doc, at(12, 11))
      const preview = previewOf(doc, wiring, pointerAt(d, at(5, 5)), drawEndAt(wiring, at(5, 5)))
      expect.soft(preview.refused, "no wire ends there").not.toBeNull()
    })

    it("is refused across a part's body, and allowed up to it or beside it", () => {
      const doc = docOf([resistor("R2", 8, 0)])
      const wiring = wiringFor(doc)
      const started = startDrawing(wiring, drawEndAt(wiring, at(10, -3)))
      if (isRefusal(started)) throw new Error(started.refused)
      const d = pointerAt(started, at(10, 4))
      expect.soft(previewOf(doc, wiring, d).refused?.refused, "the preview says why").toBe("body")
      expect.soft(isRefusal(drawnTo(doc, wiring, d, drawEndAt(wiring, at(10, 4)), newId)), "the click lays nothing").toBe(true)
      expect.soft(previewOf(doc, wiring, pointerAt(started, at(10, 0))).refused, "down to the cell above the body").toBeNull()
      expect.soft(previewOf(doc, wiring, pointerAt(started, at(14, -3))).refused, "alongside, clear of it").toBeNull()
    })

    it("keeps a paste off a standing pin and a standing wire end", () => {
      const doc = docOf([resistor("R1", 0, 0)], [seg(at(0, 4), at(3, 4))])
      const wiring = wiringFor(doc)
      expect.soft(laysClear(wiring, [seg(at(0, -2), at(0, 2))], doc), "paste still refuses a standing pin").toBe(false)
      expect.soft(laysClear(wiring, [seg(at(0, 2), at(0, 6))], doc), "paste still refuses a standing wire end").toBe(false)
    })
  })
})
