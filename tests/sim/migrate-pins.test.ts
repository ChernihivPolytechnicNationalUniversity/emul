import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parseProject } from "@/project/project-store"
import { GRID, type Point } from "@/schematic/geometry"
import { underFormerParts } from "@/schematic/migrate-boards"
import { SCHEMATIC_VERSION, upgraded, versionOf, type VersionedSchematic } from "@/schematic/migrate"
import { wirePins } from "@/schematic/migrate-wires"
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

describe("a project saved before the DC jack: the plug takes the jack pin's place", () => {
  for (const [file, board, volts, pin, want] of [
    ["uno-jack-wired.json", "arduino-uno", "12 V", "POWER-5", 5],
    ["open746-5vdc-wired.json", "open746i-c", "5 V", "P23-1", 3.3],
  ] as const) {
    it(`${board}: plugged in at the supply's ${volts}, said so, and still powered`, async () => {
      const saved = JSON.parse(readFileSync(join(DATA, file), "utf8"))
      expect(versionOf(saved)).toBeLessThan(SCHEMATIC_VERSION)
      const { doc, notes } = await load(file)
      const b = doc.objects.find((o) => o.def === board)!
      expect(doc.parts[partKey(b.id, "DC")]).toEqual({ on: true })
      expect(b.props?.dcVolts).toBe(volts)
      expect(notes).toHaveLength(1)
      expect(notes[0]).toContain(volts)
      expect(rail(doc, board, pin)).toBeCloseTo(want, 1)
    })
  }
})

describe("a project saved before the USB connectors: wires on the moved VCP pins still reach them", () => {
  it("every VCP-TX and VCP-RX of the Nano, the Uno and the Nucleo is on its terminal's net, and nothing else joined", async () => {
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

describe(`format 4 was written with the VCP pins at two places: both files join what ${NEWEST_RELEASE} joins`, () => {
  for (const { board, outward, places } of FORMAT_4)
    for (const [versions, { TX, RX }] of Object.entries(places)) {
      it(`${board}, wired in ${versions}`, () => {
        for (const turn of TURNS) {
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
          expect.soft(then, `${JSON.stringify(turn)} in the release`).toEqual(["R1:1 U1:VCP-TX", "R2:1 U1:VCP-RX"])
          const { doc, notes, rewired, setOut } = upgraded(structuredClone(saved))
          expect.soft(netsBy(current, doc), JSON.stringify(turn)).toEqual(then)
          expect.soft([notes, rewired, setOut], JSON.stringify(turn)).toEqual([[], [], []])
        }
      })

      it(`${board}, a part put on VCP-TX in ${versions}`, () => {
        for (const turn of TURNS) {
          const u1: PlacedObject = { id: "U1", def: board, x: 0, y: 0, props: { ref: "U1" }, ...turn }
          const stand = standingAt(u1)
          const inward = stand({ x: TX.x - 2 * outward.x, y: TX.y - 2 * outward.y })
          const saved: VersionedSchematic = { version: 4, objects: [u1, resistorAwayFrom(inward, "R1", stand(TX))], wires: [], parts: {} }
          const then = netsBy(released, released.upgraded(structuredClone(saved)).doc)
          const { doc, notes, rewired, setOut } = upgraded(structuredClone(saved))
          expect.soft(netsBy(current, doc), JSON.stringify(turn)).toEqual(then)
          expect.soft([rewired, setOut], JSON.stringify(turn)).toEqual([[], []])
          expect.soft(then.includes("R1:1 U1:VCP-TX"), `${JSON.stringify(turn)} in the release`).toBe(versions === "1.49")
          expect.soft(notes.some((note) => note.includes("R1 1 stands where U1 VCP-TX was")), JSON.stringify(turn)).toBe(versions !== "1.49")
        }
      })
    }
})

describe(`every part is read from an old schematic as ${NEWEST_RELEASE} drew it`, () => {
  type Pins = { pins: readonly { id: string; x: number; y: number; kind: string }[] }
  const pinsOn = ({ pins }: Pins) => pins.map(({ id, x, y, kind }) => ({ id, x, y, kind })).sort((p, q) => p.id.localeCompare(q.id, "en"))
  const outlineIn = (code: SchematicCode, def: string) => code.bodiesOf([{ id: "U1", def, x: 0, y: 0 }]).flatMap(({ contour }) => contour.flat().map((p) => ({ x: p.x / GRID, y: p.y / GRID })))
  type Corners = readonly { x: number; y: number }[]
  const furthestFrom = (one: Corners, other: Corners) => Math.max(0, ...one.map((p) => Math.min(...other.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))))
  const furthestApart = (one: Corners, other: Corners) => Math.max(furthestFrom(one, other), furthestFrom(other, one))
  const inTheRelease = allDefs().filter((def) => released.getDef(def.id))

  it.each(Object.keys(VERSION_5_PARTS))("%s, whose pins or outline changed since", (def) => {
    expect(pinsOn(formerPart(getDef(def)!)!)).toEqual(pinsOn(released.getDef(def)!))
    expect(furthestApart(underFormerParts([{ id: "U1", def, x: 0, y: 0 }], () => outlineIn(current, def)), outlineIn(released, def)), "cells between corners").toBeLessThan(0.01)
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

it("a version 5 wire that ends where VCP-TX stood in version 4 is an end in the open, and nobody is named for it", () => {
  const u1: PlacedObject = { id: "U1", def: "arduino-nano", x: 0, y: 0, props: { ref: "U1" } }
  const stand = standingAt(u1)
  const [open, held] = [stand({ x: 2, y: 0 }), stand({ x: 2, y: -10 })]
  const saved: VersionedSchematic = { version: 5, objects: [u1, resistorAwayFrom(open, "R1", held)], wires: [{ id: "w1", a: open, b: held }], parts: {} }
  const { doc, notes, rewired } = upgraded(structuredClone(saved))
  expect(netsBy(current, doc)).toEqual(netsBy(released, saved))
  expect([notes, rewired]).toEqual([[], []])
})
