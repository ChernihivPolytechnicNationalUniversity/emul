import { readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { describe, expect, it } from "vitest"
import { readProjectFile } from "@/project/project-store"
import { GRID } from "@/schematic/geometry"
import { NewerSchematicError, SCHEMATIC_VERSION, SEGMENTS_VERSION, stamped, upgraded } from "@/schematic/migrate"
import { underFormerParts } from "@/schematic/migrate-boards"
import { pinsOf } from "@/schematic/pin-index"
import { netsOfSegments, rewiredParts, type SavedNets } from "@/schematic/rewired"
import { netsIn } from "@/schematic/topology"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { connectPins } from "@/schematic/wire-edits"
import { seededIds, type WireSegment } from "@/schematic/wires/segment"
import { circuitFrozen, emulFiles, readFixture, standingBeforeTheLayouts } from "../lib/partition-documents"
import { partitionDiff, pinPartition } from "../lib/pin-partition"

const root = join(import.meta.dirname, "..", "data")
const files = emulFiles().map((file) => ({ file, path: relative(root, file).split(sep).join("/") }))
const part = (id: string, def: string, x: number, y: number): PlacedObject => ({ id: `id-${id}`, def, x: x * GRID, y: y * GRID, props: { ref: id } })
const board = part("U1", "arduino-uno", 40, 40)
const loads = ["R1", "R2", "R3"].map((id, i) => part(id, "resistor", 5, 40 + 5 * i))
const objects = [board, ...loads]

const wired = (pairs: readonly (readonly [string, string, string, string])[]): Schematic => {
  const newId = seededIds(["rewired"], new Set())
  return pairs.reduce<Schematic>((doc, [a, pinA, b, pinB]) => connectPins(doc, { object: `id-${a}`, pin: pinA }, { object: `id-${b}`, pin: pinB }, [], undefined, newId), { objects, wires: [], parts: {} })
}

describe("an upgrade names the parts whose nets are not the saved ones", () => {
  it("names nobody exactly when every net of a project file is the one its own version had", { tags: ["slow"] }, async () => {
    expect(files.length).toBeGreaterThan(40)
    for (const { file, path } of files) {
      const read = (await readProjectFile(new Blob([readFileSync(file)])))!
      const frozen = readFixture(path.replaceAll("/", "--"))!
      const { missing, extra } = partitionDiff(circuitFrozen(frozen, { doc: read.doc, stood: await standingBeforeTheLayouts(read.original) }), pinPartition(read.doc))
      expect.soft(read.rewired.length > 0, `${path}: ${read.rewired.join(", ")} | ${JSON.stringify({ missing, extra })}`).toBe(missing.length + extra.length > 0)
    }
  })

  it("names both ends of a lost connection and everyone on two nets run together, by their designators", () => {
    const drawn = wired([["U1", "IOH-3", "R1", "1"], ["U1", "IOL-2", "R2", "1"]])
    const saved: SavedNets = { nets: netsIn(drawn.wires, pinsOf(objects)), retired: new Set(), drawn: true }
    expect(rewiredParts(saved, drawn, objects)).toEqual([])
    expect(rewiredParts(saved, wired([["U1", "IOH-3", "R1", "1"]]), objects)).toEqual(["R2", "U1"])
    expect(rewiredParts(saved, wired([["U1", "IOH-3", "R1", "1"], ["U1", "IOL-2", "R2", "1"], ["R1", "1", "R2", "1"]]), objects)).toEqual(["R1", "R2", "U1"])
    expect(rewiredParts(saved, wired([["U1", "IOH-3", "R1", "1"], ["U1", "IOL-2", "R2", "1"], ["R3", "1", "R3", "2"]]), objects)).toEqual(["R3"])
  })

  it("names the loose wires when two of them met, and the part whose wire lost its free end", () => {
    const wire = (id: string, ...[x1, y1, x2, y2]: number[]): WireSegment => ({ id, a: { x: x1 * GRID, y: y1 * GRID }, b: { x: x2 * GRID, y: y2 * GRID } })
    const doc = (...wires: WireSegment[]): Schematic => ({ objects, wires, parts: {} })
    const [left, right] = [wire("left", 100, 5, 104, 5), wire("right", 106, 5, 110, 5)]
    const saved: SavedNets = { nets: netsIn([left, right], pinsOf(objects)), retired: new Set(), drawn: true }
    expect(rewiredParts(saved, doc(left, right), objects)).toEqual([])
    expect(rewiredParts(saved, doc(left, right, wire("between", 104, 5, 106, 5)), objects)).toEqual(["loose wires"])
    const at = pinsOf(objects).find((p) => p.key === "id-R1:1")!.at
    const hanging: WireSegment = { id: "hanging", a: at, b: { x: at.x - 5 * GRID, y: at.y } }
    const withAFreeEnd: SavedNets = { nets: netsIn([hanging], pinsOf(objects)), retired: new Set(), drawn: true }
    expect(rewiredParts(withAFreeEnd, doc(hanging), objects)).toEqual([])
    expect(rewiredParts(withAFreeEnd, doc(), objects)).toEqual(["R1"])
  })

  it("reads a version 5 document's nets where its boards stood then", () => {
    const saved = underFormerParts(objects, () => wired([["U1", "IOH-3", "R1", "1"], ["U1", "AD-1", "R2", "1"]]))
    expect(netsOfSegments(saved, false).nets.map((net) => net.pins)).toEqual(expect.arrayContaining([["id-R1:1", "id-U1:IOH-3"], ["id-R2:1", "id-U1:AD-1"]]))
    expect(upgraded({ ...saved, version: 5 } as Schematic).rewired).toEqual([])
  })

  it("reads those nets the same from within another reading of the former parts", () => {
    const saved = underFormerParts(objects, () => wired([["U1", "IOH-3", "R1", "1"], ["U1", "AD-1", "R2", "1"]]))
    expect(underFormerParts(objects, () => netsOfSegments(saved, false).nets)).toEqual(netsOfSegments(saved, false).nets)
  })

  it("names nobody for pads that touch where one went nowhere when the project was saved and works now", () => {
    const stacked = [part("U1", "nucleo-f429zi", 0, 0), part("U2", "nucleo-f429zi", 0, 0)]
    const { doc, rewired } = upgraded({ objects: stacked, wires: [], parts: {}, version: SEGMENTS_VERSION - 1 } as Schematic)
    expect(netsIn(doc.wires, pinsOf(doc.objects)).map((net) => net.pins)).toContainEqual(["id-U1:CN9-13", "id-U2:CN9-13"])
    expect(rewired).toEqual([])
  })

  it("names nobody in a document of this version", () => {
    expect(upgraded(stamped(wired([["U1", "IOH-3", "R1", "1"]]))).rewired).toEqual([])
  })
})

describe("a document from a later version is refused, not read as this one", () => {
  const later = { ...stamped({ objects: [], wires: [], parts: {} }), version: SCHEMATIC_VERSION + 1 }

  it("by the upgrade", () => {
    expect(() => upgraded(later)).toThrow(NewerSchematicError)
  })

  it("while every version up to this one opens", () => {
    for (let version = SEGMENTS_VERSION; version <= SCHEMATIC_VERSION; version++) expect(upgraded({ ...later, version }).doc.objects, `${version}`).toEqual([])
  })
})
