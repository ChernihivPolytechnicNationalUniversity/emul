import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { join, split } from "@/collab/cells"
import { parseProject } from "@/project/project-store"
import { SCHEMATIC_VERSION } from "@/schematic/migrate"
import { emptySchematic, type PlacedObject, type SavedBus, type Schematic } from "@/schematic/types"
import { checkedDoc, clipFromClipboard, pastedInto } from "@/schematic/use-schematic"

const damaged = readFileSync(path.join(import.meta.dirname, "../data/released/damaged/two-parts-with-one-id.json"), "utf8")
const part = (id: string, def: string, ref: string, x: number): PlacedObject => ({ id, def, x, y: 240, props: { ref } })
const refs = (doc: Pick<Schematic, "objects">) => doc.objects.map((o) => [o.id, o.props!.ref])
const bus = (...sda: string[]): SavedBus => ({ id: "B1", name: "I2C1", protocol: "i2c", taps: { sda }, stack: "auto", options: { cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false }, color: "#00f" })

describe("a document with two parts under one id", () => {
  it("opens with an id for each, and a room keeps all of them", async () => {
    const opened = checkedDoc((await parseProject(damaged))!.doc)
    expect(refs(opened)).toEqual([["P1", "DS1"], ["P1~", "LED4"], ["P3", "R6"]])
    expect(refs(join(split(opened)))).toEqual(refs(opened))
  })

  it("opens the same way every time, and once opened is not changed again", async () => {
    const { doc } = (await parseProject(damaged))!
    const opened = checkedDoc(doc)
    expect(checkedDoc(doc)).toEqual(opened)
    expect(checkedDoc(opened)).toEqual(opened)
  })

  it("leaves a document whose ids are all different as it is", () => {
    const doc: Schematic = { objects: [part("S", "switch", "S1", 240), part("S~", "switch", "S2", 480)], wires: [], parts: { "S:SW": { on: true }, "gone:SW": { on: true } }, buses: [bus("S:1")] }
    expect(checkedDoc(doc)).toEqual(doc)
    expect(checkedDoc(doc).parts).toBe(doc.parts)
  })

  it("never takes an id another part has", () => {
    const doc: Schematic = { objects: [part("S", "switch", "S1", 240), part("S", "switch", "S2", 480), part("S~", "switch", "S3", 720), part("S", "switch", "S4", 960)], wires: [], parts: {} }
    expect(refs(checkedDoc(doc))).toEqual([["S", "S1"], ["S~~", "S2"], ["S~", "S3"], ["S~~~", "S4"]])
  })

  it("gives a state to the part that has the control, to both of two alike, and loses none", () => {
    const states = { "P:SW": { on: true }, "P:BTN": { pressed: true }, "P:unknown": { value: 3 }, "Q:SW": { on: false } }
    const doc: Schematic = { objects: [part("P", "resistor", "R1", 240), part("P", "switch", "S1", 480), part("Q", "switch", "S2", 720), part("Q", "switch", "S3", 960)], wires: [], parts: states }
    expect(checkedDoc(doc).parts).toEqual({ "P~:SW": { on: true }, "P:BTN": { pressed: true }, "P:unknown": { value: 3 }, "Q:SW": { on: false }, "Q~:SW": { on: false } })
  })

  it("keeps a watched bus on the part that has the pin", () => {
    const doc: Schematic = { objects: [part("P", "resistor", "R1", 240), part("P", "potentiometer", "RV1", 480)], wires: [], parts: {}, buses: [bus("P:W", "P:1", "P:gone")] }
    expect(checkedDoc(doc).buses![0].taps).toEqual({ sda: ["P~:W", "P:1", "P:gone"] })
  })

  it.each([2, SCHEMATIC_VERSION])("a clip of version %i with two parts under one id pastes both", (version) => {
    const objects = [part("P", "switch", "S1", 240), part("P", "switch", "S2", 720)]
    const { clip } = clipFromClipboard(JSON.stringify({ emul: { objects, wires: [], segments: [], parts: { "P:SW": { on: true } } }, version }))!
    let made = 0
    const doc = pastedInto(emptySchematic(), clip, 0, 0, (old) => `new-${old}`, () => `w${made++}`)
    expect(new Set(doc.objects.map((o) => o.id)).size).toBe(2)
    expect(Object.values(doc.parts)).toEqual([{ on: true }, { on: true }])
  })
})
