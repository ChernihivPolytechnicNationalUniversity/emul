/** @module-tag slow */
import { describe, expect, it } from "vitest"
import type { Point, Schematic } from "@/schematic/types"
import { currentCode, releasedCode, type SchematicCode } from "../lib/released/code"
import { wiringIn } from "../lib/released/topology"
import { recordedDrawings } from "../lib/upgrade-drawings"

const MOST_CORNERS_ADDED_PER_JOINED_PIN = 16
const MOST_WITH_ELEVEN_BOARDS_ON_ONE_SPOT = 24
const ELEVEN_BOARDS_ON_ONE_SPOT = "random-0237.emul"

const spot = (p: Point) => `${p.x},${p.y}`

function cornersOfNets(code: SchematicCode, doc: Schematic): Map<string, { joinedPins: number; corners: number }> {
  const { pins, view } = wiringIn(code, doc)
  const pinSpots = new Set(pins.map((p) => spot(p.at)))
  const ends = new Map<string, { net: string; dx: number; dy: number }[]>()
  for (const { id, a, b } of doc.wires)
    for (const [here, there] of [[a, b], [b, a]]) ends.set(spot(here), [...(ends.get(spot(here)) ?? []), { net: view.netOfSegment(id) ?? "", dx: there.x - here.x, dy: there.y - here.y }])
  const corners = new Map<string, number>()
  for (const [at, [one, other, ...more]] of ends) if (other && !more.length && !pinSpots.has(at) && one.dx * other.dy !== one.dy * other.dx) corners.set(one.net, (corners.get(one.net) ?? 0) + 1)
  const keysOf = new Map<string, string[]>()
  for (const { key } of pins) {
    const net = view.netOfPin(key)
    if (net !== undefined) keysOf.set(net, [...(keysOf.get(net) ?? []), key])
  }
  return new Map([...keysOf].filter(([, keys]) => keys.length > 1).map(([net, keys]) => [keys.sort().join(" "), { joinedPins: keys.length - 1, corners: corners.get(net) ?? 0 }]))
}

describe("an upgraded net", () => {
  it("turns no more than a few times oftener than the release drew it", async () => {
    const [released, current] = [await releasedCode(), await currentCode()]
    const compared: { net: string; most: number; now: number; then: number; joinedPins: number }[] = []
    for (const { name, saved } of recordedDrawings()) {
      const before = cornersOfNets(released, released.upgraded(structuredClone(saved) as never).doc)
      const most = name.endsWith(ELEVEN_BOARDS_ON_ONE_SPOT) ? MOST_WITH_ELEVEN_BOARDS_ON_ONE_SPOT : MOST_CORNERS_ADDED_PER_JOINED_PIN
      for (const [net, now] of cornersOfNets(current, current.upgraded(structuredClone(saved) as never).doc)) {
        const then = before.get(net)
        if (then) compared.push({ net: `${name}: ${net}`, most, now: now.corners, then: then.corners, joinedPins: now.joinedPins })
      }
    }
    expect(compared.length).toBeGreaterThan(8000)
    expect(compared.filter(({ now, then, joinedPins, most }) => (now - then) / joinedPins > most)).toEqual([])
  })
})
