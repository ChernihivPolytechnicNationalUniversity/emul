import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parseProject } from "@/project/project-store"
import { GRID, type Point } from "@/schematic/geometry"
import { underFormerParts } from "@/schematic/migrate-boards"
import { upgraded, type VersionedSchematic } from "@/schematic/migrate"
import { wirePins } from "@/schematic/migrate-wires"
import { connectPins } from "@/schematic/wire-edits"
import { seededIds } from "@/schematic/wires/segment"
import { partKey, pinKey, type PlacedObject, type Rotation, type Schematic } from "@/schematic/types"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import { formerPart, VERSION_5_PARTS } from "@/schematic/former-boards"
import { allDefs, getDef } from "@/schematic/registry"
import { SimLoop } from "@/sim/loop"
import { currentCode, NEWEST_RELEASE, releasedCode, type SchematicCode } from "../lib/released/code"

const released = await releasedCode()
const current = await currentCode()

const DATA = join(import.meta.dirname, "..", "data", "before-the-dc-jack")
const load = async (file: string) => (await parseProject(readFileSync(join(DATA, file), "utf8")))!

function rail(doc: Schematic, board: string, pin: string) {
  const b = doc.objects.find((o) => o.def === board)!
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  for (let t = 0; t <= 200; t += 20) loop.advance(t)
  return loop.snapshot()!.pinVoltage[pinKey(b.id, pin)] ?? 0
}

function f429FromSupply(version: number, { usb, vin, parts = {} }: { usb: boolean; vin: boolean; parts?: Schematic["parts"] }): VersionedSchematic {
  const objects: PlacedObject[] = [
    { id: "U1", def: "nucleo-f429zi", x: 40 * GRID, y: 40 * GRID, props: { ref: "U1" } },
    { id: "V1", def: "dc-source", x: 10 * GRID, y: 50 * GRID, props: { ref: "V1", value: "9 V" } },
  ]
  const newId = seededIds(["f429"], new Set())
  const wired = (doc: Schematic, board: string, source: string) => connectPins(doc, { object: "U1", pin: board }, { object: "V1", pin: source }, [], undefined, newId)
  const draw = () => {
    const grounded = wired({ objects, wires: [], parts: { ...parts, ...(!usb && { "U1:USB": { on: false } }) } }, "CN8-11", "-")
    return vin ? wired(grounded, "CN8-15", "+") : grounded
  }
  return { ...(version < 6 ? underFormerParts(objects, draw) : draw()), version }
}

const recorded = (file: string): VersionedSchematic => JSON.parse(readFileSync(join(DATA, file), "utf8"))

describe("a project saved before the board's power connector or jumper was modelled", () => {
  const DC = { DC: { on: true } }
  const FACTORY = { "JP3-U5V": { on: true } }
  const ON_VIN = { "JP3-E5V": { on: false }, "JP3-U5V": { on: false }, "JP3-VIN": { on: true } }
  it.each([
    ["arduino-uno", "a supply on JACK", recorded("uno-jack-wired.json"), DC, "12 V", ["12 V"], "POWER-5", 5],
    ["open746i-c", "a supply on 5VDC", recorded("open746-5vdc-wired.json"), DC, "5 V", ["5 V"], "P23-1", 3.3],
    ["nucleo-f429zi", "VIN wired and USB out in version 5", f429FromSupply(5, { usb: false, vin: true }), ON_VIN, undefined, ["U1: jumper JP3 is set to VIN"], "CN8-9", 5],
    ["nucleo-f429zi", "VIN wired and USB out in version 6", f429FromSupply(6, { usb: false, vin: true }), ON_VIN, undefined, ["U1: jumper JP3 is set to VIN"], "CN8-9", 5],
    ["nucleo-f429zi", "JP3 already set to U5V", f429FromSupply(6, { usb: false, vin: true, parts: { "U1:JP3-U5V": { on: true } } }), FACTORY, undefined, [], "CN8-9", 0],
    ["nucleo-f429zi", "VIN wired and USB in", f429FromSupply(6, { usb: true, vin: true }), {}, undefined, [], "CN8-9", 5],
    ["nucleo-f429zi", "VIN free and USB out", f429FromSupply(6, { usb: false, vin: false }), {}, undefined, [], "CN8-9", 0],
  ] as const)("the %s with %s keeps its supply, says what was set, and is left alone the next time", async (board, _supply, saved, states, volts, said, pin, want) => {
    const { doc, notes } = (await parseProject(JSON.stringify(saved)))!
    const b = doc.objects.find((o) => o.def === board)!
    const power = Object.entries(doc.parts).filter(([key]) => /:(DC|JP3-.+)$/.test(key))
    expect(Object.fromEntries(power)).toEqual(Object.fromEntries(Object.entries(states).map(([part, state]) => [partKey(b.id, part), state])))
    expect(b.props?.dcVolts).toBe(volts)
    expect(notes).toEqual(said.map((words) => expect.stringContaining(words)))
    expect(rail(doc, board, pin)).toBeCloseTo(want, 1)
    const again = upgraded(doc)
    expect([again.doc.parts, again.notes]).toEqual([doc.parts, []])
  })
})

