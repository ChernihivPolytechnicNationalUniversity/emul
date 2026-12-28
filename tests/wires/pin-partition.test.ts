import { readdirSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { GRID, objectPins } from "@/schematic/geometry"
import { wiresAsSegments } from "@/schematic/migrate-wires"
import type { LegacySchematic, LegacyWire, PlacedObject, Point } from "@/schematic/types"
import { canonical, duplicateRefs, geometricGroups, inventory, legacyPinPartition, partitionDiff, pinPartition, polylineSegments, stableNames, type Partition, type RefPin, type RefSegment } from "../lib/pin-partition"
import { PARTITIONS, partitionDocuments, readFixture, type PartitionDocument } from "../lib/partition-documents"
import { SCHEMATIC_CASES } from "../lib/schematic-cases"

const wire = (id: string, from: [string, string], to: [string, string]): LegacyWire => ({ id, from: { object: from[0], pin: from[1] }, to: { object: to[0], pin: to[1] } })

/** The circuit as groups of pins on one net, by designator: what every upgrade of a file must keep. */
describe("pin partition", () => {
  let documents: PartitionDocument[]
  beforeAll(async () => { documents = await partitionDocuments() })

  it("names a part without a designator by its kind and place", () => {
    const unnamed = (id: string, y: number): PlacedObject => ({ id, def: "resistor", x: 0, y: y * GRID, props: { value: "1 kΩ" } })
    const named = (id: string, ref: string, y: number): PlacedObject => ({ id, def: "resistor", x: 8 * GRID, y: y * GRID, props: { ref } })
    const objects: PlacedObject[] = [unnamed("a", 0), unnamed("b", 4), named("r1", "R1", 0), named("r2", "R2", 4), { id: "g", def: "ground", x: -6 * GRID, y: 8 * GRID }, { id: "v", def: "supply", x: -6 * GRID, y: -6 * GRID }]
    expect.soft(new Set(stableNames(objects).values()).size, "each its own name").toBe(objects.length)
    const common = [wire("1", ["a", "2"], ["r1", "1"]), wire("2", ["b", "2"], ["r2", "1"])]
    const before: LegacySchematic = { objects, wires: [...common, wire("3", ["a", "1"], ["g", "GND"]), wire("4", ["b", "1"], ["v", "V"])], parts: {} }
    const swapped: LegacySchematic = { objects, wires: [...common, wire("3", ["a", "1"], ["v", "V"]), wire("4", ["b", "1"], ["g", "GND"])], parts: {} }
    expect.soft(legacyPinPartition(swapped, GRID), "ground and supply swapped between them").not.toEqual(legacyPinPartition(before, GRID))
    expect.soft(pinPartition(wiresAsSegments(swapped).doc), "and once upgraded").not.toEqual(pinPartition(wiresAsSegments(before).doc))
  })

  it("leaves a junction mark out, but not a missing part", () => {
    const tap = SCHEMATIC_CASES.find((c) => c.name === "junction-tap")!.build()
    expect.soft(pinPartition(tap), "three resistors on one branch point").toEqual([["R1.2", "R2.1", "R3.1"]])
    const resistor: PlacedObject = { id: "R1", def: "resistor", x: 0, y: 0, props: { ref: "R1" } }
    const mark: PlacedObject = { id: "J1", def: "junction", x: -GRID, y: 0 }
    expect.soft(inventory([resistor, mark])).toEqual(inventory([resistor]))
    expect.soft(inventory([mark])).not.toEqual(inventory([resistor]))
  })

  it("is compared group for group, whatever the order of parts, pins and nets", () => {
    const pair = ["ground@0,0.GND", "ground@0,4.GND"]
    const twice: Partition = [pair, pair]
    expect.soft(partitionDiff(twice, [pair]), "one of two equal groups gone").toEqual({ missing: [pair], extra: [] })
    expect.soft(partitionDiff([pair], twice), "one more").toEqual({ missing: [], extra: [pair] })
    expect.soft(canonical([["R1.1", "X.1"], ["Y.1", "R01.1"]]), "names equal as numbers").toEqual(canonical([["R01.1", "Y.1"], ["X.1", "R1.1"]]))
    for (const { name, build } of SCHEMATIC_CASES) {
      const doc = build()
      const reversed = { ...doc, objects: doc.objects.toReversed() }
      expect.soft([inventory(reversed.objects), pinPartition(reversed)], name).toEqual([inventory(doc.objects), pinPartition(doc)])
    }
  })

  // That each document still has its recorded circuit is checked in tests/projects/migrate-wires.test.ts.
  it("is recorded once for every example and saved file, by designator and never by id", () => {
    expect.soft(readdirSync(PARTITIONS).filter((file) => file.endsWith(".json")).sort()).toEqual(documents.map((d) => `${d.name}.json`).sort())
    const wrong = documents.flatMap(({ name, doc }) => [
      ...duplicateRefs(doc.objects).map((ref) => `${name}: ${ref} twice`),
      ...readFixture(name)!.nets.flat().filter((key) => /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(key)).map((key) => `${name}: ${key} is an id`),
    ])
    expect.soft(wrong).toEqual([])
    for (const { name, doc } of documents) expect.soft(inventory(doc.objects), `${name}: no part gone`).toEqual(readFixture(name)!.objects)
  })

  it("joins a pin put on a pad the board leaves unconnected, once upgraded", () => {
    const board: PlacedObject = { id: "u1", def: "nucleo-f429zi", x: 0, y: 0, props: { ref: "U1" } }
    const pad = objectPins(board, GRID).find((p) => p.pin.id === "CN8-1")!.point
    const butted: LegacySchematic = { objects: [board, { id: "r1", def: "resistor", x: pad.x, y: pad.y - GRID, props: { ref: "R1" } }], wires: [], parts: {} }
    const wired: LegacySchematic = { ...butted, wires: [wire("w", ["r1", "1"], ["u1", "CN8-1"])] }
    const joined = [["R1.1", "U1.CN8-1"]]
    expect.soft(legacyPinPartition(butted, GRID), "put on it, as saved").toEqual([])
    expect.soft(legacyPinPartition(wired, GRID), "wired to it, as saved").toEqual(joined)
    for (const doc of [butted, wired]) expect.soft(pinPartition(wiresAsSegments(doc).doc), "upgraded").toEqual(joined)
  })
})

const at = (x: number, y: number): Point => ({ x, y })
const seg = (ax: number, ay: number, bx: number, by: number): RefSegment => ({ a: at(ax, ay), b: at(bx, by) })
const pin = (key: string, x: number, y: number, socket = false, nc = false): RefPin => ({ key, at: at(x, y), socket, nc })

/** The brute-force count the editor's own nets are measured against. */
describe("pin partition by geometry", () => {
  const [A, B] = [pin("A", 0, 0), pin("B", 4, 0)]
  const AB = seg(0, 0, 4, 0)
  const stub = seg(0, 0, 12, 12)
  const D = [pin("D1.1", 0, 0), pin("X.1", 12, 12)]
  const CROSSED = [["A", "B"], ["C", "D"]]

  it("joins two conductors only where an end of one lies on the other", () => {
    const cases: [string, RefPin[], RefSegment[], string[][]][] = [
      ["a T", [A, B, pin("C", 2, 3)], [AB, seg(2, 3, 2, 0)], [["A", "B", "C"]]],
      ["a crossing", [A, B, pin("C", 2, 3), pin("D", 2, -3)], [AB, seg(2, 3, 2, -3)], CROSSED],
      ["a wire of no length on a crossing", [A, B, pin("C", 2, -2), pin("D", 2, 2)], [AB, seg(2, -2, 2, 2), seg(2, 0, 2, 0)], CROSSED],
      ["an overlap", [A, pin("B", 6, 0)], [AB, seg(2, 0, 6, 0)], [["A", "B"]]],
      ["end to end", [A, pin("B", 6, 0)], [seg(0, 0, 3, 0), seg(3, 0, 6, 0)], [["A", "B"]]],
      ["a gap", [A, pin("B", 6, 0)], [seg(0, 0, 2, 0), seg(3, 0, 6, 0)], []],
      ["a pin inside a wire", [A, B, pin("R1.1", 2, 0)], [AB], [["A", "B", "R1.1"]]],
      ["a socket inside a wire", [A, B, pin("U1.P1", 2, 0, true)], [AB], [["A", "B"]]],
      ["a socket at a wire's end", [A, pin("U1.P1", 2, 0, true)], [seg(0, 0, 2, 0)], [["A", "U1.P1"]]],
      ["a socket under a bend", [A, pin("U1.P1", 2, 0, true)], [seg(0, 0, 2, 0), seg(2, 0, 2, 2)], [["A", "U1.P1"]]],
      ["two pins on one point", [pin("R1.2", 4, 1), pin("LED1.1", 4, 1), pin("LED1.2", 8, 1)], [], [["LED1.1", "R1.2"]]],
      ["a pin on an unconnected pad", [pin("R1.1", 5, 17), pin("U1.NC", 5, 17, true, true)], [], []],
      ["a wire on an unconnected pad", [pin("R1.1", 0, 17), pin("U1.NC", 5, 17, true, true)], [seg(0, 17, 5, 17)], [["R1.1", "U1.NC"]]],
      ["a pin halfway along a diagonal", [...D, pin("Y.1", 6, 6)], [stub], [["D1.1", "X.1"]]],
      ["a wire across a diagonal", [...D, pin("Y.1", 6, -6), pin("Z.1", 6, 18)], [stub, seg(6, -6, 6, 18)], [["D1.1", "X.1"], ["Y.1", "Z.1"]]],
    ]
    for (const [name, pins, segments, want] of cases) expect.soft(canonical(geometricGroups(pins, segments)), name).toEqual(want)
  })

  it("takes a saved route by its corners, so a point on a straight run joins nothing", () => {
    expect.soft(polylineSegments([at(4, -1), at(4, 0), at(4, 1)])).toEqual([seg(4, -1, 4, 1)])
    expect.soft(polylineSegments([at(0, 0), at(2, 0), at(1, 0)]), "a run that doubles back keeps its turn").toEqual([seg(0, 0, 2, 0), seg(2, 0, 1, 0)])
  })
})
