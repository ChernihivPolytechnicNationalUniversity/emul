import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { SelectionLayer } from "@/components/field/SelectionLayer"
import { WireLayer } from "@/components/field/WireLayer"
import { WireFlow } from "@/components/field/wire-flow"
import { paintField } from "@/components/field/field-paint"
import { SymbolRaster } from "@/components/field/symbol-raster"
import { notchPath, PLATE_REACH, plateOf, segmentShares, sharePath, type WirePlate } from "@/components/field/wire-plate"
import { casingTrim, wireCornerRadius } from "@/components/field/wire-style"
import type { Run } from "@/schematic/circuit"
import { examples } from "@/schematic/examples"
import { GRID, toPath, trimRouteEnds, type Point, type RoutedWire } from "@/schematic/geometry"
import { runPath, type Leads } from "@/schematic/wire-look"
import { arcLengthOf, flatten, pointAt, worstGapAlong, type Flat } from "../lib/drawn-path"
import { wiringFor } from "../lib/wire-bench"

const RADIUS = wireCornerRadius(GRID)
const TRIM = casingTrim(GRID)
const ON_THE_PATH = 0.01
const c = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const lead = (pin: Point, outward: Point): Point => {
  const length = Math.hypot(outward.x, outward.y)
  return { x: pin.x - (outward.x / length) * 0.3 * GRID, y: pin.y - (outward.y / length) * 0.3 * GRID }
}

type Shape = { name: string; pts: Point[]; leads?: Leads }

const SHAPES: Shape[] = [
  { name: "an L, one 90° bend", pts: [c(0, 0), c(4, 0), c(4, 3)] },
  { name: "across, down two cells, across to C1's + pin", pts: [c(8, 7), c(12, 7), c(12, 10), c(14, 10)] },
  { name: "a Z", pts: [c(0, 0), c(2, 0), c(2, 2), c(5, 2)] },
  { name: "a U whose middle is shorter than two corner radii", pts: [c(0, 0), c(0, 2), c(0.5, 2), c(0.5, 0)] },
  { name: "a staircase of five bends", pts: [c(0, 0), c(1, 0), c(1, 1), c(2, 1), c(2, 2), c(3, 2), c(3, 3)] },
  { name: "45° bends", pts: [c(0, 0), c(2, 0), c(4, 2), c(4, 4)] },
  { name: "bends at an angle that is no multiple of 45°", pts: [c(0, 0), c(3, 1), c(3, 4), c(0, 5)] },
  { name: "a straight joint inside a run", pts: [c(0, 0), c(2, 0), c(4, 0), c(4, 2)] },
  { name: "a closed loop", pts: [c(0, 0), c(2, 0), c(2, 2), c(0, 2), c(0, 0)] },
  { name: "a wire turning right at a pin at its start", pts: [c(0, 0), c(0, -2), c(3, -2)], leads: { start: lead(c(0, 0), { x: 1, y: 0 }) } },
  { name: "a wire turning at pins at both ends", pts: [c(0, 0), c(0, 2), c(4, 2), c(4, 0)], leads: { start: lead(c(0, 0), { x: 1, y: 0 }), end: lead(c(4, 0), { x: -1, y: 0 }) } },
  { name: "a wire leaving a 45° pin sideways", pts: [c(0, 0), c(3, 0), c(3, 2)], leads: { start: lead(c(0, 0), { x: 1, y: 1 }) } },
  { name: "a pin turn on a half-cell first segment", pts: [c(0, 0), c(0, 0.5), c(3, 0.5)], leads: { start: lead(c(0, 0), { x: 1, y: 0 }) } },
]

const runOf = (pts: readonly Point[]): Run => ({ id: "s0", segments: pts.slice(1).map((b, i) => ({ id: `s${i}`, a: pts[i], b })), points: pts })
const routeOf = (shape: Shape): RoutedWire => ({ id: "s0", pts: shape.pts, owner: [], ...(shape.leads && { leads: shape.leads }) })

function boundaries(path: Flat, pts: readonly Point[]): number[] {
  return [0, ...pts.slice(1, -1).map((vertex) => arcLengthOf(path, vertex)), path.length]

}

