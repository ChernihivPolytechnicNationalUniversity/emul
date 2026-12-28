import { describe, expect, it } from "vitest"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { bodyCentre, GRID, objectPins, orientationOf, type Point } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import type { WireSegment } from "@/schematic/wires/segment"
import { cutTurnedLeads, paintMarks } from "@/components/field/field-paint"
import { PinTurnLayer, WireLayer } from "@/components/field/WireLayer"
import { toPartFrame } from "@/components/field/part-frame"
import { turnedLeads } from "@/components/field/wire-paths"
import { WireFlow } from "@/components/field/wire-flow"
import { marksBesideTheBand, wireMarks } from "@/components/field/wire-marks"
import { casingTrim, dotRadius, WIRE_PX } from "@/components/field/wire-style"
import { bandMarks, bandRuns, type BandPiece } from "@/components/field/rubber-band-layer"
import { wireCasingPath } from "@/components/field/wire-paths"
import { WireSheet } from "@/schematic/wires/sheet"
import { PIN_MARK_CELLS } from "@/components/field/symbol-raster"
import { at, resistor, wiringFor } from "../lib/wire-bench"

const c = (v: number) => v * GRID
const pinAt = (o: PlacedObject, pin: string) => objectPins(o, GRID).find((p) => p.pin.id === pin)!.point
const seg = (id: string, a: Point, b: Point): WireSegment => ({ id, a, b })

function threeButted(): Schematic {
  const a = resistor("A", 0, 0)
  const b = resistor("B", 4, 0)
  const meet = pinAt(a, "2")
  const probe = resistor("C", 0, 0, 90)
  const top = [pinAt(probe, "1"), pinAt(probe, "2")].sort((p, q) => q.y - p.y)[0]
  const cpart: PlacedObject = { ...probe, x: probe.x + meet.x - top.x, y: probe.y + meet.y - top.y }
  return { objects: [a, b, cpart], wires: [], parts: {} }
}

function turnAtPin(): { doc: Schematic; pin: Point } {
  const upright = resistor("R3", 0, 0, 90)
  const pin = [pinAt(upright, "1"), pinAt(upright, "2")].sort((p, q) => q.y - p.y)[0]
  const lying = resistor("R4", 0, 0)
  const r4: PlacedObject = { ...lying, x: lying.x + pin.x + c(4) - pinAt(lying, "1").x, y: lying.y + pin.y - pinAt(lying, "1").y }
  return { doc: { objects: [upright, r4], wires: [seg("turn", pin, pinAt(r4, "1"))], parts: {} }, pin }
}

function cornerOfPins(): { doc: Schematic; at: Point } {
  const a = resistor("A", 0, 0)
  const at = pinAt(a, "2")
  const probe = resistor("C", 0, 0, 90)
  const top = [pinAt(probe, "1"), pinAt(probe, "2")].sort((p, q) => p.y - q.y)[0]
  return { doc: { objects: [a, { ...probe, x: probe.x + at.x - top.x, y: probe.y + at.y - top.y }], wires: [], parts: {} }, at }
}

function tee(): Schematic {
  const r1 = resistor("R1", 0, 0)
  const r2 = resistor("R2", 12, 0)
  const a = pinAt(r1, "2")
  const b = pinAt(r2, "1")
  const mid = { x: (a.x + b.x) / 2, y: a.y }
  return { objects: [r1, r2], wires: [seg("left", a, mid), seg("right", mid, b), seg("stub", mid, { x: mid.x, y: mid.y + c(3) })], parts: {} }
}

const colorOf = () => "black" as const

function layer(doc: Schematic, scale = 1) {
  const w = wiringFor(doc)
  const html = renderToStaticMarkup(
    React.createElement(React.Fragment, null, React.createElement(PinTurnLayer, { corners: w.corners, scale, grid: GRID }), React.createElement(WireLayer, {
      routes: w.routes,
      grid: GRID,
      scale,
      selected: new Set<string>(),
      hoveredNet: null,
      colorOf,
      netOfWire: (id: string) => w.nets.netOfWire(id),
      dots: w.dots,
      dangling: w.dangling,
      corners: w.corners,
      flow: new WireFlow(),
      onWirePointerDown: () => {},
      onWirePointerEnter: () => {},
      onWirePointerLeave: () => {},
    })),
  )
  return { w, html }
}

const p = (x: number, y: number): Point => ({ x: c(x), y: c(y) })
const piece = (a: Point, b: Point): BandPiece => ({ a, b, color: "red" })
const keys = (marks: readonly { at: Point }[]) => marks.map(({ at }) => `${at.x / GRID},${at.y / GRID}`).sort()
const trim = casingTrim(GRID)
const endsOf = (d: string) => {
  const n = d.match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number)
  return [`${n[0]},${n[1]}`, `${n[n.length - 2]},${n[n.length - 1]}`].sort().join(" ")
}
const casingEnds = (pieces: readonly BandPiece[], sheet = WireSheet.of([], [])) => bandRuns(pieces, sheet, new Set(), new Map()).map((run) => endsOf(wireCasingPath(run, GRID))).sort()
const xy = (x: number, y: number) => `${x},${y}`

