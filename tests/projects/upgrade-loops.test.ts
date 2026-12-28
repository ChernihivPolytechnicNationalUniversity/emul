import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { GRID } from "@/schematic/geometry"
import { underFormerParts } from "@/schematic/migrate-boards"
import { upgraded } from "@/schematic/migrate"
import { pinsOf } from "@/schematic/pin-index"
import { differenceOf, isSame, netsIn, type Net } from "@/schematic/topology"
import type { PlacedObject, Point, Schematic } from "@/schematic/types"
import { inNormalForm } from "@/schematic/wire-edits"
import { loopIn, Relay, type Terminal } from "@/schematic/wires/relay"
import { seededIds, type WirePin, type WireSegment } from "@/schematic/wires/segment"
import { currentCode, RELEASED_DATA } from "../lib/released/code"

await currentCode()

const NEARBY_CELLS = 15
const saved = (file: string) => JSON.parse(readFileSync(join(RELEASED_DATA, "broken", file), "utf8")) as Schematic
const netsNow = ({ objects, wires }: Schematic) => netsIn(wires, pinsOf(objects))
const netsSaved = (doc: Schematic) => underFormerParts(doc.objects, () => netsNow(inNormalForm(doc)))
const isLoopOnOnePin = (net: Net) => net.pins.length === 1 && !net.openEnds.length && !!loopIn(net.wires)
const loopsOnOnePin = (nets: readonly Net[]) => nets.filter(isLoopOnOnePin).map((net) => net.pins[0]).sort()
const cellsMoved = (before: Schematic, after: Schematic) => {
  const now = new Map(after.objects.map((o) => [o.id, o]))
  return Math.max(...before.objects.map((o) => Math.hypot(now.get(o.id)!.x - o.x, now.get(o.id)!.y - o.y) / GRID))
}

const LCD: PlacedObject = { id: "P1", def: "lcd7-f", x: 648, y: 1104, props: { ref: "LCD1" } }
const RESISTOR: PlacedObject = { id: "P2", def: "resistor", x: 1008, y: 2256, rotation: 180, props: { ref: "R8" } }
const PIN: Point = { x: 1104, y: 2280 }
const LOOP_REACHING_THE_NEW_OUTLINE: Point[] = [PIN, { x: 1128, y: 2280 }, { x: 1128, y: 2400 }, { x: 1080, y: 2400 }, { x: 1080, y: 2160 }, { x: 1104, y: 2160 }, PIN]
const drawnThrough = (points: readonly Point[], color?: WireSegment["color"]): WireSegment[] => points.slice(1).map((b, i) => ({ id: `w${i}`, a: points[i], b, ...(color && { color }) }))
const drawing = (objects: PlacedObject[], wires: WireSegment[]) => ({ version: 5, objects, wires, parts: {} }) as Schematic

describe("a loop of wire on one pin, cut where a module grew over it, is closed again", () => {
  it.each(["loop-on-a-resistor-beside-an-lcd7-that-grew.json", "loop-on-a-diode-beside-an-lcd-1602-that-grew.json"])("%s keeps its nets, and nothing leaves its place", (file) => {
    const before = saved(file)
    const { doc, setOut, rewired } = upgraded(structuredClone(before))
    const nets = netsSaved(before)
    expect(loopsOnOnePin(nets).length, "loops under test").toBeGreaterThan(0)
    expect.soft(isSame(differenceOf(nets, netsNow(doc)))).toBe(true)
    expect.soft(loopsOnOnePin(netsNow(doc))).toEqual(loopsOnOnePin(nets))
    expect.soft([setOut, rewired]).toEqual([[], []])
    expect.soft(cellsMoved(before, doc)).toBeLessThan(NEARBY_CELLS)
  })

  it("the loop keeps its colour", () => {
    const before = drawing([LCD, RESISTOR], drawnThrough(LOOP_REACHING_THE_NEW_OUTLINE, "green"))
    const { doc, notes, setOut } = upgraded(before)
    expect(loopsOnOnePin(netsNow(doc))).toEqual(["P2:1"])
    expect(new Set(doc.wires.map((w) => w.color))).toEqual(new Set(["green"]))
    expect([notes, setOut]).toEqual([[], []])
    expect(doc.objects).toEqual(before.objects)
  })

  it("on a pin wired to another part the connection stays and nothing moves", () => {
    const other: PlacedObject = { id: "P3", def: "resistor", x: 1248, y: 2256, props: { ref: "R9" } }
    const [first] = underFormerParts([other], () => pinsOf([other]))
    const joining: WireSegment = { id: "joining", a: PIN, b: first.at, color: "blue" }
    const before = drawing([LCD, RESISTOR, other], [...drawnThrough(LOOP_REACHING_THE_NEW_OUTLINE), joining])
    expect(netsSaved(before).map((net) => [...net.pins].sort())).toEqual([["P2:1", first.key]])
    const { doc, notes, setOut, rewired } = upgraded(before)
    expect(isSame(differenceOf(netsSaved(before), netsNow(doc)))).toBe(true)
    expect([notes, setOut, rewired]).toEqual([[], [], []])
    expect(doc.objects).toEqual(before.objects)
  })

  it("a loop with no free spot to be closed in stays open, and is told apart from the one that was saved", () => {
    const pin: WirePin = { key: "P2:1", at: PIN, socket: false } as WirePin
    const wires = drawnThrough(LOOP_REACHING_THE_NEW_OUTLINE)
    const terminals: Terminal[] = [
      { key: "loop", at: { x: 1128, y: 2280 }, holding: "loop", colour: undefined },
      { key: pin.key, at: PIN, holding: "solid", colour: undefined },
    ]
    const isUnderTheModule = (p: Point) => p.y !== PIN.y
    const relaid = new Relay([{ wires, terminals, cameBy: null }], {
      pins: [pin],
      strays: [],
      covers: [{ box: { x: 0, y: 0, w: 4800, h: 4800 }, price: 120 }],
      newlyOverASocket: () => false,
      newlyCovered: isUnderTheModule,
      allowance: 1_000_000,
      newId: seededIds(["closed"], new Set()),
    }).run()
    expect(relaid.wires.length, "what is left of the wire").toBeGreaterThan(0)
    expect(loopIn(relaid.wires)).toBeNull()
    expect(isSame(differenceOf(netsIn(wires, [pin]), netsIn(relaid.wires, [pin])))).toBe(false)
  })
})
