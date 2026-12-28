import { assert, describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { turnedSelection } from "@/schematic/orient"
import { flippedWithWires, TurnRun } from "@/schematic/rubber-band"
import type { Schematic } from "@/schematic/types"
import { inNormalForm, pinsOf, wiringOf } from "@/schematic/wire-edits"
import { danglingEnds, junctionsOf, WireGraph } from "@/schematic/wires/graph"
import { commitEdit } from "@/schematic/wires/normal-form"
import { planDrag } from "@/schematic/wires/drag"
import { unexplainedJoins } from "../lib/explained-joins"
import { at, docOf, example, ground, landingFaults, newId, part, partition, path, resistor, seg, supply, viewOf, wired, wiringFor } from "../lib/wire-bench"
import { geometryOf, normalFormViolations } from "../lib/wire-reference"

const segmentsOf = (doc: Schematic) => doc.wires.map((s) => [s.a.x / GRID, s.a.y / GRID, s.b.x / GRID, s.b.y / GRID])
const placeOf = (doc: Schematic, id: string) => {
  const o = doc.objects.find((p) => p.id === id)!
  return { x: o.x / GRID, y: o.y / GRID, rotation: o.rotation ?? 0 }
}
const rightAngle = (doc: Schematic, id: string) => {
  const run = new TurnRun(doc, wiringFor(doc), new Set([id]))
  run.turned(1, newId)
  return run.turned(1, newId)
}

describe("turning and mirroring with wires", () => {
  describe("a turned part", () => {
    it("gives the drawing back when it is turned back", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 10, 0), resistor("R3", 0, 6)], [seg(at(4, 1), at(10, 1)), ...path(at(0, 1), at(-2, 1), at(-2, 7), at(0, 7))])
      const run = new TurnRun(doc, wiringFor(doc), new Set(["R1"]))
      run.turned(1, newId)
      const back = run.turned(-1, newId)
      expect.soft(geometryOf(back.doc.wires), "the wires as they were").toEqual(geometryOf(doc.wires))
      expect.soft(placeOf(back.doc, "R1"), "R1 as it was").toEqual(placeOf(doc, "R1"))
    })

    it("is wired as by one right-angle turn, with no jog from the stop at 45°", () => {
      const doc = docOf([resistor("R2", 0, 1), resistor("R1", 0, 5), resistor("R3", 0, 9)], path(at(4, 2), at(4, 6), at(4, 10)))
      const run = new TurnRun(doc, wiringFor(doc), new Set(["R1"]))
      run.turned(1, newId)
      const done = run.turned(1, newId)
      expect.soft(geometryOf(done.doc.wires), "the spine put, a short wire from R1's lower pin").toEqual(geometryOf([...path(at(4, 2), at(4, 8), at(4, 10)), seg(at(2, 8), at(4, 8))]))
      expect.soft(junctionsOf(viewOf(done.doc)), "the dot where it meets the spine").toEqual([at(4, 8)])
    })

    it("turns on from the drawing before the first press", () => {
      const doc = inNormalForm({ objects: [{ id: "D1", def: "diode", x: 0, y: 0, props: { ref: "D1" } }], wires: [], parts: {} })
      const graph = new WireGraph()
      const run = new TurnRun(doc, wiringOf(graph, doc), new Set(["D1"]))
      const first = run.turned(-1)
      wiringOf(graph, first.doc)
      const second = run.turned(-1)
      expect.soft(second.refused, "not refused").toBeUndefined()
      expect.soft(second.doc.objects[0].rotation, "two 45° steps back from where it started").toBe(270)
    })

    it("carries an open wire on its pin by translation", () => {
      const tail = path(at(4, 1), at(12, 1), at(12, -3), at(18, -3), at(18, 5), at(26, 5), at(26, 3))
      const doc = docOf([part("D1", "diode", 0, 0)], tail)
      const done = new TurnRun(doc, wiringFor(doc), new Set(["D1"])).turned(-1, newId)
      const view = viewOf(done.doc)
      expect.soft(done.refused, "turned").toBeUndefined()
      expect.soft(junctionsOf(view), "no dots").toEqual([])
      expect.soft(done.doc.wires.length, "the same seven pieces").toBe(doc.wires.length)
      expect.soft(normalFormViolations(done.doc.wires, pinsOf(done.doc.objects)), "normal form, every piece orthogonal").toEqual([])
      expect.soft(partition(done.doc), "the wire still on D1's pin").toEqual([])
      expect.soft(danglingEnds(view).length, "one open end, the tail's").toBe(1)
    })

    it("keeps its nets, shorted across neither of its pins", () => {
      for (const [def, x, y] of [["capacitor", 60, 50], ["capacitor", 40, 40], ["capacitor", 52, 40], ["led", 40, 40]] as const) {
        const doc = wired([part("A", def, 50, 50), resistor("B", x, y)], [["A:2", "B:1"]])
        expect.soft(partition(rightAngle(doc, "A").doc), `${def}, wired to (${x}, ${y})`).toEqual([["A:2", "B:1"]])
      }
    })

    it("keeps every wire of an NE555 with several on one pin", () => {
      const doc = wired(
        [part("U", "ne555", 100, 100), resistor("R0", 112, 120, 90), resistor("R1", 105, 93), resistor("R2", 97, 115), resistor("R3", 118, 98)],
        [["U:GND", "R0:2"], ["U:RESET", "R1:1"], ["U:GND", "R2:2"], ["U:OUT", "R3:2"]],
      )
      expect(partition(new TurnRun(doc, wiringFor(doc), new Set(["U"])).turned(1, newId).doc)).toEqual(partition(doc))
    })

    it("joins no nets in four turns of a 74HC595, and is never refused", () => {
      const doc = example("nucleo-74hc595")
      const u2 = doc.objects.find((o) => o.props?.ref === "U2")!
      const run = new TurnRun(doc, wiringFor(doc), new Set([u2.id]))
      for (const turn of [-1, -1, -1, 1] as const) {
        const landed = run.turned(turn, newId)
        expect.soft(landed.refused, `turned ${turn}`).toBeUndefined()
        expect.soft(unexplainedJoins(doc, landed.doc, new Set([u2.id])), `turned ${turn}: nothing joined`).toEqual([])
        expect.soft(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects)), `turned ${turn}: normal form`).toEqual([])
      }
    })

    it("lays its wires anew where the carried ones do not fit", () => {
      for (const [carried, others, links] of [
        [part("U", "buzzer-cmi-9650c-030", 100, 100, 270, true), [resistor("R0", 118, 98, 90), resistor("R1", 120, 109)], [["U:2", "R0:1"], ["U:2", "R1:1"]]],
        [part("U", "hc-sr04-slow", 100, 100, 270), [resistor("R0", 117, 114), resistor("R1", 113, 108), resistor("R2", 124, 109)], [["U:VCC", "R0:1"], ["U:GND", "R1:1"], ["U:VCC", "R2:2"]]],
        [part("U", "rcwl-1601", 100, 100, 90, true), [resistor("R0", 88, 108, 90), resistor("R1", 86, 101, 90), resistor("R2", 91, 111)], [["U:TRIG", "R0:1"], ["U:TRIG", "R1:1"], ["U:VCC", "R2:1"]]],
        [part("U", "lcd-1602-i2c", 100, 100, 270, true), [resistor("R0", 100, 94, 90), resistor("R1", 102, 94, 90)], [["U:SDA", "R0:1"], ["U:SDA", "R1:1"]]],
      ] as const) {
        const doc = wired([carried, ...others], links)
        expect.soft(landingFaults(doc, new TurnRun(doc, wiringFor(doc), new Set(["U"])).turned(1, newId)), carried.def).toEqual([])
      }
    })

    it("keeps the far ends in place when its wires are laid anew", () => {
      const doc = example("nucleo-74hc595")
      const u2 = doc.objects.find((o) => o.props?.ref === "U2")!
      const wiring = wiringFor(doc)
      const pins = pinsOf(doc.objects).filter((p) => p.key.startsWith(`${u2.id}:`))
      const turned = turnedSelection(doc, new Set([u2.id]), 2, GRID)
      const after = new Map(pinsOf(turned.objects).map((p) => [p.key, p] as const))
      const plan = planDrag(wiring.sheet, wiring.view, { pins: pins.map((p) => p.key), heading: (key) => wiring.sheet.pin(key)?.out, keepFarEnds: true })
      const commit = plan.commit({ pin: (key, p) => after.get(key)?.at ?? p, point: (p) => p, heading: (key, h) => after.get(key)?.out ?? h }, newId, { keepUnlaid: true })
      assert(commit, "laid")
      const result = inNormalForm({ ...doc, objects: turned.objects, wires: [...commitEdit(doc.wires, pinsOf(turned.objects), commit.edit, newId).wires] })
      expect.soft(unexplainedJoins(doc, result, new Set([u2.id])), "nothing joined").toEqual([])
    })
  })

  describe("a turned selection", () => {
    it("stays wired at the stop at 45° and turns as one body in two presses", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 6, 0)], [seg(at(4, 1), at(6, 1))])
      const run = new TurnRun(doc, wiringFor(doc), new Set(["R1", "R2"]))
      const half = run.turned(1, newId)
      expect.soft(half.refused, "the 45° stop is taken").toBeUndefined()
      expect.soft(normalFormViolations(half.doc.wires, pinsOf(half.doc.objects)), "orthogonal at the stop").toEqual([])
      expect.soft(partition(half.doc), "still one net at the stop").toEqual([["R1:2", "R2:1"]])
      const whole = run.turned(1, newId)
      expect.soft(geometryOf(whole.doc.wires), "the wire turned with them").toEqual(geometryOf([seg(at(5, 0), at(5, 2))]))
      expect.soft([placeOf(whole.doc, "R1"), placeOf(whole.doc, "R2")], "R1 above R2, both standing").toEqual([{ x: 4, y: -4, rotation: 90 }, { x: 4, y: 2, rotation: 90 }])
    })

    it("pulls an L between its parts at 45° without a staircase", () => {
      const doc = docOf([resistor("R1", 0, 0), resistor("R2", 9, 4, 90)], path(at(4, 1), at(10, 1), at(10, 4)))
      const half = new TurnRun(doc, wiringFor(doc), new Set(["R1", "R2"])).turned(1, newId)
      expect.soft(geometryOf(half.doc.wires), "one corner, on whole cells").toEqual(geometryOf(path(at(7, 2), at(9, 2), at(9, 8))))
    })

    it("keeps two butted pins joined when the turn parts them", () => {
      const doc = docOf([resistor("A", 0, 0), resistor("B", 4, 0)])
      const turned = new TurnRun(doc, wiringFor(doc), new Set(["A", "B"])).turned(1, newId)
      expect.soft(partition(turned.doc), "still one net").toEqual([["A:2", "B:1"]])
      expect.soft(normalFormViolations(turned.doc.wires, pinsOf(turned.doc.objects)), "normal form").toEqual([])
    })

    it("of wires alone turns about their middle", () => {
      const doc = docOf([resistor("R9", 20, 20)], [seg(at(2, 4), at(10, 4))])
      const done = new TurnRun(doc, wiringFor(doc), new Set(), undefined, new Set([doc.wires[0].id])).turned(1, newId)
      expect.soft(segmentsOf(done.doc), "upright through the old middle").toEqual([[6, 0, 6, 8]])
    })

    it("of one piece of an open wire turns or mirrors the wire whole", () => {
      const doc = docOf([resistor("R9", 20, 20)], path(at(2, 4), at(9, 4), at(9, 10)))
      const turnedL = [[8, 4, 8, 11], [8, 11, 2, 11]]
      const both = new TurnRun(doc, wiringFor(doc), new Set(), undefined, new Set(doc.wires.map((w) => w.id))).turned(1, newId)
      expect.soft(segmentsOf(both.doc), "both pieces selected").toEqual(turnedL)
      for (const piece of doc.wires) {
        const one = new TurnRun(doc, wiringFor(doc), new Set(), undefined, new Set([piece.id])).turned(1, newId)
        expect.soft(segmentsOf(one.doc), `only ${piece.id} selected`).toEqual(turnedL)
      }
      const mirrored = flippedWithWires(doc, wiringFor(doc), new Set(), "horizontal", newId, undefined, new Set([doc.wires[1].id]))
      expect.soft(geometryOf(mirrored.doc.wires), "mirrored whole: the L opens the other way").toEqual(geometryOf(path(at(9, 4), at(2, 4), at(2, 10))))
    })
  })

  describe("a mirrored part", () => {
    // ГОСТ 2.702: a mirrored symbol is the same element
    it("keeps an LED's circuit, each wire following its pin", () => {
      const doc = docOf([part("D1", "led", 0, 0), supply("V1", -5, -3, "+5V"), ground("G1", 7, 2)], [...path(at(-4, -1), at(-4, 1), at(0, 1)), ...path(at(4, 1), at(8, 1), at(8, 2))])
      const before = partition(doc)
      const done = flippedWithWires(doc, wiringFor(doc), new Set(["D1"]), "horizontal", newId)
      expect.soft(done.doc.objects.find((o) => o.id === "D1")?.mirror, "mirrored").toBe(true)
      expect.soft(partition(done.doc), "the anode still on the rail, the cathode still on ground").toEqual(before)
      expect.soft(danglingEnds(viewOf(done.doc)), "no stub left hanging where a wire was laid again").toEqual([])
      expect.soft(normalFormViolations(done.doc.wires, pinsOf(done.doc.objects)), "normal form").toEqual([])
      expect.soft(landingFaults(doc, done), "every wire laid, none through a body").toEqual([])
    })

    it("keeps a transistor's three nets", () => {
      const doc = docOf(
        [part("Q1", "npn", 0, 0), resistor("R1", -8, 1), resistor("R2", 2, -6, 90), ground("G1", 2, 6)],
        [seg(at(-4, 2), at(0, 2)), seg(at(3, -2), at(3, 0)), seg(at(3, 4), at(3, 6))],
      )
      const before = partition(doc)
      const done = flippedWithWires(doc, wiringFor(doc), new Set(["Q1"]), "horizontal", newId)
      expect.soft(partition(done.doc), "the same three nets").toEqual(before)
      expect.soft(normalFormViolations(done.doc.wires, pinsOf(done.doc.objects)), "normal form").toEqual([])
    })

    it("shorts no transistor's collector to its base", () => {
      const doc = wired([part("U", "npn", 50, 50), resistor("B", 54, 52)], [["U:C", "B:1"]])
      expect(partition(flippedWithWires(doc, wiringFor(doc), new Set(["U"]), "horizontal", newId).doc)).toEqual([["B:1", "U:C"]])
    })

    it("never loses a wire: each is laid, or kept where it was and named", () => {
      const bridge = example("bridge")
      const r3 = bridge.objects.find((o) => o.props?.ref === "R3")!
      const done = flippedWithWires(bridge, wiringFor(bridge), new Set([r3.id]), "horizontal", newId)
      const pinsOfR3 = pinsOf(done.doc.objects).filter((p) => p.key.startsWith(`${r3.id}:`))
      const wired = pinsOfR3.filter((p) => done.doc.wires.some((s) => (s.a.x === p.at.x && s.a.y === p.at.y) || (s.b.x === p.at.x && s.b.y === p.at.y)))
      const open = done.unlaid.filter((u) => u.kept).length
      expect.soft(done.refused, "carried out").toBeUndefined()
      expect.soft(wired.length + open, "every pin wired, or its wire kept where it was").toBe(pinsOfR3.length)
      expect.soft(unexplainedJoins(bridge, done.doc, new Set([r3.id])), "and nothing joined").toEqual([])
    })

    it("lays its wires anew where the carried ones do not fit", () => {
      for (const [axis, carried, others, links] of [
        ["horizontal", part("U", "stm32f401cc", 100, 100, 270), [resistor("R0", 109, 126), resistor("R1", 101, 89, 90), resistor("R2", 125, 93, 90)], [["U:PA0", "R0:1"], ["U:PB0", "R1:2"], ["U:PB14", "R2:1"]]],
        ["horizontal", part("U", "opamp-mcp6002", 100, 100, 90), [resistor("R0", 109, 96, 90), resistor("R1", 94, 85, 90)], [["U:V+", "R0:2"], ["U:IN+", "R1:2"]]],
        ["vertical", part("U", "buzzer-tmb12a05", 100, 100, 270, true), [resistor("R0", 111, 93), resistor("R1", 117, 93, 90)], [["U:1", "R0:2"], ["U:1", "R1:1"]]],
        ["vertical", part("U", "hc-sr04-slow", 100, 100, 270, true), [resistor("R0", 114, 105), resistor("R1", 123, 110), resistor("R2", 123, 112)], [["U:GND", "R0:2"], ["U:GND", "R1:2"], ["U:TRIG", "R2:2"]]],
      ] as const) {
        const doc = wired([carried, ...others], links)
        expect.soft(landingFaults(doc, flippedWithWires(doc, wiringFor(doc), new Set(["U"]), axis, newId)), carried.def).toEqual([])
      }
    })
  })
})