describe("marks on wires", () => {
  describe("on the field and in the export", () => {
    it("are a dot in the symbols' ink where three pins meet without a wire", () => {
      const { w, html } = layer(threeButted())
      expect.soft(w.dots.length, "the graph's dot").toBe(1)
      expect.soft((html.match(/data-junction=/g) ?? []).length, "drawn").toBe(1)
      expect.soft(html.includes("fill-foreground"), "in ink").toBe(true)
      const marks = wireMarks(w.routes, w.dots, w.dangling, w.corners, colorOf, true)
      expect.soft(marks.dots.map((d) => d.color), "a dot with no wire has no wire colour").toEqual([null])
      expect.soft(wireMarks(w.routes, w.dots, w.dangling, w.corners, colorOf, false).dots, "the lifted layer draws only its own wires' marks").toEqual([])
    })

    it("are a dot at a T and an open mark at a free end", () => {
      const { w, html } = layer(tee())
      expect.soft((html.match(/data-junction=/g) ?? []).length, "the T").toBe(1)
      expect.soft((html.match(/data-dangling=/g) ?? []).length, "the stub's end").toBe(1)
      expect.soft(w.dangling.length, "one open end").toBe(1)
    })

    it("are painted alike on the canvas: dots, open ends, corners and turned leads", () => {
      const calls: string[] = []
      const context = new Proxy(
        {},
        {
          get: (_, name: string) => (name === "setTransform" || name === "save" || name === "restore" ? () => {} : (...args: unknown[]) => calls.push(`${name}:${args.length}`)),
          set: () => true,
        },
      ) as unknown as CanvasRenderingContext2D
      const realPath = (globalThis as { Path2D?: unknown }).Path2D
      ;(globalThis as { Path2D?: unknown }).Path2D = class {
        d: string
        constructor(d: string) {
          this.d = d
        }
      }
      try {
        const doc = tee()
        const w = wiringFor(doc)
        const butted = wiringOf(new WireGraph(), threeButted())
        const marks = wireMarks(w.routes, [...w.dots, ...butted.dots], w.dangling, [{ at: { x: 0, y: 0 }, a: { x: -7, y: 0 }, b: { x: 0, y: 7 } }], colorOf, true)
        paintMarks(context, w.routes, marks, { radius: 6, screenPx: (px) => px, pixels: 1, device: 1, grid: GRID, casing: "#fff", ink: "#000", colorFor: () => "#111", colorOf })
      } finally {
        ;(globalThis as { Path2D?: unknown }).Path2D = realPath
      }
      const count = (name: string) => calls.filter((call) => call.startsWith(`${name}:`)).length
      expect.soft(count("arc"), "two dots and one open end, no white ring round a dot").toBe(3)
      expect.soft(count("quadraticCurveTo"), "the corner").toBe(1)
      expect.soft(count("fill"), "every dot and the open end").toBe(3)
    })

    it("cut a lead turned at its pin out of the part, a stroke past the pin", () => {
      const { doc, pin } = turnAtPin()
      const w = wiringFor(doc)
      const lead = w.routes[0].leads?.start ?? w.routes[0].leads?.end
      expect.soft(lead, "the wire turns at the pin").toBeDefined()
      const cuts = turnedLeads(w.routes, w.corners)
      expect.soft(cuts.length, "one turned lead").toBe(1)
      const cut = cuts[0]
      expect.soft(Math.hypot(cut.to.x - cut.pin.x, cut.to.y - cut.pin.y), "past the pin by a whole stroke, the lead's round cap and a margin").toBeCloseTo(WIRE_PX, 9)
      expect.soft(Math.hypot(cut.to.x - lead!.x, cut.to.y - lead!.y), "on the lead's line, beyond the pin").toBeCloseTo(Math.hypot(pin.x - lead!.x, pin.y - lead!.y) + WIRE_PX, 9)
      for (const rotation of [0, 45, 90, 135, 180, 270] as const)
        for (const mirror of [false, true]) {
          const object: PlacedObject = { ...resistor("R9", 3, 2), rotation, mirror }
          const def = getDef(object.def)!
          const toLocal = toPartFrame(object, def, GRID)
          const orientation = orientationOf(object)
          const centre = bodyCentre(def, orientation)
          const middle = { x: object.x + centre.x * GRID, y: object.y + centre.y * GRID }
          const turn = (orientation.rotation * Math.PI) / 180
          const onField = (q: Point) => {
            const dx = (orientation.mirror ? -1 : 1) * (q.x - (def.width * GRID) / 2)
            const dy = q.y - (def.height * GRID) / 2
            return { x: middle.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: middle.y + dx * Math.sin(turn) + dy * Math.cos(turn) }
          }
          for (const end of objectPins(object, GRID).map((p) => p.point)) {
            const back = onField(toLocal(end))
            expect.soft(Math.hypot(back.x - end.x, back.y - end.y), `a pin of a resistor at ${rotation}${mirror ? "m" : ""}: the cut drawn in the part's own frame lands on the field where the symbol's CSS turn puts it`).toBeLessThan(1e-9)
          }
        }
    })

    it("cut a turned lead and its pin's square out of the symbols on the canvas", () => {
      const strokes: { style: string; points: Point[] }[] = []
      const squares: { style: string; x: number; y: number; w: number; h: number }[] = []
      let points: Point[] = []
      const context = {
        strokeStyle: "",
        fillStyle: "",
        lineCap: "",
        lineWidth: 0,
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        save: () => {},
        restore: () => {},
        beginPath: () => {
          points = []
        },
        moveTo: (x: number, y: number) => points.push({ x, y }),
        lineTo: (x: number, y: number) => points.push({ x, y }),
        stroke: (path?: unknown) => strokes.push({ style: context.globalCompositeOperation, points: path ? [] : points }),
        fillRect: (x: number, y: number, w: number, h: number) => squares.push({ style: context.globalCompositeOperation, x, y, w, h }),
        quadraticCurveTo: () => {},
        arc: () => {},
        fill: () => {},
      }
      const realPath = (globalThis as { Path2D?: unknown }).Path2D
      ;(globalThis as { Path2D?: unknown }).Path2D = class {
        d: string
        constructor(d: string) {
          this.d = d
        }
      }
      const turn = turnAtPin()
      const corner = cornerOfPins()
      try {
        for (const doc of [turn.doc, corner.doc]) {
          const w = wiringFor(doc)
          cutTurnedLeads(context as unknown as CanvasRenderingContext2D, w.routes, wireMarks(w.routes, w.dots, w.dangling, w.corners, colorOf, true), { screenPx: (px) => px, grid: GRID })
        }
      } finally {
        ;(globalThis as { Path2D?: unknown }).Path2D = realPath
      }
      const same = (p: Point, q: Point) => Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9
      const masks = strokes.filter((s) => s.style === "destination-out" && s.points.length === 2)
      expect.soft(masks.length, "the turned lead, and both leads of the corner").toBe(3)
      expect.soft(masks.filter((m) => same(m.points[1], turn.pin)).length, "the turned lead hidden up to its pin").toBe(1)
      expect.soft(masks.filter((m) => same(m.points[1], corner.at)).length, "both leads of the corner hidden up to the pin").toBe(2)
      const mark = GRID * PIN_MARK_CELLS
      const covers = (at: Point) => squares.some((q) => q.style === "destination-out" && q.x <= at.x - mark && q.y <= at.y - mark && q.x + q.w >= at.x + mark && q.y + q.h >= at.y + mark)
      expect.soft(covers(turn.pin), "the turned pin's square is covered").toBe(true)
      expect.soft(covers(corner.at), "the corner's square is covered").toBe(true)
    })

    it("are a dot several wires wide at every zoom", () => {
      expect.soft((2 * dotRadius(GRID, WIRE_PX)) / WIRE_PX, "on the SVG field, where dot and wire scale together").toBeGreaterThanOrEqual(4)
      for (const zoom of [0.1, 0.25, 0.5, 1, 2, 3, 6, 10])
        expect.soft(2 * dotRadius(GRID, WIRE_PX / zoom) * zoom, `zoom ${zoom}: on the canvas, where a wire is always 2 px`).toBeGreaterThanOrEqual(3 * WIRE_PX)
    })

    it("leave the static picture where the rubber band redraws them", () => {
      const marks = wireMarks([], [at(4, 1)], [at(6, -2)], [], () => "black", true)
      const band = new Set([`${at(4, 1).x},${at(4, 1).y}`, `${at(6, -2).x},${at(6, -2).y}`])
      expect.soft(marksBesideTheBand(marks, band).dots, "the old dot gone").toEqual([])
      expect.soft(marksBesideTheBand(marks, new Set()).dots.length, "kept without a band").toBe(1)
    })
  })

  describe("on the rubber band", () => {
    it("show both new ends of a free L open, and nothing at its corner", () => {
      const sheet = WireSheet.of([seg("h", p(2, 4), p(9, 4)), seg("v", p(9, 4), p(9, 1))], [])
      const marks = bandMarks([piece(p(5, 7), p(12, 7)), piece(p(12, 7), p(12, 4))], sheet, new Set(["h", "v"]), new Map())
      expect.soft(keys(marks.open), "the two new ends").toEqual(["12,4", "5,7"])
      expect.soft(marks.dots, "no dot").toEqual([])
    })

    it("close an end on a wire, a pin or a carried pin, and dot a T", () => {
      const sheet = WireSheet.of([seg("bus", p(0, 10), p(20, 10)), seg("w", p(5, 0), p(5, 4))], [{ key: "R1:1", at: p(8, 0) }, { key: "R2:2", at: p(3, 3) }])
      const hidden = new Set(["w"])
      const onBus = bandMarks([piece(p(5, 0), p(5, 10))], sheet, hidden, new Map())
      expect.soft(keys(onBus.dots), "a T on the bus").toEqual(["5,10"])
      expect.soft(keys(onBus.open), "the far end, still open").toEqual(["5,0"])
      const onPin = bandMarks([piece(p(8, 0), p(8, 4))], sheet, hidden, new Map())
      expect.soft(keys(onPin.open), "the end on R1's pin is not open").toEqual(["8,4"])
      const onCarried = bandMarks([piece(p(5, 0), p(5, 6))], sheet, hidden, new Map([["R2:2", p(5, 6)]]))
      expect.soft(keys(onCarried.open), "the end on the carried pin where it lands is not open").toEqual(["5,0"])
      const leftByCarried = bandMarks([piece(p(3, 0), p(3, 3))], sheet, hidden, new Map([["R2:2", p(9, 9)]]))
      expect.soft(keys(leftByCarried.open), "a pin carried away leaves the end open").toEqual(["3,0", "3,3"])
    })

    it("dot three dragged ends that meet, whatever the hidden wires did", () => {
      const sheet = WireSheet.of([seg("a", p(0, 0), p(4, 0)), seg("b", p(4, 0), p(8, 0)), seg("c", p(4, 0), p(4, 4))], [])
      const marks = bandMarks([piece(p(0, 2), p(4, 2)), piece(p(4, 2), p(8, 2)), piece(p(4, 2), p(4, 6))], sheet, new Set(["a", "b", "c"]), new Map())
      expect.soft(keys(marks.dots), "the moved T").toEqual(["4,2"])
      expect.soft(keys(marks.open), "its three open ends").toEqual(["0,2", "4,6", "8,2"])
    })

    it("dot a branch on a dragged bus, and open an end whose wire was dragged away", () => {
      const sheet = WireSheet.of([seg("bus", p(0, 0), p(8, 0)), seg("w", p(5, 0), p(5, 10))], [])
      const tee = bandMarks([piece(p(0, 2), p(8, 2)), piece(p(4, 2), p(4, 6))], sheet, new Set(["bus"]), new Map())
      expect.soft(keys(tee.dots), "the T on the band's own bus").toEqual(["4,2"])
      const upright = bandMarks([piece(p(2, 0), p(2, 8)), piece(p(2, 4), p(6, 4))], sheet, new Set(["bus", "w"]), new Map())
      expect.soft(keys(upright.dots), "the T on an upright bus").toEqual(["2,4"])
      const left = bandMarks([piece(p(1, 5), p(5, 5))], sheet, new Set(["w"]), new Map())
      expect.soft(keys(left.open), "the wire it touched is the one being dragged").toEqual(["1,5", "5,5"])
    })
  })

  describe("the casings of the rubber band", () => {
    it("stop short of both ends by a laid wire's trim", () => {
      const sheet = WireSheet.of([seg("other", p(6, 3), p(14, 3))], [])
      expect(casingEnds([piece(p(10, 5), p(10, 3))], sheet)).toEqual([[xy(c(10), c(3) + trim), xy(c(10), c(5) - trim)].sort().join(" ")])
    })

    it("run unbroken round a corner", () => {
      expect(casingEnds([piece(p(4, 1), p(10, 1)), piece(p(10, 1), p(10, 3))])).toEqual([[xy(c(4) + trim, c(1)), xy(c(10), c(3) - trim)].sort().join(" ")])
    })

    it("stop short of a T, as a laid T's do", () => {
      expect(casingEnds([piece(p(0, 2), p(8, 2)), piece(p(4, 2), p(4, 6))])).toEqual(
        [
          [xy(c(0) + trim, c(2)), xy(c(4) - trim, c(2))],
          [xy(c(4) + trim, c(2)), xy(c(8) - trim, c(2))],
          [xy(c(4), c(2) + trim), xy(c(4), c(6) - trim)],
        ]
          .map((ends) => ends.sort().join(" "))
          .sort(),
      )
    })

    it("keep the middle of a piece shorter than two trims", () => {
      expect(casingEnds([piece(p(2, 2), { x: c(2) + trim, y: c(2) })])).toEqual([[xy(c(2) + trim / 2, c(2)), xy(c(2) + trim / 2, c(2))].join(" ")])
    })
  })
})
