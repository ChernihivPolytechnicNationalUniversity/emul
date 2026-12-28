import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bodyMaskShapes, BODY_EDGE_CELLS } from "@/components/field/body-mask"
import { exportPng } from "@/components/field/export-image"
import { paintField } from "@/components/field/field-paint"
import { SymbolRaster, TextRaster } from "@/components/field/symbol-raster"
import { GRID, type Point, type RoutedWire } from "@/schematic/geometry"
import type { PlacedObject } from "@/schematic/types"

type Polygon = Point[]
type Clip = { rule: CanvasFillRule; polygons: Polygon[] }
type Stroke = { style: unknown; op: unknown; clips: Clip[] }

function recorder() {
  const strokes: Stroke[] = []
  const state: Record<string | symbol, unknown> = {}
  let polygons: Polygon[] = []
  let clips: Clip[] = []
  const saved: { state: typeof state; clips: Clip[] }[] = []
  const context = new Proxy(state, {
    get(target, key) {
      if (key === "save") return () => saved.push({ state: { ...state }, clips: [...clips] })
      if (key === "restore") return () => { const prior = saved.pop()!; for (const name of Reflect.ownKeys(state)) delete state[name]; Object.assign(state, prior.state); clips = prior.clips }
      if (key === "beginPath") return () => { polygons = [] }
      if (key === "moveTo") return (x: number, y: number) => polygons.push([{ x, y }])
      if (key === "lineTo") return (x: number, y: number) => polygons.at(-1)!.push({ x, y })
      if (key === "rect") return (x: number, y: number, w: number, h: number) => polygons.push([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }])
      if (key === "arc") return (x: number, y: number, radius: number, start: number, end: number) => {
        if (!polygons.length) polygons.push([])
        for (let i = 0; i <= 32; i++) {
          const angle = start + (end - start) * i / 32
          polygons.at(-1)!.push({ x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius })
        }
      }
      if (key === "clip") return (rule: CanvasFillRule) => clips.push({ rule, polygons: structuredClone(polygons) })
      if (key === "stroke") return () => strokes.push({ style: state.strokeStyle, op: state.globalCompositeOperation ?? "source-over", clips: [...clips] })
      if (key === "createLinearGradient") return () => ({ addColorStop: () => {} })
      if (key === "measureText") return (text: string) => ({ width: text.length * 6 })
      if (key in target) return target[key]
      return () => {}
    },
    set(target, key, value) { target[key] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  return { context, strokes }
}

function inside(p: Point, polygon: Polygon) {
  let result = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) result = !result
  }
  return result
}

const visible = (stroke: Stroke, point: Point) => stroke.clips.every((clip) => clip.polygons.filter((polygon) => inside(point, polygon)).length % 2 === 1)
const at = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const part: PlacedObject = { id: "part", def: "resistor", ...at(0, 0), props: { ref: "R1", value: "10k" } }
const routes: RoutedWire[] = [{ id: "h", pts: [at(-4, 1), at(8, 1)], owner: [] }, { id: "v", pts: [at(2, -4), at(2, 5)], owner: [] }]

function painted(objects: PlacedObject[], more: Partial<Parameters<typeof paintField>[2]> = {}) {
  const recording = recorder()
  paintField(recording.context, {} as Element, { objects, routes, view: { x: -300, y: -300, w: 1000, h: 1000 }, grid: GRID, pixels: 1, device: 1, theme: "test", colorOf: () => "black", raster: new SymbolRaster(), layer: () => null, ...more })
  return recording.strokes
}

function assertMasked(strokes: Stroke[], objects: PlacedObject[]) {
  const casings = strokes.filter((s) => s.op === "destination-out")
  expect(casings, "two casings, both cuts").toHaveLength(2)
  expect(strokes.filter((s) => s.style === "paper"), "nothing is stroked in the background colour").toHaveLength(0)
  expect(casings.every((s) => s.clips.length && s.clips.every((c) => c.rule === "evenodd"))).toBe(true)
  const shapes = bodyMaskShapes(objects, GRID)
  const points = [
    ...shapes.bodies.map((body) => ({ x: body.reduce((sum, p) => sum + p.x, 0) / body.length, y: body.reduce((sum, p) => sum + p.y, 0) / body.length })),
    ...shapes.leads.flatMap(([a, b]) => {
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      return [middle, { x: middle.x - (b.y - a.y) / length * BODY_EDGE_CELLS * GRID * 0.4, y: middle.y + (b.x - a.x) / length * BODY_EDGE_CELLS * GRID * 0.4 }]
    }),
    ...shapes.texts.map((r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })),
  ]
  for (const point of points) expect(casings.every((s) => !visible(s, point)), JSON.stringify(point)).toBe(true)
  expect(casings.every((s) => visible(s, at(-3, -3)))).toBe(true)
  expect(strokes.filter((s) => s.style === "ink").every((s) => s.op === "source-over" && s.clips.length === 0), "the wire bodies are painted, unclipped").toBe(true)
}

describe("body casing", () => {
  beforeEach(() => {
    vi.stubGlobal("Path2D", class { addPath() {} })
    vi.stubGlobal("DOMMatrix", class { scale() { return this } })
    vi.stubGlobal("OffscreenCanvas", class { getContext() { return recorder().context } })
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (key: string) => key === "--background" ? "paper" : "ink", fontFamily: "sans-serif" }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it("cuts wires where they cross, but never over a body, a lead or a printed field", () => {
    assertMasked(painted([part], { pixels: 0.5 }), [part])
  })

  it("stays closed where the masks of two parts overlap", () => {
    const objects = [part, { ...part, id: "overlapping", x: GRID / 2 }]
    assertMasked(painted(objects), objects)
  })

  it("is cut on a layer of wires alone, never into the plates, the symbols or the grid", () => {
    const layers: ReturnType<typeof recorder>[] = []
    const layer = () => {
      const made = recorder()
      layers.push(made)
      return made.context
    }
    const main = painted([part], { selection: { objects: new Set([part.id]), wires: new Set() }, layer })
    const cuts = (strokes: Stroke[]) => strokes.filter((s) => s.op === "destination-out")
    expect.soft(cuts(main), "on the canvas itself").toEqual([])
    const cutting = layers.filter((l) => cuts(l.strokes).length)
    expect.soft(cutting.map((l) => cuts(l.strokes).length), "one layer, both casings").toEqual([2])
    expect.soft(cutting[0]?.strokes.every((s) => s.op === "destination-out" || s.style === "ink"), "wires only").toBe(true)
  })

  it("cuts the wires on a board, whose body hides nothing", () => {
    const casings = painted([{ id: "board", def: "nucleo-f429zi", x: 0, y: 0 }]).filter((s) => s.op === "destination-out")
    expect.soft(casings).toHaveLength(2)
    expect.soft(casings.every((s) => visible(s, at(2, 1)))).toBe(true)
  })

  it("is the same in an exported PNG", async () => {
    const recording = recorder()
    vi.stubGlobal("document", { documentElement: { classList: { contains: () => false } }, createElement: () => ({ width: 1, height: 1, getContext: () => recording.context, toBlob: (done: (blob: null) => void) => done(null) }) })
    vi.stubGlobal("OffscreenCanvas", undefined)
    await exportPng({ host: {} as Element, live: { parts: {}, lampsOf: () => undefined }, theme: "test", objects: [part], routes, grid: GRID, colorOf: () => "black", symbols: new SymbolRaster(), texts: new TextRaster(), textScale: 1 })
    assertMasked(recording.strokes, [part])
  })
})
