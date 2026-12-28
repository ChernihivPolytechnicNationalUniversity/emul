import { describe, expect, it } from "vitest"
import { checked } from "@/schematic/checker"
import { GRID } from "@/schematic/geometry"
import { PartDrag, SegmentDrag } from "@/schematic/rubber-band"
import type { Schematic } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { danglingEnds } from "@/schematic/wires/graph"
import { stressDocuments } from "../../scripts/lib/stress"
import { unexplainedJoins } from "../lib/explained-joins"
import { netChanges } from "../lib/net-changes"
import { docOf, example, landingFaults, newId, part, partition, pinAt, resistor, seg, viewOf, wired, wiringFor } from "../lib/wire-bench"
import { normalFormViolations } from "../lib/wire-reference"

const dragged = (doc: Schematic, id: string, dx: number, dy: number) => new PartDrag(doc, wiringFor(doc), { objects: new Set([id]) }).landed(dx * GRID, dy * GRID, newId)

describe("a drop that keeps the nets", () => {
  it("lays a wire anew where its corner breaks", () => {
    const doc = wired(
      [part("U", "servo-sg90", 100, 100, 180, true), resistor("R0", 87, 106), resistor("R1", 92, 96, 90), resistor("R2", 87, 97, 90), resistor("R3", 89, 100, 90)],
      [["U:VCC", "R0:2"], ["U:GND", "R1:1"], ["U:SIG", "R2:2"], ["U:SIG", "R3:1"]],
    )
    expect(landingFaults(doc, dragged(doc, "U", 2, 5))).toEqual([])
  })

  it("keeps a two-pin part on its own wire when dragged onto it", () => {
    for (const [def, rotation] of [["resistor", 0], ["led", 180], ["led", 0]] as const) {
      const own = part("R0", def, 97, 119, rotation)
      const left = pinsOf([own]).toSorted((p, q) => p.at.x - q.at.x)[0].key
      const doc = wired([part("U", "eeprom-24c", 100, 100, 270), own], [["U:SDA", left]])
      expect.soft(landingFaults(doc, dragged(doc, "R0", 0, -1)), `${def} turned ${rotation}°`).toEqual([])
    }
  })

  it("keeps an LED's wire when the LED moves two cells up", () => {
    const doc = wired([part("A", "led", 50, 50), resistor("B", 40, 40)], [["A:2", "B:1"]])
    expect(partition(dragged(doc, "A", 0, -2).doc)).toEqual([["A:2", "B:1"]])
  })

  it("splits a wire of its own net that a pin lands on", () => {
    const doc = wired(
      [part("U", "buzzer-at-1224-twt-5v-2", 100, 100, 180), resistor("R0", 96, 87), resistor("R1", 107, 94), resistor("R2", 108, 95), resistor("R3", 104, 85, 90)],
      [["U:2", "R0:1"], ["U:2", "R1:2"], ["U:2", "R2:2"], ["U:2", "R3:1"]],
    )
    const landed = dragged(doc, "R0", 1, 5)
    expect(landed.refused).toBeUndefined()
    expect(normalFormViolations(landed.doc.wires, pinsOf(landed.doc.objects))).toEqual([])
  })

  it("draws a net anew where its old branch point is in the way", () => {
    const doc = wired(
      [part("U", "pic16f627-04", 100, 100, 270, true), resistor("R0", 111, 117), resistor("R1", 109, 118, 90), resistor("R2", 112, 124), resistor("R3", 111, 95, 90)],
      [["U:RB6", "R0:2"], ["U:RB5", "R1:1"], ["U:RB6", "R2:1"], ["U:RA1", "R3:2"]],
    )
    expect(landingFaults(doc, dragged(doc, "U", -5, 5))).toEqual([])
  })

  it("takes a dragged run round a body, in the hand as after the release", () => {
    for (const [carried, other, link, [ax, ay, bx, by], cells] of [
      [part("U", "hc-sr04-slow", 100, 100, 0, true), resistor("R0", 114, 121, 90), ["U:GND", "R0:2"], [108, 125, 108, 108], -1],
      [part("U", "rgb-led", 100, 100), resistor("R0", 94, 102, 90), ["U:K", "R0:1"], [95, 102, 100, 102], 6],
    ] as const) {
      const doc = wired([carried, other], [link])
      const run = doc.wires.find((w) => w.a.x === ax * GRID && w.a.y === ay * GRID && w.b.x === bx * GRID && w.b.y === by * GRID)!
      const drag = new SegmentDrag(doc, wiringFor(doc), run.id)
      expect.soft(drag.shown(cells * GRID, cells * GRID).blocked, `${carried.def}: not red in the hand`).toBe(false)
      expect.soft(landingFaults(doc, drag.landed(cells * GRID, cells * GRID, newId)), carried.def).toEqual([])
    }
  })

  it("joins nothing when a dragged segment is moved on to the nearest clean place", () => {
    const doc = wired(
      [part("U", "ws2814", 100, 100, 270), resistor("R0", 104, 90), resistor("R1", 95, 120), resistor("R2", 110, 96, 90), resistor("R3", 109, 88, 90)],
      [["U:OUTG", "R0:2"], ["U:DIN", "R1:2"], ["U:OUTW", "R2:2"], ["U:DO", "R3:2"]],
    )
    const segment = doc.wires.find((w) => w.a.x === 108 * GRID && w.b.x === 108 * GRID && Math.min(w.a.y, w.b.y) === 91 * GRID)!
    const landed = new SegmentDrag(doc, wiringFor(doc), segment.id).landed(6 * GRID, 6 * GRID, newId)
    expect.soft(landed.at, "moved by the app").not.toEqual({ x: 6 * GRID, y: 0 })
    expect.soft(partition(landed.doc), "same nets").toEqual(partition(doc))
  })

  it("joins nothing when a dragged part is moved on to the nearest clean place", () => {
    const doc = wired([part("U", "sk6812rgbw", 100, 100, 180), resistor("R0", 110, 89), resistor("R1", 102, 89, 90), resistor("R2", 101, 93, 90)], [["U:GND", "R0:2"], ["U:GND", "R1:1"], ["U:GND", "R2:2"]])
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set(["U"]) }).landed(-5 * GRID, -3 * GRID, newId)
    expect.soft(landed.at, "moved by the app").not.toEqual({ x: -5 * GRID, y: -3 * GRID })
    expect.soft(partition(landed.doc), "same nets").toEqual(partition(doc))
  })

  it("never leaves a resistor across a wire of its own net", () => {
    const doc = wired([part("U", "buzzer-tmb12a05", 100, 100), resistor("R0", 105, 112), resistor("R1", 110, 115), resistor("R2", 95, 117)], [["U:2", "R0:2"], ["U:2", "R1:2"], ["U:2", "R2:1"]])
    expect(checked(dragged(doc, "R0", -6, 4).doc).filter((f) => f.kind === "wire-through-body")).toEqual([])
  })

  it("joins nothing through a corner it lays on a far drop", () => {
    const bridge = example("bridge")
    const r4 = bridge.objects.find((o) => o.props?.ref === "R4")!
    const landed = new PartDrag(bridge, wiringFor(bridge), { objects: new Set([r4.id]) }).landed(-10 * GRID, -12 * GRID, newId)
    expect.soft(unexplainedJoins(bridge, landed.doc, new Set([r4.id])), "R4 dragged").toEqual([])
  })

  it("lays every wire of a far drop anew, with no piece left behind", () => {
    const doc = example("battery-life")
    const bt1 = doc.objects.find((o) => o.props?.ref === "BT1")!
    const landed = new PartDrag(doc, wiringFor(doc), { objects: new Set([bt1.id]) }).landed(-2 * GRID, -12 * GRID, newId)
    expect.soft(landed.refused, "not refused").toBeUndefined()
    expect.soft(landed.at, "where it was dropped").toEqual({ x: -2 * GRID, y: -12 * GRID })
    expect.soft(landed.unlaid, "every wire follows").toEqual([])
    expect.soft(partition(landed.doc), "every net kept").toEqual(partition(doc))
    expect.soft(danglingEnds(viewOf(landed.doc)), "no piece of the old wires left").toEqual([])
    expect.soft(unexplainedJoins(doc, landed.doc, new Set([bt1.id])), "nothing joined").toEqual([])
  })

  it("unplugs a module without growing a wire, and plugs it back to the same circuit", () => {
    const doc = example("open746-lcd")
    const lcd = doc.objects.find((o) => o.def === "lcd7-f")!
    const before = wiringFor(doc)
    const away = new PartDrag(doc, before, { objects: new Set([lcd.id]) }).landed(0, 60 * GRID)
    const lifted = wiringFor(away.doc)
    expect.soft(away.doc.wires.length, "no wire grown").toBe(doc.wires.length)
    expect.soft(netChanges(before.circuit.nets, lifted.circuit.nets).joined, "no net joined").toEqual([])
    expect.soft(lifted.circuit.nets.some((g) => g.some((k) => k.startsWith(`${lcd.id}:`))), "the LCD on no net").toBe(false)
    const back = new PartDrag(away.doc, lifted, { objects: new Set([lcd.id]) }).landed(0, -60 * GRID)
    expect.soft(partition(back.doc), "plugged back: the circuit it started with").toEqual(partition(doc))
  })

  it("lands an unplugged module beside a crossing its pin would come down on", () => {
    const docked = example("open746-lcd")
    const lcd = docked.objects.find((o) => o.def === "lcd7-f")!
    const pin = pinAt(lcd, "1")
    const under = { x: pin.x, y: pin.y + 60 * GRID }
    const beside = (dx: number, dy: number) => ({ x: under.x + dx * GRID, y: under.y + dy * GRID })
    const doc = docOf([...docked.objects], [...docked.wires, seg(beside(-3, 0), beside(3, 0)), seg(beside(0, -3), beside(0, 3))])
    const drag = new PartDrag(doc, wiringFor(doc), { objects: new Set([lcd.id]) })
    expect.soft(drag.blocked(0, 60 * GRID), "the pin on the crossing").toBe(true)
    expect.soft(drag.landed(0, 60 * GRID, newId).at).not.toEqual({ x: 0, y: 60 * GRID })
  })

  it("is refused, with nothing changed, when a crowded chip has no clean way", () => {
    const [doc] = stressDocuments([16])
    const snapshot = structuredClone(doc)
    const chip = doc.objects.find((o) => o.def === "stm32f746ig")!
    const before = wiringFor(doc)
    const offset = { x: 13 * GRID, y: 7 * GRID }
    const drag = new PartDrag(doc, before, { objects: new Set([chip.id]) })
    expect(drag.blocked(offset.x, offset.y)).toBe(true)
    const landed = drag.landed(offset.x, offset.y)
    expect(landed.refused?.some((c) => c.reason === "body")).toBe(true)
    expect(landed.doc).toBe(doc)
    expect(landed.at).toEqual({ x: 0, y: 0 })
    expect(doc).toEqual(snapshot)
    expect(normalFormViolations(doc.wires, pinsOf(doc.objects))).toEqual([])
    expect(wiringFor(landed.doc).circuit.nets).toEqual(before.circuit.nets)
  })
})
