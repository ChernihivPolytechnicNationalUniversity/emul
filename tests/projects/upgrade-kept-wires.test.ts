/** @module-tag slow */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { Point, Schematic } from "@/schematic/types"
import type { WireSegment } from "@/schematic/wires/segment"
import { currentCode, releasedCode, type SchematicCode } from "../lib/released/code"
import { wiringIn } from "../lib/released/topology"
import { generatedDrawings, recordedDrawings } from "../lib/upgrade-drawings"

const STEP = 12
const BESIDE_AN_LCD = join(import.meta.dirname, "..", "data", "released", "broken", "wire-of-one-lcd-beside-another-that-grew.json")

const RAN_OVER_ANOTHER = "ran over another net's wire or pin"

function groupedBy<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item])
  return groups
}

const spot = (p: Point) => `${p.x},${p.y}`
const isSlanted = ({ a, b }: WireSegment) => a.x !== b.x && a.y !== b.y && Math.abs(a.x - b.x) !== Math.abs(a.y - b.y)

function pointsOf({ a, b }: WireSegment): Point[] {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / STEP))
  return Array.from({ length: steps + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }))
}

const piecesOf = (wires: readonly WireSegment[]) =>
  new Set(wires.flatMap((w) => pointsOf(w).slice(1).map((p, i) => [spot(pointsOf(w)[i]), spot(p)].sort().join(" "))))

function crossedParts(code: SchematicCode, doc: Schematic): string[] {
  const { pins, view } = wiringIn(code, doc)
  const joined = new Set(pins.map((p) => `${p.key.slice(0, p.key.indexOf(":"))} ${view.netOfPin(p.key)}`))
  return code.withLibrary(doc.library, () => code.bodiesOf(doc.objects).filter((body) => doc.wires.some((w) => !joined.has(`${body.object.id} ${view.netOfSegment(w.id)}`) && code.runsThrough(w, body))).map((body) => body.object.id))
}

const crossProduct = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
const isInside = (corners: readonly Point[], p: Point) => {
  const sides = corners.map((a, i) => crossProduct(a, corners[(i + 1) % corners.length], p))
  return sides.every((side) => side > 1) || sides.every((side) => side < -1)
}
const isOnLead = ([a, b]: readonly [Point, Point], p: Point) => Math.abs(crossProduct(a, b, p)) < 1 && spot(a) !== spot(p) && (p.x - a.x) * (p.x - b.x) + (p.y - a.y) * (p.y - b.y) <= 0

function partsOver(code: SchematicCode, doc: Schematic) {
  const bodies = code.withLibrary(doc.library, () => code.bodiesOf(doc.objects))
  return (p: Point) => new Set(bodies.filter((body) => body.contour.some((corners) => isInside(corners, p)) || body.leads.some((lead) => isOnLead(lead as [Point, Point], p))).map((body) => body.object.id))
}

describe("a wire of an upgraded drawing", () => {
  it("is laid again beside one display when another display grows over it", async () => {
    const saved = JSON.parse(readFileSync(BESIDE_AN_LCD, "utf8")) as Schematic
    const [released, current] = [await releasedCode(), await currentCode()]
    expect(crossedParts(released, released.upgraded(structuredClone(saved) as never).doc)).toEqual([])
    expect(crossedParts(current, current.upgraded(structuredClone(saved) as never).doc)).toEqual([])
  })

  it("is drawn exactly as it was between pins that stayed, unless a part grew over it", async () => {
    const [released, current] = [await releasedCode(), await currentCode()]
    let compared = 0
    const drawings = [...recordedDrawings(), ...generatedDrawings(released, 42000, 100, "module whose pins move"), ...generatedDrawings(released, 760000, 100)]
    const upgradedInPlace = drawings.map(({ name, saved }) => ({ name, before: released.upgraded(structuredClone(saved) as never).doc, ...current.upgraded(structuredClone(saved) as never) }))
      .filter(({ notes }) => !notes.some((note) => note.includes(RAN_OVER_ANOTHER)))
    expect(upgradedInPlace.length, "drawings with no wire laid again").toBeGreaterThan(drawings.length / 2)
    for (const { name, before, doc: after } of upgradedInPlace) {
      const { pins, view } = wiringIn(released, before)
      const pinsNow = wiringIn(current, after).pins
      const standsAt = new Map(pinsNow.map((p) => [p.key, spot(p.at)]))
      const pinsAt = new Map([...groupedBy(pinsNow, (p) => spot(p.at))].map(([at, there]) => [at, there.map((p) => p.key)]))
      const drawn = piecesOf(after.wires)
      const nets = groupedBy(before.wires, (w) => view.netOfSegment(w.id))
      const moved = new Set(pins.filter((p) => standsAt.get(p.key) !== spot(p.at)).map((p) => view.netOfPin(p.key)))
      const joined = new Set(pins.map((p) => view.netOfPin(p.key)))
      const wasOver = partsOver(released, before)
      const over = partsOver(current, after)
      const isNewlyCovered = (p: Point) => [...over(p)].some((id) => !wasOver(p).has(id))
      const isUnderAnotherPin = (net: string | undefined, p: Point) => (pinsAt.get(spot(p)) ?? []).some((key) => view.netOfPin(key) !== net)
      const untouched = [...nets].filter(([net, wires]) => joined.has(net) && !moved.has(net) && !wires.some(isSlanted) && !wires.flatMap(pointsOf).some((p) => isNewlyCovered(p) || isUnderAnotherPin(net, p)))
      compared += untouched.length
      for (const [net, wires] of untouched) {
        expect.soft([...piecesOf(wires)].filter((piece) => !drawn.has(piece)), `${name}: ${net}`).toEqual([])
      }
    }
    expect(compared).toBeGreaterThan(1000)
  })
})
