/**
 * The DC operating point as the field shows it (src/components/field): which nets get a label and
 * where it lies, the readings in place of the running bench's, and what is said about it. The
 * solving is in dc.test.ts, the field itself in tests/field/dc-operating-point.test.tsx.
 */
import { describe, expect, it } from "vitest"
import { ADVANCE, LABEL, netVoltages, placeLabels, type LabelPlace } from "@/components/field/net-voltages"
import { heldNote, listed, operatingPointNotes, stilledNote } from "@/components/field/operating-point-notes"
import { readAtRest } from "@/components/field/use-operating-point"
import { builder } from "@/schematic/builder"
import { circuitOf } from "@/schematic/circuit"
import { examples } from "@/schematic/examples"
import { objectRect, type Rect } from "@/schematic/geometry"
import { GRID } from "@/schematic/grid"
import { currentWiring } from "@/schematic/rubber-band"
import { pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { operatingPoint } from "@/sim/dc"
import { showReading } from "@/sim/units"
import type { SimReadout } from "@/sim/use-simulation"

const solved = (doc: Schematic) => operatingPoint({ circuit: circuitOf(doc), parts: doc.parts ?? {}, held: null })

/** 5 V over two resistors, and a third part on no wire. */
function divider({ grounded = true } = {}) {
  const { doc, place, wire } = builder(GRID)
  const source = place("dc-source", 0, 0, { ref: "G1", value: "5 V", rint: "1 mΩ" })
  const r1 = place("resistor", 8, 0, { ref: "R1", value: "1 kΩ" })
  const r2 = place("resistor", 16, 0, { ref: "R2", value: "4 kΩ" })
  const alone = place("resistor", 16, 10, { ref: "R3", value: "1 kΩ" })
  wire(source, "+", r1, "1")
  wire(r1, "2", r2, "1")
  wire(r2, "2", source, "-")
  if (grounded) wire(place("ground", 0, 8), "GND", source, "-")
  return { doc, source, r1, r2, alone }
}

describe("the voltages of the nets", () => {
  const read = (doc: Schematic) => {
    const { nets } = currentWiring(doc)
    return new Map(netVoltages(nets, solved(doc)).map(({ net, volts }) => [nets.pinsOf(net).join(" "), volts]))
  }

  it("are given for every net with a wire but ground", () => {
    const { doc, source, r1, r2 } = divider()
    const volts = read(doc)
    expect(volts.size, "not the net of R3's pins, on no wire").toBe(2)
    const at = (part: PlacedObject, pin: string) => [...volts].find(([pins]) => pins.split(" ").includes(pinKey(part.id, pin)))![1]
    expect(at(source, "+")).toBeCloseTo(5, 4)
    expect(at(r2, "1")).toBeCloseTo(4, 4)
    expect(at(r1, "2")).toBe(at(r2, "1"))
  })

  it("include the one they are measured against when the drawing has no ground", () => {
    const { doc, source } = divider({ grounded: false })
    const volts = read(doc)
    expect(volts.size).toBe(3)
    expect([...volts].find(([pins]) => pins.split(" ").includes(pinKey(source.id, "-")))![1]).toBeCloseTo(0, 9)
  })
})

describe("the labels", () => {
  const size = LABEL.size * GRID
  const pad = LABEL.pad * GRID
  const boxOf = ({ x, y, align }: LabelPlace, text: string): Rect => {
    const w = text.length * ADVANCE * size + 2 * pad
    const h = size * 1.2 + 2 * pad
    return { x: align === "start" ? x : align === "end" ? x - w : x - w / 2, y: y - h / 2, w, h }
  }
  const overlap = (p: Rect, q: Rect) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h
  const labelsOf = (doc: Schematic) => {
    const wiring = currentWiring(doc)
    const voltages = netVoltages(wiring.nets, solved(doc))
    const places = placeLabels(voltages.map((v) => v.net), wiring, doc.objects, GRID)
    return { wiring, boxes: voltages.map(({ net, volts }) => ({ net, place: places.get(net)!, box: boxOf(places.get(net)!, showReading(volts, "V")) })) }
  }

  it("lie beside a wire of their net, and over no part where there is room", () => {
    const { doc } = divider()
    const { wiring, boxes } = labelsOf(doc)
    for (const { net, box } of boxes) {
      const near = { x: box.x - GRID / 2, y: box.y - GRID / 2, w: box.w + GRID, h: box.h + GRID }
      const points = wiring.nets.wiresOf(net).flatMap((id) => wiring.runById.get(id)!.points)
      const reached = points.slice(1).some((b, i) => overlap(near, { x: Math.min(points[i].x, b.x), y: Math.min(points[i].y, b.y), w: Math.abs(points[i].x - b.x) + 1, h: Math.abs(points[i].y - b.y) + 1 }))
      expect(reached, net).toBe(true)
      for (const o of doc.objects) expect(overlap(box, objectRect(o, GRID)), `${net} over ${o.props?.ref ?? o.def}`).toBe(false)
    }
  })

  it("lie over no other label in any example", () => {
    let labels = 0
    for (const example of examples) {
      const { boxes } = labelsOf(example.build(GRID))
      labels += boxes.length
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect.soft(overlap(a.box, b.box), `${example.name}: ${a.net} and ${b.net}`).toBe(false)))
    }
    expect(labels).toBeGreaterThan(300)
  })
})