describe("a project saved before the USB connectors", () => {
  it("every VCP-TX and VCP-RX is on its terminal's net, and nothing else is joined", async () => {
    const { doc, notes } = await load("vcp-wired.json")
    expect(notes).toEqual([])
    const def = new Map(doc.objects.map((o) => [o.id, o.def]))
    const named = (key: string) => `${def.get(key.split(":")[0])}:${key.split(":")[1]}`
    const nets = pinPartition(wireNets(doc.wires, wirePins(doc.objects))).map((n) => n.map(named).sort())
    expect(nets.sort()).toEqual(
      ["arduino-nano", "arduino-uno", "nucleo-f429zi"]
        .flatMap((b) => [[`${b}:VCP-RX`, "serial-terminal:TX"], [`${b}:VCP-TX`, "serial-terminal:RX"]])
        .sort(),
    )
  })
})

const FORMAT_4 = [
  { board: "arduino-nano", outward: { x: 0, y: -1 }, places: { "1.46 to 1.48": { TX: { x: 2, y: 0 }, RX: { x: 6, y: 0 } }, "1.49": { TX: { x: 2, y: 1 }, RX: { x: 6, y: 1 } } } },
  { board: "arduino-uno", outward: { x: -1, y: 0 }, places: { "1.46 to 1.48": { TX: { x: 3, y: 4 }, RX: { x: 3, y: 8 } }, "1.49": { TX: { x: 3, y: 3 }, RX: { x: 3, y: 9 } } } },
  { board: "nucleo-f429zi", outward: { x: 0, y: -1 }, places: { "1.46 to 1.48": { TX: { x: 18, y: 0 }, RX: { x: 22, y: 0 } }, "1.49": { TX: { x: 18, y: 1 }, RX: { x: 22, y: 1 } } } },
] as const

const TURNS = ([0, 90, 180, 270] as Rotation[]).flatMap((rotation) => [false, true].map((mirror) => ({ rotation, ...(mirror && { mirror }) })))

function standingAt(board: PlacedObject) {
  const pins = released.getDef(board.def)!.pins
  const world = new Map(released.pinsOf([board]).map((p) => [p.key, p.at]))
  const at = (pin: { id: string }) => world.get(pinKey(board.id, pin.id))!
  const [first] = pins
  const oneCell = (along: "x" | "y", level: "x" | "y"): Point => {
    const [from, to] = pins.flatMap((p) => pins.filter((q) => q[level] === p[level] && q[along] > p[along]).map((q) => [p, q]))[0]
    const cells = to[along] - from[along]
    return { x: (at(to).x - at(from).x) / cells, y: (at(to).y - at(from).y) / cells }
  }
  const [across, down] = [oneCell("x", "y"), oneCell("y", "x")]
  return ({ x, y }: Point): Point => {
    const [dx, dy] = [x - first.x, y - first.y]
    return { x: at(first).x + dx * across.x + dy * down.x, y: at(first).y + dx * across.y + dy * down.y }
  }
}

function resistorAwayFrom(from: Point, id: string, at: Point): PlacedObject {
  const reach = ({ x, y }: Point) => (x - from.x) ** 2 + (y - from.y) ** 2
  const turned = ([0, 90, 180, 270] as Rotation[]).map((rotation) => {
    const part: PlacedObject = { id, def: "resistor", x: 0, y: 0, rotation, props: { ref: id } }
    const [first, second] = released.pinsOf([part]).map((p) => p.at)
    return { part: { ...part, x: at.x - first.x, y: at.y - first.y }, end: { x: at.x + second.x - first.x, y: at.y + second.y - first.y } }
  })
  return turned.reduce((best, next) => (reach(next.end) > reach(best.end) ? next : best)).part
}

const netsBy = (code: SchematicCode, { objects, wires }: Schematic) =>
  pinPartition(wireNets(wires, code.pinsOf(objects)))
    .map((net) => [...net].sort().join(" "))
    .sort()

const EVERY_FORMAT_4 = FORMAT_4.flatMap(({ board, outward, places }) => Object.entries(places).flatMap(([versions, { TX, RX }]) => TURNS.map((turn) => ({ board, outward, versions, TX, RX, turn, name: `${board} of ${versions}, ${JSON.stringify(turn)}` }))))