function subsets(n: number): boolean[][] {
  const out: boolean[][] = []
  for (let mask = 1; mask < (1 << n) - 1; mask++) out.push(Array.from({ length: n }, (_, i) => !!(mask & (1 << i))))
  return out
}

function chains(picked: readonly boolean[]): [number, number][] {
  const out: [number, number][] = []
  picked.forEach((on, i) => {
    if (!on) return
    const open = out.at(-1)
    if (open && open[1] === i - 1) open[1] = i
    else out.push([i, i])
  })
  return out
}

function stretchFits(piece: string, path: Flat, from: number, to: number) {
  const part = flatten(piece)
  const start = pointAt(path, from)
  return {
    gap: worstGapAlong(part, path, from),
    length: part.length - (to - from),
    start: Math.hypot(part.points[0].x - start.x, part.points[0].y - start.y),
  }
}


const CASES = SHAPES.map((shape) => {
  const run = runOf(shape.pts)
  const drawn = runPath(shape.pts, RADIUS, shape.leads)
  return { name: shape.name, shape, run, route: routeOf(shape), drawn, drawnFlat: flatten(drawn), all: new Set(run.segments.map((s) => s.id)), first: shape.pts[0], last: shape.pts[shape.pts.length - 1] }
})

type Stroke = { d: string; style: unknown; width: unknown; cap: unknown; op: unknown }

