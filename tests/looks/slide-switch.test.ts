import { partTier, tiers } from "@/schematic/detail"
import { describe, expect, it } from "vitest"
import { open746ic } from "@/schematic/components/open746i-c"
import type { BoardLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"
import { slideCases, minTargetPx, slideContact, slideFollow, slideHeld, slideKey, slideNearest, slideOffset, slidePins, slidePress, slideShapes, slideVertical, type SlideCase } from "@/schematic/slide-switch"
import { switchClosed, positionCount, stateAt, switchPosition } from "@/schematic/switch-position"
import type { ComponentDef, PartState } from "@/schematic/types"

const stops = (part: SlideCase) => Array.from({ length: part.positions }, (_, i) => i)

describe("SlideSwitch", () => {
  for (const [id, name, width, height, leads, gaps, angle, initial] of [
    ["S2", "DPDT", 9, 3.6, 6, [2.5, 2.5], 270, 0], ["BOOT", "DPDT", 9, 3.6, 6, [2.5, 2.5], 0, 1], ["SW1", "DP3T", 13, 3.6, 8, [2, 4, 2], 270, 2],
  ] as const) {
    it(`Open746I-C ${id} has the case, terminals and full travel of its C&K JS equivalent`, () => {
      const part = open746ic.parts!.find(p => p.id === id)!
      if (part.type !== "switch" || !part.throws) throw new Error(id)
      const spec = slideCases[name]
      expect.soft(switchPosition(part.initial ?? {}, positionCount(part)), "starting position").toBe(initial)
      expect.soft(spec, `${id} ${name} ${width}`).toEqual({ width, height, positions: gaps.length })
      expect.soft(slidePins(spec.positions), `${id} ${name} ${width}`).toBe(leads)
      expect.soft(angle === 270 ? part.throws.on.y < part.throws.off.y : part.throws.on.x > part.throws.off.x, `${id} ${name} ${width}`).toBe(true)
      const travel = stops(spec).map(at => slideOffset(spec, at))
      for (let i = 2; i < travel.length; i++) expect.soft(travel[i] - travel[i - 1], "even steps").toBeCloseTo(travel[1] - travel[0], 9)
      const { body: [, track], grip: [grip] } = slideShapes(spec, "simple")
      for (const at of [travel[0], travel.at(-1)!]) {
        const gap = track.width / 2 - Math.abs(at) - grip.width / 2
        expect.soft(gap, "gap left at the end of the track").toBeGreaterThan(0)
        expect.soft(gap, "gap left at the end of the track").toBeLessThanOrEqual(.2 + 1e-9)
      }
      expect.soft(travel[0], `${id} ${name} ${width}`).toBeCloseTo(-travel.at(-1)!, 9)
      for (const tier of tiers) {
        const { body, grip } = slideShapes(spec, tier)
        const rows = body.filter(s => s.role === "lead")
        expect.soft(rows, `${id} ${name} ${width}`).toHaveLength(tier === "full" ? leads : 0)
        for (const side of [-1, 1]) {
          const x = rows.filter(s => Math.sign(s.y) === side).map(s => s.x)
          expect.soft(x.slice(1).map((at, i) => Math.round((at - x[i]) * 1e6) / 1e6), "terminal gaps").toEqual(tier === "full" ? gaps : [])
        }
        expect.soft(grip.filter(s => s.role === "rib"), `${id} ${name} ${width}`).toHaveLength(tier === "full" ? 3 : 0)
        expect.soft(grip[0].role, `${id} ${name} ${width}`).toBe("grip")
        const bounds = [...body, ...grip.flatMap(s => travel.map(dx => ({ ...s, x: s.x + dx })))]
        for (const r of bounds) {
          expect.soft(Math.abs(r.x) + r.width / 2, `${id} ${name} ${width}`).toBeLessThanOrEqual(width / 2)
          expect.soft(Math.abs(r.y) + r.height / 2, `${id} ${name} ${width}`).toBeLessThanOrEqual(height / 2 + 1e-9)
        }
      }
    })
  }

  it("keeps the grip on its track in a custom case of any width", () => {
    for (const width of [.3, 2, 5, 9, 13, 60]) for (const positions of [2, 3] as const) {
      const part = { width, height: 3.6, positions }
      const { body, grip } = slideShapes(part, "simple")
      const track = body.find(s => s.role === "track")!
      expect.soft(slideOffset(part, positions - 1) + grip[0].width / 2, width + " mm").toBeLessThanOrEqual(track.width / 2 + 1e-9)
      expect.soft(slideOffset(part, positions - 1), `${width} ${positions}`).toBeGreaterThan(slideOffset(part, 0))
    }
  })

  it("keeps the studio switch detail thresholds and rejects invented packages", () => {
    expect([4.9, 5, 9.99, 10].map(px => partTier("SlideSwitch",px))).toEqual(["silhouette", "simple", "simple", "full"])
    for (const patch of [{ positions: 1 }, { positions: 4 }, { width: NaN }, { height: 0 }]) {
      expect(() => slideShapes({ ...slideCases.DPDT, ...patch } as SlideCase, "full")).toThrow(/positive dimensions and two or three positions/)
    }
  })
})

describe("a press on the case", () => {
  const wide = { hitWidth: 13, pxPerMm: 10, heading: 1 } as const

  it("offers three equal zones over the whole hit width, and the zone the grip is in holds it", () => {
    for (const hitWidth of [13, 20]) for (const from of [0, 1, 2]) for (let i = 0; i < 300; i++) {
      const x = ((i + .5) / 300 - .5) * hitWidth
      expect.soft(slidePress(slideCases.DP3T, from, x, { ...wide, hitWidth }), `${x} of ${hitWidth}`).toBe(Math.floor(i / 100))
    }
  })

  it("changes a two-position switch over anywhere", () => {
    for (const pxPerMm of [1, 10]) for (const from of [0, 1]) for (let x = -4.5; x <= 4.5; x += .5)
      expect.soft(slidePress(slideCases.DPDT, from, x, { hitWidth: 9, pxPerMm, heading: 1 }), `${pxPerMm} ${from} ${x}`).toBe(1 - from)
  })

  it("steps towards the pressed side once a zone is under 24 pixels, and turns at the ends on the grip", () => {
    const limit = minTargetPx * 3 / 13
    expect.soft(slidePress(slideCases.DP3T, 0, 6, { ...wide, pxPerMm: limit + 1e-9 })).toBe(2)
    const small = { hitWidth: 13, pxPerMm: limit - 1e-6 }
    const at = (from: number, x: number, heading: 1 | -1 = 1) => slidePress(slideCases.DP3T, from, x, { ...small, heading })
    expect.soft([at(0, 6), at(1, 6), at(2, 6)]).toEqual([1, 2, 2])
    expect.soft([at(2, -6), at(1, -6), at(0, -6)]).toEqual([1, 0, 0])
    expect.soft([at(0, -2, 1), at(1, 0, 1), at(2, 2, 1), at(1, 0, -1), at(0, -2, -1)]).toEqual([1, 2, 1, 0, 1])
  })
})

describe("a held grip", () => {
  it("stops at the ends and falls to the nearest position", () => {
    for (const part of Object.values(slideCases)) {
      const end = slideOffset(part, part.positions - 1)
      expect.soft([slideHeld(part, 99), slideHeld(part, -99), slideHeld(part, .3)]).toEqual([end, -end, .3])
      for (const at of stops(part)) for (const off of [-.9, 0, .9]) expect.soft(slideNearest(part, slideOffset(part, at) + off), `${at} ${off}`).toBe(at)
    }
  })

  it("follows the pointer exactly until a step is under 12 pixels, then keeps 12 pixels per step", () => {
    for (const part of Object.values(slideCases)) {
      const step = slideOffset(part, 1) - slideOffset(part, 0), limit = 12 / step
      for (const times of [1.001, 2, 6]) expect.soft(slideFollow(part, limit * times), `${times}`).toBe(1)
      for (const times of [.1, .7, .99]) expect.soft(12 / (limit * times) * slideFollow(part, limit * times), times + " of the limit").toBeCloseTo(step, 9)
    }
  })

  it("changes contact once per crossing however the hand trembles on the boundary", () => {
    const step = slideOffset(slideCases.DP3T, 2)
    const run = (path: number[]) => {
      let contact = 0
      const seen: number[] = []
      for (const x of path) {
        const next = slideContact(slideCases.DP3T, contact, x * step / 2)
        if (next !== contact) seen.push(contact = next)
      }
      return seen
    }
    const sweep = Array.from({ length: 401 }, (_, i) => -2 + i / 100)
    expect.soft(run(sweep)).toEqual([1, 2])
    expect.soft(run([...sweep, ...sweep.toReversed()])).toEqual([1, 2, 1, 0])
    expect.soft(run(Array.from({ length: 200 }, (_, i) => -1 + (i % 2 ? .2 : -.2))), "tremor").toEqual([])
    expect.soft(run([-2, -.7, ...Array.from({ length: 200 }, (_, i) => -1 + (i % 2 ? .2 : -.2))]), "tremor after crossing").toEqual([1])
  })
})

describe("the keyboard", () => {
  const directions = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as const

  it("moves the grip where the arrow points in every rotation, mirrored or not", () => {
    const presses = [0, 45, 90, 135, 180, 225, 270, 315].flatMap(angle => [false, true].flatMap(mirror => Object.entries(directions).map(([key, [x, y]]) => {
      const turn = angle * Math.PI / 180, side = mirror ? -1 : 1
      return { key, angle, mirror, along: side * (x * Math.cos(turn) + y * Math.sin(turn)) }
    }))).filter(({ along }) => Math.abs(along) > 1e-9)
    expect(presses, "two arrows across the axis at a right angle, four on a diagonal").toHaveLength(4 * 2 * 2 + 4 * 2 * 4)
    for (const { key, angle, mirror, along } of presses) expect.soft(slideKey(key, 1, 3, angle, mirror), `${key} at ${angle} ${mirror}`).toBe(1 + Math.sign(along))
  })

  it("follows the slider pattern across the axis, stops at the ends and leaves other keys alone", () => {
    expect.soft([slideKey("ArrowUp", 1, 3, 0), slideKey("ArrowDown", 1, 3, 0)]).toEqual([2, 0])
    expect.soft([slideKey("ArrowRight", 1, 3, 270), slideKey("ArrowLeft", 1, 3, 270)]).toEqual([2, 0])
    expect.soft([slideKey("ArrowRight", 2, 3, 0), slideKey("ArrowLeft", 0, 3, 0)]).toEqual([2, 0])
    expect.soft([slideKey("Home", 2, 3, 0), slideKey("End", 0, 3, 0), slideKey("End", 0, 2, 0)]).toEqual([0, 2, 1])
    for (const key of ["a", "Tab", "Escape", "toString"]) expect.soft(slideKey(key, 1, 3, 0), key).toBeUndefined()
  })

  it("names the axis as it lies on the screen", () => {
    expect([0, 90, 180, 270, 360, -90].map(slideVertical)).toEqual([false, true, false, true, false, true])
  })
})

describe("position and state", () => {
  it("writes and reads every position, and a saved on or off keeps its end", () => {
    for (const count of [2, 3]) {
      for (let at = 0; at < count; at++) expect.soft(switchPosition(stateAt(at, count), count), `${count} ${at}`).toBe(at)
      expect.soft([{ on: true }, { on: false }, {}].map(state => switchPosition(state, count)), `${count}`).toEqual([count - 1, 0, 0])
    }
    expect.soft(switchPosition({ on: true, position: 1 }, 3), "a position outranks an older on").toBe(1)
    for (const position of [-1, 3, .5, NaN]) expect.soft(switchPosition({ on: true, position }, 3), "damaged " + position).toBe(2)
  })

  const mismatched = (source: ComponentDef, id: string, positions: number) => {
    const part = source.parts.find(p => p.id === id)
    return part?.type !== "switch" || positionCount(part) !== positions
  }
  const closedAt = (source: ComponentDef, id: string, state: PartState) =>
    source.model!.filter(e => e.kind === "SW" && e.part === id && switchClosed(e.closed, state)).length

  it("gives every placed switch as many positions as its package, and closes exactly one path in each", () => {
    const placed = Object.values<BoardLayout>(layouts).flatMap(layout => layout.models.flatMap(model => layout.parts.filter(p => p.kind === "SlideSwitch").map(p => ({ p, source: sourceFor(model) }))))
    expect(placed).toHaveLength(3)
    for (const { p, source } of placed) {
      const { positions } = slideCases[p.package]
      expect.soft(mismatched(source, p.bind, positions), p.ref).toBe(false)
      for (let at = 0; at < positions; at++) expect.soft(closedAt(source, p.bind, stateAt(at, positions)), `${p.ref} at ${at}`).toBe(1)
    }
  })

  it("refuses a third position without a contact, and a package with another number of positions", () => {
    const half: ComponentDef = { ...open746ic, model: open746ic.model!.filter(e => !(e.kind === "SW" && e.part === "SW1" && typeof e.closed === "object" && e.closed.at === 1)) }
    expect(closedAt(half, "SW1", stateAt(1, 3))).toBe(0)
    expect(mismatched(open746ic, "SW1", 2)).toBe(true)
    expect(mismatched(open746ic, "S2", 3)).toBe(true)
  })

  it("leads U5VIN to nothing but SW1", () => {
    const users = open746ic.model!.filter(e => JSON.stringify(e).includes('"$u5vin"'))
    expect(users).toEqual([{ kind: "SW", a: "$u5vin", b: "$5v", part: "SW1", closed: { at: 1, of: 3 } }])
  })
})