describe("a file of format 4, written with the VCP pins at either of two places", () => {
  it(`joins the wires on the VCP pins as ${NEWEST_RELEASE} does`, () => {
    for (const { board, outward, TX, RX, turn, name } of EVERY_FORMAT_4) {
      const u1: PlacedObject = { id: "U1", def: board, x: 0, y: 0, props: { ref: "U1" }, ...turn }
      const stand = standingAt(u1)
      const beside = (pin: Point, cells: number) => stand({ x: pin.x + cells * outward.x, y: pin.y + cells * outward.y })
      const saved: VersionedSchematic = {
        version: 4,
        objects: [u1, resistorAwayFrom(stand(TX), "R1", beside(TX, 20)), resistorAwayFrom(stand(RX), "R2", beside(RX, 10))],
        wires: [
          { id: "w1", a: stand(TX), b: beside(TX, 20) },
          { id: "w2", a: stand(RX), b: beside(RX, 10) },
        ],
        parts: {},
      }
      const then = netsBy(released, released.upgraded(structuredClone(saved)).doc)
      expect.soft(then, `${name} in the release`).toEqual(["R1:1 U1:VCP-TX", "R2:1 U1:VCP-RX"])
      const { doc, notes, rewired, setOut } = upgraded(structuredClone(saved))
      expect.soft(netsBy(current, doc), name).toEqual(then)
      expect.soft([notes, rewired, setOut], name).toEqual([[], [], []])
    }
  })

  it(`joins a part put on VCP-TX as ${NEWEST_RELEASE} does, and tells of the pin that moved away`, () => {
    for (const { board, outward, versions, TX, turn, name } of EVERY_FORMAT_4) {
      const u1: PlacedObject = { id: "U1", def: board, x: 0, y: 0, props: { ref: "U1" }, ...turn }
      const stand = standingAt(u1)
      const inward = stand({ x: TX.x - 2 * outward.x, y: TX.y - 2 * outward.y })
      const saved: VersionedSchematic = { version: 4, objects: [u1, resistorAwayFrom(inward, "R1", stand(TX))], wires: [], parts: {} }
      const then = netsBy(released, released.upgraded(structuredClone(saved)).doc)
      const { doc, notes, rewired, setOut } = upgraded(structuredClone(saved))
      expect.soft(netsBy(current, doc), name).toEqual(then)
      expect.soft([rewired, setOut], name).toEqual([[], []])
      expect.soft(then.includes("R1:1 U1:VCP-TX"), `${name} in the release`).toBe(versions === "1.49")
      expect.soft(notes.some((note) => note.includes("R1 1 stands where U1 VCP-TX was")), name).toBe(versions !== "1.49")
    }
  })

  it("a version 5 wire that ends where VCP-TX stood in version 4 is an open end, and nobody is named", () => {
    const u1: PlacedObject = { id: "U1", def: "arduino-nano", x: 0, y: 0, props: { ref: "U1" } }
    const stand = standingAt(u1)
    const [open, held] = [stand({ x: 2, y: 0 }), stand({ x: 2, y: -10 })]
    const saved: VersionedSchematic = { version: 5, objects: [u1, resistorAwayFrom(open, "R1", held)], wires: [{ id: "w1", a: open, b: held }], parts: {} }
    const { doc, notes, rewired } = upgraded(structuredClone(saved))
    expect(netsBy(current, doc)).toEqual(netsBy(released, saved))
    expect([notes, rewired]).toEqual([[], []])
  })
})

describe(`every part is read from an old schematic as ${NEWEST_RELEASE} drew it`, () => {
  type Pins = { pins: readonly { id: string; x: number; y: number; kind: string }[] }
  const pinsOn = ({ pins }: Pins) => pins.map(({ id, x, y, kind }) => ({ id, x, y, kind })).sort((p, q) => p.id.localeCompare(q.id, "en"))
  const outlineIn = (code: SchematicCode, def: string) => code.bodiesOf([{ id: "U1", def, x: 0, y: 0 }]).flatMap(({ contour }) => contour.flat().map((p) => ({ x: p.x / GRID, y: p.y / GRID })))
  type Corners = readonly { x: number; y: number }[]
  const furthestFrom = (one: Corners, other: Corners) => Math.max(0, ...one.map((p) => Math.min(...other.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))))
  const furthestApart = (one: Corners, other: Corners) => Math.max(furthestFrom(one, other), furthestFrom(other, one))
  const inTheRelease = allDefs().filter((def) => released.getDef(def.id))

  it("a part in the table of former parts has there the pins and the outline it had", () => {
    for (const def of Object.keys(VERSION_5_PARTS)) {
      expect.soft(pinsOn(formerPart(getDef(def)!)!), def).toEqual(pinsOn(released.getDef(def)!))
      expect.soft(furthestApart(underFormerParts([{ id: "U1", def, x: 0, y: 0 }], () => outlineIn(current, def)), outlineIn(released, def)), `${def}: cells between corners`).toBeLessThan(0.01)
    }
  })

  it("a part that is not in the table of former parts has the pins and the outline it had", () => {
    expect(inTheRelease.length).toBeGreaterThan(140)
    for (const def of inTheRelease.filter(({ id }) => !VERSION_5_PARTS[id])) {
      const placed = ({ pins }: Pins) => pinsOn({ pins }).map(({ id, x, y }) => ({ id, x, y }))
      expect.soft(placed(def), `${def.id}: a moved pin needs its old place in former-boards.ts`).toEqual(placed(released.getDef(def.id)!))
      expect.soft(furthestApart(outlineIn(current, def.id), outlineIn(released, def.id)), `${def.id}: a changed outline needs the old one in former-boards.ts`).toBeLessThan(0.02)
    }
  })
})