function recorder() {
  const strokes: Stroke[] = []
  const state: Record<string | symbol, unknown> = { lineWidth: 1, globalCompositeOperation: "source-over" }
  const saved: Record<string | symbol, unknown>[] = []
  let current: string[] = []
  const context = new Proxy(state, {
    get(target, key) {
      if (key === "stroke") return (path?: { d: string }) => strokes.push({ d: path ? path.d : current.join(" "), style: target.strokeStyle, width: target.lineWidth, cap: target.lineCap, op: target.globalCompositeOperation })
      if (key === "beginPath") return () => { current = [] }
      if (key === "moveTo") return (x: number, y: number) => current.push(`M${x} ${y}`)
      if (key === "lineTo") return (x: number, y: number) => current.push(`L${x} ${y}`)
      if (key === "save") return () => saved.push({ ...target })
      if (key === "restore") return () => {
        const prior = saved.pop()
        if (!prior) return
        for (const name of Reflect.ownKeys(target)) delete target[name]
        Object.assign(target, prior)
      }
      if (key in target) return target[key]
      return () => {}
    },
    set(target, key, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { context, strokes }
}

class Markup {
  private readonly html: string
  constructor(html: string) {
    this.html = html
  }

  paths(slot: string) {
    const start = this.html.indexOf(slot)
    if (start < 0) return []
    const end = this.html.indexOf("</svg>", start)
    return [...this.html.slice(start, end).matchAll(/<path\b([^>]*)>/g)].map(([, attributes]) => ({
      attr: (name: string) => attributes.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1],
      has: (name: string) => new RegExp(`\\s${name}(=|\\s|$)`).test(attributes),
    }))
  }
}

describe("the plate of a selected wire", () => {
  describe("along the drawn path", () => {
    it("is the wire's own path when the whole wire is selected, flush at both ends", () => {
      for (const { name, run, route, drawn, all } of CASES) {
        const plates = plateOf(run, route, all, RADIUS)
        expect.soft(plates.map((p) => ({ d: p.d, whole: p.whole, caps: p.caps })), `${name}: one plate: the drawn path, end to end, flush at both ends`).toEqual([{ d: drawn, whole: true, caps: [] }])
      }
    })

    it("is rounded only at an open end that does not turn at a pin", () => {
      for (const { name, shape, run, route, all, first, last } of CASES) {
        const plates = plateOf(run, route, all, RADIUS, () => true)
        const want = [...(shape.leads?.start ? [] : [first]), ...(shape.leads?.end ? [] : [last])]
        expect.soft(plates.map((p) => p.caps), `${name}: a round end at each open end`).toEqual([want])
        const isFirst = (p: Point) => p.x === first.x && p.y === first.y
        const one = plateOf(run, route, all, RADIUS, isFirst)
        expect.soft(one.map((p) => p.caps), `${name}: only the end that is open`).toEqual([[...(shape.leads?.start ? [] : [first]), ...(!shape.leads?.end && isFirst(last) ? [last] : [])]])
      }
    })

    it("splits at the middle of every bend into one share per segment", () => {
      for (const { name, shape, run, drawn, drawnFlat } of CASES) {
        const shares = segmentShares(drawn, shape.pts)
        expect.soft(shares?.length, `${name}: one share per segment`).toBe(run.segments.length)
        assert(shares, name)
        const joined = stretchFits(sharePath(shares), drawnFlat, 0, drawnFlat.length)
        expect.soft(joined.gap, `${name}: the joined shares never leave the drawn path`).toBeLessThan(ON_THE_PATH)
        expect.soft(joined.length, `${name}: and are exactly as long`).toBeNear(0, ON_THE_PATH)
        const cuts = boundaries(drawnFlat, shape.pts)
        let at = 0
        shares.forEach((share, i) => {
          const fit = stretchFits(sharePath([share]), drawnFlat, at, cuts[i + 1])
          expect.soft(fit.gap, `${name}: share ${i} follows the drawn path`).toBeLessThan(ON_THE_PATH)
          expect.soft(fit.length, `${name}: share ${i} ends where the bend after it is halfway round`).toBeNear(0, ON_THE_PATH)
          at += flatten(sharePath([share])).length
        })
      }
    })

    it("covers exactly the selected segments when the wire is selected in part", () => {
      for (const { name, shape, run, route, drawnFlat, first, last } of CASES) {
        const plateCuts = boundaries(drawnFlat, shape.pts)
        const final = run.segments.length - 1
        for (const picked of subsets(run.segments.length)) {
          const selected = new Set(run.segments.filter((_, i) => picked[i]).map((s) => s.id))
          const plates = plateOf(run, route, selected, RADIUS, () => true)
          const want = chains(picked)
          const label = `${name} ${picked.map((on) => (on ? "■" : "□")).join("")}`
          const capsOf = (from: number, to: number) => [...(from === 0 && !shape.leads?.start ? [first] : []), ...(to === final && !shape.leads?.end ? [last] : [])]
          expect.soft(plates.map((p) => [p.key, p.whole, p.caps]), `${label}: one plate per run of selected segments, round only at the wire's own open ends`).toEqual(want.map(([from, to]) => [`s${from}`, false, capsOf(from, to)]))
          plates.forEach((plate: WirePlate, k) => {
            const [from, to] = want[k] ?? [0, 0]
            const band = stretchFits(plate.d, drawnFlat, plateCuts[from], plateCuts[to + 1])
            expect.soft(band.gap, `${label} plate ${k}: on the drawn path all along`).toBeLessThan(ON_THE_PATH)
            expect.soft(band.start, `${label} plate ${k}: starts where its first segment's share starts`).toBeLessThan(ON_THE_PATH)
            expect.soft(band.length, `${label} plate ${k}: as long as its segments' shares, so no gap and no overshoot`).toBeNear(0, ON_THE_PATH)
          })
        }
      }
    })

    it("passes a bend where the wire does, not through the corner point", () => {
      const shape = SHAPES[1]
      const run = runOf(shape.pts)
      const selected = new Set(["s0", "s1"])
      const [plate] = plateOf(run, routeOf(shape), selected, RADIUS)
      const flat = flatten(plate.d)
      const corner = shape.pts[1]
      const nearest = Math.min(...flat.points.map((p) => Math.hypot(p.x - corner.x, p.y - corner.y)))
      const drawnNearest = Math.min(...flatten(runPath(shape.pts, RADIUS)).points.map((p) => Math.hypot(p.x - corner.x, p.y - corner.y)))
      expect.soft(nearest, "the plate keeps the wire's distance from the corner point").toBeNear(drawnNearest, ON_THE_PATH)
      expect.soft(nearest, "which is a rounded bend's, not zero").toBeGreaterThan(RADIUS / 4)
    })

    it("can be cut per segment on every run of every example", () => {
      const failures: string[] = []
      let runs = 0
      for (const example of examples) {
        const doc = example.build(GRID)
        const wiring = wiringFor(doc)
        const routes = new Map(wiring.routes.map((r) => [r.id, r]))
        for (const run of wiring.runs) {
          const route = routes.get(run.id)!
          runs++
          const drawn = runPath(route.pts, RADIUS, route.leads)
          const where = `${example.id} ${run.id}`
          if (segmentShares(drawn, route.pts)?.length !== run.segments.length) failures.push(`${where}: drawn path not cut per segment`)
          if (run.segments.length < 2) continue
          const [plate] = plateOf(run, route, new Set([run.segments[0].id]), RADIUS)
          const path = flatten(drawn)
          const fit = stretchFits(plate.d, path, 0, arcLengthOf(path, route.pts[1]))
          if (plate.whole || fit.gap > ON_THE_PATH || Math.abs(fit.length) > ON_THE_PATH) failures.push(`${where}: first segment's plate ${JSON.stringify(fit)}`)
        }
      }
      expect.soft(runs, "the examples have wires to check").toBeGreaterThan(100)
      expect.soft(failures, "no run whose plate cannot follow its path").toEqual([])
    })
  })

  describe("on the canvas", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "Path2D",
        class {
          d: string
          constructor(d = "") {
            this.d = d
          }
        },
      )
      vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (key: string) => key.slice(2), fontFamily: "sans-serif" }))
    })
    afterEach(() => vi.unstubAllGlobals())

    const shape = SHAPES[9]
    const run = runOf(shape.pts)
    const route = routeOf(shape)
    const paint = (plates: readonly WirePlate[]) => {
      const recording = recorder()
      const raster = new SymbolRaster()
      paintField(recording.context, {} as Element, { objects: [], routes: [route], view: { x: -500, y: -500, w: 1000, h: 1000 }, grid: GRID, pixels: 1, device: 1, theme: "test", colorOf: () => "black", raster, selection: { objects: new Set(), wires: new Set([run.id]), plates }, marks: { dots: [], open: [], corners: [] } })
      return recording.strokes
    }
    const casing = toPath(trimRouteEnds(shape.pts, TRIM), RADIUS)
    const painted = (stroke: Stroke) => stroke.op !== "destination-out"
    const patchOf = (strokes: readonly Stroke[]) => strokes.find((s) => s.d.startsWith(`M${shape.leads!.start!.x} ${shape.leads!.start!.y} L`))

    it("is two flush bands, over which casings and lead patches only cut", () => {
      const plates = plateOf(run, route, new Set(run.segments.map((s) => s.id)), RADIUS)
      const strokes = paint(plates)
      const bands = strokes.filter((s) => s.style === "selection" || s.style === "selection-feather").filter((s) => s.d === plates[0].d)
      expect.soft(bands.map((s) => [s.style, s.cap]), "feather then core, along the drawn path, butt-ended").toEqual([["selection-feather", "butt"], ["selection", "butt"]])
      expect.soft(strokes.filter((s) => s.d === casing).map((s) => s.op), "the casing is a cut, never a paint").toEqual(["destination-out"])
      expect.soft(patchOf(strokes)?.op, "the lead under the turn is cut out of the symbols, not painted over").toBe("destination-out")
      expect.soft(strokes.filter((s) => painted(s) && (s.style === "background" || String(s.style).startsWith("selection-tint"))).length, "no stroke paints the background or a plate-imitating tint").toBe(0)
    })

    it("is the selected stretch alone for a part of a wire", () => {
      const plates = plateOf(run, route, new Set(["s1"]), RADIUS)
      const strokes = paint(plates)
      expect.soft(strokes.filter((s) => s.d === plates[0].d).map((s) => [s.style, s.cap]), "feather then core, the stretch alone").toEqual([["selection-feather", "butt"], ["selection", "butt"]])
      expect.soft(strokes.filter((s) => s.d === casing).map((s) => s.op), "the whole casing is a cut").toEqual(["destination-out"])
      expect.soft(patchOf(strokes)?.op, "the lead patch is a cut").toBe("destination-out")
      expect.soft(strokes.filter((s) => painted(s) && (s.style === "background" || String(s.style).startsWith("selection-tint"))).length, "nothing painted in the background").toBe(0)
    })

    it("leaves the wire's body painted", () => {
      const strokes = paint(plateOf(run, route, new Set(run.segments.map((s) => s.id)), RADIUS))
      const body = strokes.filter((s) => s.d === runPath(shape.pts, RADIUS, shape.leads) && painted(s) && s.style !== "selection" && s.style !== "selection-feather")
      expect.soft(body.length, "the wire's body, then its turn redrawn over the cut lead").toBeGreaterThanOrEqual(1)
    })
  })

  describe("on the SVG", () => {
    const shape = SHAPES[9]
    const run = runOf(shape.pts)
    const route = routeOf(shape)
    const render = (plates: readonly WirePlate[]) => {
      const html = renderToStaticMarkup(
        React.createElement(React.Fragment, null,
          React.createElement(SelectionLayer, { objects: [], wires: plates, selectedObjects: new Set<string>(), grid: GRID }),
          React.createElement(WireLayer, {
            routes: [route],
            grid: GRID,
            scale: 1,
            selected: new Set([run.id]),
            hoveredNet: null,
            colorOf: () => "black" as const,
            netOfWire: () => "net",
            dots: [],
            dangling: [],
            corners: [],
            flow: new WireFlow(),
            onWirePointerDown: () => {},
            onWirePointerEnter: () => {},
            onWirePointerLeave: () => {},
          }),
        ),
      )
      const svg = new Markup(html)
      const wires = html.slice(html.indexOf('data-slot="wires"'))
      return {
        bands: svg.paths("data-slot=\"selection\"").filter((p) => !p.has("data-cap")).map((p) => [p.attr("d"), p.attr("stroke-linecap"), p.has("data-whole")]),
        caps: svg.paths("data-slot=\"selection\"").filter((p) => p.has("data-cap")).map((p) => [p.attr("d"), p.attr("stroke-linecap")]),
        casings: svg.paths("data-slot=\"wires\"").filter((p) => p.has("data-casing")).map((p) => [p.attr("d"), p.attr("stroke")]),
        casingsInDefs: [...wires.slice(0, wires.indexOf("</defs>")).matchAll(/data-casing/g)].length,
        painted: svg.paths("data-slot=\"wires\"").map((p) => p.attr("stroke")).filter((stroke) => stroke === "var(--background)" || stroke?.startsWith("var(--selection")),
      }
    }

    it("is two flush bands, with the casing only in a mask", () => {
      const plates = plateOf(run, route, new Set(run.segments.map((s) => s.id)), RADIUS)
      const drawn = render(plates)
      expect.soft(drawn.bands, "feather and core, the drawn path, whole, butt").toEqual([[plates[0].d, "butt", true], [plates[0].d, "butt", true]])
      expect.soft(drawn.caps, "no round end where the wire meets a pin or another wire").toEqual([])
      expect.soft(drawn.casings, "one casing, black: it is drawn into a mask").toEqual([[toPath(trimRouteEnds(shape.pts, TRIM), RADIUS), "black"]])
      expect.soft(drawn.casingsInDefs, "and it lives in the defs, so it paints nothing").toBe(1)
      expect.soft(drawn.painted, "no stroke in the background or a tint").toEqual([])
    })

    it("is rounded at an open end by a zero-length stroke", () => {
      const end = shape.pts[shape.pts.length - 1]
      const plates = plateOf(run, route, new Set(run.segments.map((s) => s.id)), RADIUS, (p) => p.x === end.x && p.y === end.y)
      const drawn = render(plates)
      expect.soft(drawn.bands.map(([, cap]) => cap), "the bands stay butt").toEqual(["butt", "butt"])
      expect.soft(drawn.caps, "one round end per band, on the open end").toEqual([[`M${end.x} ${end.y}l0 0`, "round"], [`M${end.x} ${end.y}l0 0`, "round"]])
    })

    it("is the selected stretch alone for a part of a wire", () => {
      const plates = plateOf(run, route, new Set(["s1"]), RADIUS)
      const drawn = render(plates)
      expect.soft(drawn.bands, "feather and core, the stretch alone").toEqual([[plates[0].d, "butt", false], [plates[0].d, "butt", false]])
      expect.soft(drawn.casings, "the run's casing, black, in the defs").toEqual([[toPath(trimRouteEnds(shape.pts, TRIM), RADIUS), "black"]])
      expect.soft(drawn.painted, "nothing painted in the background").toEqual([])
    })
  })

  describe("at a slanted end", () => {
    const pts = [c(8, 12), c(12, 8)]
    const run = runOf(pts)
    const route: RoutedWire = { id: "s0", pts, owner: [] }
    const all = new Set(run.segments.map((s) => s.id))
    const inside = (polygon: readonly Point[], p: Point) => {
      let result = false
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i]
        const b = polygon[j]
        if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) result = !result
      }
      return result
    }
    const keeps = (d: string, p: Point) => {
      const squares = [...d.matchAll(/M(-?[\d.e+]+) (-?[\d.e+]+) H(-?[\d.e+]+) V(-?[\d.e+]+) H(-?[\d.e+]+) Z/g)].map((m) => {
        const [x0, y0, x1, y1] = m.slice(1, 5).map(Number)
        return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
      })
      return squares.filter((square) => inside(square, p)).length % 2 === 1
    }

    it("is notched where the wire meets something, and rounded where it is open", () => {
      const [closed] = plateOf(run, route, all, RADIUS)
      expect.soft(closed.notches, "a notch at each end, facing out of the wire").toEqual([{ at: pts[0], out: { x: -1, y: 1 } }, { at: pts[1], out: { x: 1, y: -1 } }])
      expect.soft(closed.caps, "no round end").toEqual([])
      const [open] = plateOf(run, route, all, RADIUS, (p) => p.x === pts[1].x && p.y === pts[1].y)
      expect.soft(open.notches.map((n) => n.at), "the open end is not notched").toEqual([pts[0]])
      expect.soft(open.caps, "it is rounded").toEqual([pts[1]])
    })

    it("is clipped along both axes through the end point", () => {
      const [plate] = plateOf(run, route, all, RADIUS)
      const d = notchPath(plate.notches, PLATE_REACH, { x: -1e4, y: -1e4, w: 2e4, h: 2e4 })
      const end = pts[0]
      const half = PLATE_REACH - 1
      const across = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
      const corner = { x: end.x + across.x * half, y: end.y + across.y * half }
      expect.soft(corner.y > end.y, "the band's butt corner would lie below the horizontal wire through the end").toBe(true)
      expect.soft(keeps(d, corner), "it is clipped").toBe(false)
      expect.soft(keeps(d, { x: end.x - 1, y: end.y + 2 }), "so is anything just below the wire").toBe(false)
      expect.soft(keeps(d, { x: end.x + 4, y: end.y - 4 }), "the band behind the end stays").toBe(true)
      expect.soft(keeps(d, { x: end.x + 1, y: end.y - 0.5 }), "right up to the end point").toBe(true)
      expect.soft(keeps(d, { x: end.x + 3 * GRID, y: end.y - 3 * GRID }), "and all along the wire").toBe(true)
    })

    it("is clipped along a horizontal wire only, when it ends on one", () => {
      const [plate] = plateOf(run, route, all, RADIUS, undefined, (p) => (p.x === pts[0].x && p.y === pts[0].y ? "x" : "y"))
      const d = notchPath(plate.notches, PLATE_REACH, { x: -1e4, y: -1e4, w: 2e4, h: 2e4 })
      const end = pts[0]
      const half = PLATE_REACH - 1
      expect.soft(plate.notches[0].across, "the start meets a horizontal conductor").toBe("x")
      expect.soft(keeps(d, { x: end.x + Math.SQRT1_2 * half, y: end.y + Math.SQRT1_2 * half }), "the butt corner below the wire is clipped").toBe(false)
      expect.soft(keeps(d, { x: end.x - 1, y: end.y + 2 }), "so is anything just below the wire").toBe(false)
      expect.soft(keeps(d, { x: end.x - Math.SQRT1_2 * half + 0.5, y: end.y - Math.SQRT1_2 * half + 0.5 }), "the other butt corner, above the wire, stays: no rectangular bite").toBe(true)
      expect.soft(keeps(d, { x: end.x + 4, y: end.y - 4 }), "the band behind the end stays").toBe(true)
    })

    it("carries the clip into the SVG, which an upright wire needs none of", () => {
      const html = (plates: readonly WirePlate[]) => renderToStaticMarkup(React.createElement(SelectionLayer, { objects: [], wires: plates, selectedObjects: new Set<string>(), grid: GRID }))
      const slanted = html(plateOf(run, route, all, RADIUS))
      const clip = slanted.match(/<clipPath id="([^"]+)"/)?.[1]
      expect.soft(clip, "one clip path").toBeDefined()
      expect.soft(slanted.match(new RegExp(`clip-path="url\\(#${clip}\\)"`, "g"))?.length, "on both bands").toBe(2)
      const upright = [c(0, 0), c(4, 0)]
      const flat = html(plateOf(runOf(upright), { id: "s0", pts: upright, owner: [] }, new Set(["s0"]), RADIUS))
      expect.soft(flat, "no clip on an upright wire").not.toContain("clip-path")
    })
  })

  describe("over a crossing gap", () => {
    const wire = (id: string, a: Point, b: Point): RoutedWire => ({ id, pts: [a, b], owner: [] })
    const render = (routes: readonly RoutedWire[], netOf: (id: string) => string) =>
      renderToStaticMarkup(
        React.createElement(WireLayer, {
          routes,
          grid: GRID,
          scale: 1,
          selected: new Set<string>(),
          hoveredNet: null,
          colorOf: () => "black" as const,
          netOfWire: netOf,
          dots: [],
          dangling: [],
          corners: [],
          flow: new WireFlow(),
          onWirePointerDown: () => {},
          onWirePointerEnter: () => {},
          onWirePointerLeave: () => {},
        }),
      )
    const masksOf = (html: string) => [...html.matchAll(/<mask id="([^"]+)"[^>]*>(.*?)<\/mask>/g)].map(([, id, body]) => ({ id, uses: [...body.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]) }))
    const netGroups = (html: string) => [...html.matchAll(/data-net="([^"]+)"[^>]*><g( mask="url\(#([^"]+)\)")?>/g)].map(([, net, , mask]) => ({ net, mask }))

    it("shows a cut in the lower net by the upper net's casings", () => {
      const html = render([wire("h", c(0, 2), c(6, 2)), wire("v", c(3, 0), c(3, 5))], (id) => id)
      const groups = netGroups(html)
      expect.soft(groups.map((g) => g.net), "both nets, in paint order").toEqual(["h", "v"])
      expect.soft(groups[1].mask, "the upper wire is whole").toBeUndefined()
      const mask = masksOf(html).find((m) => m.id === groups[0].mask)
      expect.soft(mask?.uses.length, "the lower wire is masked by one net's casings").toBe(1)
      const cut = html.match(new RegExp(`<g id="${mask?.uses[0]}">(.*?)</g>`))?.[1] ?? ""
      expect.soft(cut, "which are the upper wire's").toContain('data-wire="v"')
      expect.soft(cut, "drawn black into the mask").toContain('stroke="black"')
      expect.soft(cut.match(/stroke-width="([\d.]+)"/)?.[1], "as wide as the casing always was: the wire plus a 3 px gap either side").toBe("8")
    })

    it("shows no cut between wires of one net", () => {
      const html = render([wire("h", c(0, 2), c(6, 2)), wire("v", c(3, 0), c(3, 5))], () => "one")
      expect.soft(netGroups(html).map((g) => g.mask), "one net, no mask").toEqual([undefined])
    })

    it("shows a cut only where a later net really crosses", () => {
      const html = render([wire("a", c(0, 0), c(4, 0)), wire("b", c(40, 40), c(44, 40)), wire("c", c(2, -2), c(2, 2))], (id) => id)
      const groups = netGroups(html)
      expect.soft(groups.map((g) => [g.net, !!g.mask]), "only the net a later one crosses").toEqual([["a", true], ["b", false], ["c", false]])
      const mask = masksOf(html).find((m) => m.id === groups[0].mask)
      expect.soft(mask?.uses.length, "and only by the net near it").toBe(1)
    })

    it("shows no background stroke, and no mask over the whole plane", () => {
      const html = render([wire("h", c(0, 2), c(6, 2)), wire("v", c(3, 0), c(3, 5))], (id) => id)
      expect.soft(html, "no background stroke").not.toMatch(/stroke="var\(--(background|selection-tint)\)"/)
      expect.soft(html, "no mask spans the whole plane by its region").not.toMatch(/<mask[^>]*width="2e\+?7"/)
      expect.soft(html.match(/data-extent=""/g)?.length, "each wire gives its group a box a mask can follow, so a straight wire still has height").toBe(2)
    })
  })
})