describe("the readings on the field", () => {
  const { doc, source, r1, r2, alone } = divider()
  const point = solved(doc)
  const bench = {
    running: true,
    live: false,
    paused: false,
    converged: false,
    ac: true,
    damage: { [r1.id]: { reason: "power" } },
    pinVoltageRms: () => 7,
    digital: (id: string) => (id === "U1" ? ({ kind: "held chip" } as unknown) : undefined),
    serial: "the bench's own",
  } as unknown as SimReadout
  const probes = [
    { id: "p", a: pinKey(r1.id, "2"), b: null },
    { id: "d", a: pinKey(r1.id, "1"), b: pinKey(r1.id, "2") },
    { id: "gone", a: "nowhere:1", b: null },
  ]
  const shown = readAtRest(bench, point.reads, probes)

  it("are the operating point's, of a bench that stands still with all parts whole", () => {
    expect(shown).toMatchObject({ atRest: true, running: false, live: true, paused: true, converged: true, ac: false, damage: {}, serial: "the bench's own" })
    expect(shown.pinVoltage(r2.id, "1")).toBeCloseTo(4, 4)
    expect([shown.pinVoltageRms(r2.id, "1"), shown.pinVoltage("nowhere", "1")]).toEqual([undefined, undefined])
    expect(shown.pinCurrent(r1.id, "1")).toBeCloseTo(1e-3, 6)
    expect(shown.readings(r2.id).find((r) => r.kind === "R")!.power).toBeCloseTo(4e-3, 6)
    expect(shown.readings(alone.id).every((r) => Math.abs(r.current) < 1e-9)).toBe(true)
    const amps = [...shown.wireCurrent.values()].map(Math.abs)
    expect(amps.some((i) => Math.abs(i - 1e-3) < 1e-6)).toBe(true)
    expect([...shown.wireCurrentAbs.values()]).toEqual(amps)
    expect(shown.digital("U1"), "a chip that is held shows what the bench has").toEqual({ kind: "held chip" })
    expect(shown.readings(source.id).length).toBeGreaterThan(0)
  })

  it("of a probe are one value, between its tips or against ground", () => {
    expect(shown.probe("p")).toMatchObject({ v: expect.closeTo(4, 4), live: true })
    expect(shown.probe("d")).toMatchObject({ v: expect.closeTo(1, 4), min: expect.closeTo(1, 4), max: expect.closeTo(1, 4), live: true })
    expect(shown.probe("gone")).toMatchObject({ live: false })
    expect(shown.probe("another")).toBeUndefined()
  })
})

describe("what is said about it", () => {
  const board = { id: "b", def: "nucleo-f429zi", x: 0, y: 0, props: { ref: "U1", firmwareData: "a program" } }
  const point = { state: "rest", busy: [], reads: {}, stilled: [], ground: [], warnings: [] } as unknown as ReturnType<typeof operatingPoint>
  const texts = (...args: Parameters<typeof operatingPointNotes>) => operatingPointNotes(...args).map((n) => `${n.kind}: ${n.text}`)

  it("is nothing of a circuit that rests and has no board", () => expect(texts({ point, held: null }, [])).toEqual([]))

  it("says at what temperature it is, unless that is the usual one", () => {
    expect(texts({ point, held: null, celsius: 27 }, [])).toEqual([])
    expect(texts({ point, held: null, celsius: -40 }, [])).toEqual(["info: At -40 °C, as set in the Graph tab."])
  })

  it("names what keeps switching, what would burn, and what is held, the worst first", () => {
    const all = { ...point, state: "restless" as const, busy: ["U2", "U3"], stilled: ["G1"], warnings: [{ object: "r", ref: "R1", reason: "too hot" }] }
    expect(texts({ point: all, held: { time: 1.5, pins: { "b:D13": {} } } as never }, [board])).toEqual([
      "warning: Never comes to rest: U2 and U3 keep switching. What moves with it reads “varies”.",
      "warning: R1 would burn out: too hot",
      "info: G1 stands still: a sine at its offset, a pulse at its low level.",
      "info: U1 is held as it was at 1.500 s.",
    ])
    expect(texts({ point: { ...point, state: "unsolved" }, held: null }, [])).toEqual(["error: The solver found no solution."])
    expect(texts({ error: "out of memory" }, [])).toEqual(["error: The calculation broke off: out of memory"])
  })

  it("asks to run a board first that never ran, and not one without a program", () => {
    expect(heldNote(null, [board])).toMatch(/^U1 has not run: its pins are open\. Run the bench/)
    expect(heldNote(null, [{ ...board, props: { ref: "U1", firmwareData: "" } }])).toBeNull()
    expect(heldNote({ time: 0, pins: {} } as never, [board])).toBeNull()
  })

  it("names three at the most", () => {
    expect([[], ["A"], ["A", "B"], ["A", "B", "C", "D"], ["A", "B", "C", "D", "E"]].map(listed)).toEqual(["", "A", "A and B", "A, B, C and D", "A, B, C and 2 more"])
    expect([stilledNote([]), stilledNote(["G1", "G2"])]).toEqual([null, "G1 and G2 stand still: a sine at its offset, a pulse at its low level."])
  })
})
