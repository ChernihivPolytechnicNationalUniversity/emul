import { describe, expect, it } from "vitest"
import { runsOf } from "@/schematic/circuit"
import { GRID, toPath, type Point } from "@/schematic/geometry"
import type { PlacedObject } from "@/schematic/types"
import { pinsOf } from "@/schematic/wire-edits"
import { runPath, turnsAtPins } from "@/schematic/wire-look"
import type { WireSegment } from "@/schematic/wires/segment"
import { part, pinAt, resistor } from "../lib/wire-bench"

const c = (v: number) => v * GRID
const seg = (id: string, a: Point, b: Point): WireSegment => ({ id, a, b })
const LEAD = 0.3 * GRID

function look(objects: PlacedObject[], wires: WireSegment[]) {
  const pins = pinsOf(objects)
  return turnsAtPins(runsOf(wires, pins), pins)
}

describe("the look of a wire", () => {
  describe("turning at a pin", () => {
    it("is rounded over the lead's last 0.3 cell, on a turned part too", () => {
      const r = resistor("R1", 0, 0)
      const p = pinAt(r, "2")
      const { leads } = look([r], [seg("w", p, { x: p.x, y: p.y + c(3) })])
      const lead = leads.get("w")
      const end = lead?.start ?? lead?.end
      expect.soft(end, "a lead at the pin").toEqual({ x: p.x - LEAD, y: p.y })

      const standing = resistor("R1", 0, 0, 90)
      const top = [pinAt(standing, "1"), pinAt(standing, "2")].sort((a, b) => a.y - b.y)[0]
      const turned = look([standing], [seg("w", top, { x: top.x + c(3), y: top.y })])
      expect.soft(turned.leads.get("w")?.start ?? turned.leads.get("w")?.end, "0.3 cell down the lead").toEqual({ x: top.x, y: top.y + LEAD })
    })

    it("is not drawn for a wire going straight out, nor under a dot", () => {
      const r = resistor("R1", 0, 0)
      const p = pinAt(r, "2")
      expect.soft(look([r], [seg("w", p, { x: p.x + c(3), y: p.y })]).leads.size, "straight out").toBe(0)
      const branched = look([r], [seg("a", p, { x: p.x, y: p.y + c(3) }), seg("b", p, { x: p.x, y: p.y - c(3) })])
      expect.soft(branched.leads.size, "a dot on the pin").toBe(0)
    })

    it("is one corner for two pins butted at a right angle, none head to head", () => {
      const a = resistor("A", 0, 0)
      const pa = pinAt(a, "2")
      const probe = resistor("B", 0, 0, 90)
      const top = [pinAt(probe, "1"), pinAt(probe, "2")].sort((x, y) => x.y - y.y)[0]
      const b: PlacedObject = { ...probe, x: probe.x + pa.x - top.x, y: probe.y + pa.y - top.y }
      const { corners } = look([a, b], [])
      expect.soft(corners.length, "one corner").toBe(1)
      expect.soft(corners[0]?.at, "at the pins").toEqual(pa)
      const facing = resistor("C", 0, 0)
      const c1 = pinAt(facing, "1")
      const head: PlacedObject = { ...facing, x: facing.x + pa.x - c1.x, y: facing.y + pa.y - c1.y }
      expect.soft(look([a, head], []).corners, "head to head").toEqual([])
    })

    it("takes R·tan(22.5°) of the lead for a turn of 45° at a diagonal pin", () => {
      const a = resistor("A", 0, 0, 45)
      const probe = resistor("B", 0, 0, 135)
      const pa = pinAt(a, "2")
      const pb = pinAt(probe, "2")
      const b: PlacedObject = { ...probe, x: probe.x + pa.x - pb.x, y: probe.y + pa.y - pb.y }
      const butted = look([a, b], [])
      expect.soft(butted.corners.length, "one corner where the two leads meet").toBe(1)
      const out = pinsOf([a]).find((p) => p.key.endsWith(":2"))!.out!
      const wired = look([a], [seg("w", pa, { x: pa.x + c(3), y: pa.y })])
      const lead = wired.leads.get("w")
      const end = lead?.start ?? lead?.end
      const share = LEAD * Math.tan(Math.PI / 8)
      expect.soft(end?.x, "a straight wire off a diagonal pin turns 45° on the lead: x").toBeNear(pa.x - out.x * share, 1e-9)
      expect.soft(end?.y, "… y").toBeNear(pa.y - out.y * share, 1e-9)
      const along = look([a], [seg("w", pa, { x: pa.x + Math.sign(out.x) * c(3), y: pa.y + Math.sign(out.y) * c(3) })])
      expect.soft(along.leads.size, "a wire leaving straight along the diagonal lead does not turn there").toBe(0)
    })

    it("comes out the same whatever order the pins are found in", () => {
      const a = resistor("A", 0, 0)
      const probe = resistor("C", 0, 0, 90)
      const meet = pinAt(a, "2")
      const top = [pinAt(probe, "1"), pinAt(probe, "2")].sort((p, q) => p.y - q.y)[0]
      const c2: PlacedObject = { ...probe, x: probe.x + meet.x - top.x, y: probe.y + meet.y - top.y }
      const pins = pinsOf([a, c2])
      const forward = turnsAtPins([], pins).corners
      const backward = turnsAtPins([], [...pins].reverse()).corners
      expect.soft(forward.length, "one corner").toBe(1)
      expect.soft(backward, "the same corner either way").toEqual(forward)
      expect.soft(forward[0]?.a.y, "A's lead first: it runs along A, level with the pin").toBe(meet.y)
    })

    it("is not drawn at a board's socket, which has no lead", () => {
      const board: PlacedObject = part("U1", "nucleo-f429zi", 0, 0)
      const socket = pinsOf([board]).find((p) => p.key === "U1:CN8-5")!
      const sideways = { x: socket.out!.y, y: socket.out!.x }
      const away = { x: socket.at.x + sideways.x * c(3), y: socket.at.y + sideways.y * c(3) }
      expect.soft(look([board], [seg("w", socket.at, away)]).leads.size, "no lead at the socket").toBe(0)
      const probe = resistor("R1", 0, 0, socket.out!.x ? 90 : undefined)
      const facing = [pinAt(probe, "1"), pinAt(probe, "2")]
      const r1: PlacedObject = { ...probe, x: probe.x + socket.at.x - facing[0].x, y: probe.y + socket.at.y - facing[0].y }
      const butted = look([board, r1], [])
      const lead = pinsOf([r1]).find((p) => p.key === "R1:1")!.out!
      expect.soft(Math.abs(lead.x * socket.out!.x + lead.y * socket.out!.y), "the resistor's pin meets the socket at a right angle").toBe(0)
      expect.soft(butted.corners, "no corner at the socket").toEqual([])
    })
  })

  it("starts on the lead, bends through the pin and runs on along the wire", () => {
    const path = runPath([{ x: 0, y: 0 }, { x: 0, y: 48 }], 6, { start: { x: -7.2, y: 0 } })
    expect.soft(path.startsWith("M-7.2 0 Q0 0 0 6"), path).toBe(true)
    expect.soft(path.endsWith("48"), path).toBe(true)
    expect.soft(runPath([{ x: 0, y: 0 }, { x: 0, y: 48 }], 6), "no leads: the plain polyline").toBe("M0 0 L0 48")
  })

  it("rounds a corner, clamps the radius to a short leg, and leaves a straight joint alone", () => {
    const square: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]
    const d = toPath(square, 10)
    expect.soft(d.includes("Q"), "a corner becomes a quadratic").toBe(true)
    expect.soft(d.startsWith("M0 0"), "starts where the polyline starts").toBe(true)
    expect.soft(d.endsWith("L100 100"), "ends where the polyline ends").toBe(true)
    const collinear: Point[] = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
    ]
    expect.soft(toPath(collinear, 10).includes("Q"), "a straight-through point is not rounded").toBe(false)
    const tiny: Point[] = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 40 },
    ]
    expect.soft(toPath(tiny, 10).includes("L2 0"), "the radius is clamped to the short leg").toBe(true)
  })
})
