import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { join, split } from "@/collab/cells"
import { parseProject } from "@/project/project-store"
import { SCHEMATIC_VERSION, stamped } from "@/schematic/migrate"
import { emptySchematic, type HdlModule, type PlacedObject, type SavedBus, type Schematic } from "@/schematic/types"
import { checkedDoc, clipFromClipboard, pastedInto } from "@/schematic/use-schematic"

const DATA = path.join(import.meta.dirname, "../data")
const damaged = readFileSync(path.join(DATA, "released/damaged/two-parts-with-one-id.json"), "utf8")
const wiredJack = JSON.parse(readFileSync(path.join(DATA, "before-the-dc-jack/uno-jack-wired.json"), "utf8")) as Schematic
const part = (id: string, def: string, ref: string, x: number): PlacedObject => ({ id, def, x, y: 240, props: { ref } })
const refs = (doc: Pick<Schematic, "objects">) => doc.objects.map((o) => [o.id, o.props!.ref])
const bus = (...sda: string[]): SavedBus => ({ id: "B1", name: "I2C1", protocol: "i2c", taps: { sda }, stack: "auto", options: { cpol: 0, cpha: 0, spiBits: 8, lsbFirst: false, csActiveHigh: false }, color: "#00f" })
const openedText = async (text: string) => checkedDoc((await parseProject(text))!.doc)
const opened = (doc: Schematic) => openedText(JSON.stringify(stamped(doc)))
const throughARoom = (doc: Schematic) => join(split(doc))

const sensor: HdlModule = {
  id: "hdl:sensor",
  name: "sensor",
  files: [{ path: "sensor.v", content: "module sensor(inout SDA); endmodule" }],
  netlist: { top: "sensor", language: "verilog", nets: 3, ports: [{ name: "SDA", dir: "inout", bits: [2], offset: 0, upto: false }], cells: [], init: [] },
  built: "built",
  builtFrom: "built",
}

describe("a document with two parts under one id", () => {
  it("opens with an id for each, the last one keeping it, and a room keeps all of them", async () => {
    const { doc } = (await parseProject(damaged))!
    expect(refs(doc)).toEqual([["P1~2", "DS1"], ["P1", "LED4"], ["P3", "R6"]])
    expect(refs(throughARoom(doc))).toEqual(refs(doc))
  })

  it("opens the same way every time, and once opened is not changed again", async () => {
    const doc = await openedText(damaged)
    expect(await openedText(damaged)).toEqual(doc)
    expect(await opened(doc)).toEqual({ ...doc, version: SCHEMATIC_VERSION })
  })

  it.each(["arduino-uno", "open746i-c"])("the plug the upgrade puts in stays with the board that was wired, not with a second %s of the same id", async (def) => {
    const [wired, supply] = wiredJack.objects
    const second = { ...wired, def, x: 2400, props: { ref: "U2" } }
    for (const objects of [[wired, supply, second], [second, wired, supply]]) {
      const doc = throughARoom(await openedText(JSON.stringify({ ...wiredJack, objects })))
      const plugs = Object.fromEntries(doc.objects.filter((o) => o.props?.ref?.startsWith("U")).map((o) => [o.props!.ref, doc.parts[`${o.id}:DC`]?.on ?? false]))
      expect(plugs).toEqual({ U1: true, U2: false })
      expect((await opened(doc)).parts).toEqual(doc.parts)
    }
  })

  it("leaves a document whose ids are all different as it is", async () => {
    const doc: Schematic = { objects: [part("S", "switch", "S1", 240), part("S~2", "switch", "S2", 480)], wires: [], parts: { "S:SW": { on: true }, "gone:SW": { on: true } }, buses: [bus("S:1")] }
    expect(await opened(doc)).toEqual({ ...doc, version: SCHEMATIC_VERSION })
  })

  it("never takes an id another part has", async () => {
    const doc: Schematic = { objects: [part("S", "switch", "S1", 240), part("S", "switch", "S2", 480), part("S~2", "switch", "S3", 720), part("S", "switch", "S4", 960)], wires: [], parts: {} }
    expect(refs(await opened(doc))).toEqual([["S~~2", "S1"], ["S~~3", "S2"], ["S~2", "S3"], ["S", "S4"]])
  })

  it("never takes an id that only a saved state or a watched bus still names", async () => {
    const objects = [part("P", "switch", "S1", 240), part("P", "resistor", "R1", 480)]
    for (const parts of [{ "P:SW": { on: true }, "P~2:SW": { on: false } }, { "P~2:SW": { on: false }, "P:SW": { on: true } }]) {
      const doc = await opened({ objects, wires: [], parts, buses: [bus("P~2:1")] })
      expect(refs(doc)).toEqual([["P~~2", "S1"], ["P", "R1"]])
      expect(doc.parts).toEqual({ "P~~2:SW": { on: true }, "P~2:SW": { on: false } })
      expect(doc.buses![0].taps).toEqual({ sda: ["P~2:1"] })
    }
  })

  it("gives a state to the part that has the control, to both of two alike, and loses none", async () => {
    const states = { "P:SW": { on: true }, "P:BTN": { pressed: true }, "P:unknown": { value: 3 }, "Q:SW": { on: false } }
    const doc = await opened({ objects: [part("P", "switch", "S1", 240), part("P", "resistor", "R1", 480), part("Q", "switch", "S2", 720), part("Q", "switch", "S3", 960)], wires: [], parts: states })
    expect(doc.parts).toEqual({ "P~2:SW": { on: true }, "P:BTN": { pressed: true }, "P:unknown": { value: 3 }, "Q:SW": { on: false }, "Q~2:SW": { on: false } })
  })

  it("keeps a watched bus on the part that has the pin", async () => {
    const doc = await opened({ objects: [part("P", "potentiometer", "RV1", 240), part("P", "resistor", "R1", 480)], wires: [], parts: {}, buses: [bus("P:W", "P:1", "P:gone")] })
    expect(doc.buses![0].taps).toEqual({ sda: ["P~2:W", "P:1", "P:gone"] })
  })

  it("knows the pins of the modules the document itself brings", async () => {
    const objects = [part("P", sensor.id, "U1", 240), part("P", "resistor", "R1", 960)]
    const doc = await opened({ objects, wires: [], parts: {}, library: [sensor], buses: [bus("P:SDA")] })
    expect(doc.buses![0].taps).toEqual({ sda: ["P~2:SDA"] })
  })

  it("keeps wires, states and taps of ids with a colon in them", async () => {
    const [first, second] = [part("A:1", "resistor", "R1", 240), part("B:2", "resistor", "R2", 480)]
    const twins = [part("P", "resistor", "R3", 720), part("P", "resistor", "R4", 960)]
    const wires = [{ id: "w1", from: { object: "A:1", pin: "2" }, to: { object: "B:2", pin: "1" } }]
    expect((await openedText(JSON.stringify({ objects: [first, second, ...twins], wires, parts: {}, version: 3 }))).wires).not.toEqual([])
    const doc = await opened({ objects: [part("S:1", "switch", "S1", 240), part("S:1", "resistor", "R1", 480)], wires: [], parts: { "S:1:SW": { on: true } }, buses: [bus("S:1:1")] })
    expect(doc.parts).toEqual({ "S:1~2:SW": { on: true } })
    expect(doc.buses![0].taps).toEqual({ sda: ["S:1:1"] })
  })

  it("leaves a state that names no part, and a tap that is no text, as they are", async () => {
    const objects = [part("S", "switch", "S1", 240), part("S", "resistor", "R1", 480)]
    for (const parts of [{ SW: { on: false }, "S:SW": { on: true } }, { "S:SW": { on: true }, SW: { on: false } }]) {
      const taps = [...Array.from({ length: 16 }, () => null as unknown as string), "S:1"]
      const doc = await opened({ objects, wires: [], parts, buses: [bus(...taps)] })
      expect(doc.parts).toEqual({ "S~2:SW": { on: true }, SW: { on: false } })
      expect(doc.buses![0].taps).toEqual({ sda: ["S:1"] })
    }
  })

  it("keeps the supply on a jack that is gone, though another part of that id is saved after the board", async () => {
    const objects = [part("U", "arduino-uno", "U1", 240), part("V", "dc-source", "V1", 1920), part("U", "resistor", "R1", 2400)]
    const wires = [{ id: "w1", from: { object: "V", pin: "+" }, to: { object: "U", pin: "JACK" } }]
    const doc = await openedText(JSON.stringify({ objects, wires, parts: {}, version: 3 }))
    expect(doc.parts).toEqual({ "U~2:DC": { on: true } })
  })

  it("keeps the ids short and the document its size with many parts under one id", async () => {
    const objects = Array.from({ length: 1200 }, (_, i) => part("R", "resistor", `R${i}`, 240 * i))
    const text = JSON.stringify(stamped({ objects, wires: [], parts: {} }))
    const doc = await openedText(text)
    expect(new Set(doc.objects.map((o) => o.id)).size).toBe(1200)
    expect(Math.max(...doc.objects.map((o) => o.id.length))).toBeLessThan(8)
    expect(JSON.stringify(doc).length).toBeLessThan(text.length + 1200 * 7)
  })

  it.each([2, SCHEMATIC_VERSION])("a clip of version %i with two parts under one id pastes both", (version) => {
    const objects = [part("P", "switch", "S1", 240), part("P", "switch", "S2", 720)]
    const { clip } = clipFromClipboard(JSON.stringify({ emul: { objects, wires: [], segments: [], parts: { "P:SW": { on: true } } }, version }))!
    expect(refs(clip)).toEqual([["P~2", "S1"], ["P", "S2"]])
    let made = 0
    const doc = pastedInto(emptySchematic(), clip, 0, 0, (old) => `new-${old}`, () => `w${made++}`)
    expect(new Set(doc.objects.map((o) => o.id)).size).toBe(2)
    expect(Object.values(doc.parts)).toEqual([{ on: true }, { on: true }])
  })
})
