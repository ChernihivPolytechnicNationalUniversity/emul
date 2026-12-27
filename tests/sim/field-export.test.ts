import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { exportPng } from "@/components/field/export-image"
import { SymbolRaster, TextRaster } from "@/components/field/symbol-raster"
import { bodyBounds } from "@/schematic/body"
import { examples } from "@/schematic/examples"
import { objectPins, objectRect } from "@/schematic/geometry"
import { getDef } from "@/schematic/registry"
import type { PlacedObject, Schematic } from "@/schematic/types"
import { wiringOf } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import { wireMarks } from "@/components/field/wire-marks"

const GRID = 24

const { BOARD_PICTURE, BOARD_PINS } = vi.hoisted(() => ({ BOARD_PICTURE: { board: true }, BOARD_PINS: { pins: true } }))

vi.mock("@/components/field/board/board-picture", () => ({
  StagedBoard: {
    mount(_host: Element, object: PlacedObject, grid: number) {
      if (!getDef(object.def)?.board) return undefined
      const at = objectRect(object, grid)
      return { at, paint: async () => ({ image: BOARD_PICTURE, pins: BOARD_PINS, at }), remove() {} }
    },
  },
}))

type Recording = { pictures: unknown[]; texts: string[]; closedPaths: number; arcs: number }

let canvases: Recording[] = []

function recordingContext(recording: Recording): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = { font: "", lineWidth: 1 }
  let pathArcs = 0
  return new Proxy(state, {
    get(target, key) {
      if (key === "drawImage") return (image: unknown) => recording.pictures.push(image)
      if (key === "fillText") return (text: string) => recording.texts.push(text)
      if (key === "closePath") return () => recording.closedPaths++
      if (key === "beginPath") return () => { pathArcs = 0 }
      if (key === "arc") return () => { pathArcs++; recording.arcs++ }
      if (key === "clip") return () => { recording.arcs -= pathArcs; pathArcs = 0 }
      if (key === "measureText") return (text: string) => ({ width: text.length * 6 })
      if (key === "createLinearGradient") return () => ({ addColorStop() {} })
      if (key in target) return target[key]
      return () => {}
    },
    set(target, key, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
}

function fakeCanvas(width = 1, height = 1) {
  const recording: Recording = { pictures: [], texts: [], closedPaths: 0, arcs: 0 }
  canvases.push(recording)
  const context = recordingContext(recording)
  return { width, height, getContext: () => context, toBlob: (done: (blob: Blob | null) => void) => done(null) }
}

beforeEach(() => {
  canvases = []
  vi.stubGlobal("Path2D", class { addPath() {} })
  vi.stubGlobal("DOMMatrix", class { scale() { return this } })
  vi.stubGlobal("OffscreenCanvas", class { constructor(width: number, height: number) { return fakeCanvas(width, height) } })
  vi.stubGlobal("document", { documentElement: { classList: { contains: () => false } }, createElement: () => fakeCanvas() })
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "", fontFamily: "sans-serif" }))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

let exported = 0

async function painted(objects: readonly PlacedObject[], showPinNumbers?: boolean): Promise<Recording> {
  canvases = []
  await exportPng({
    host: {} as Element,
    theme: `export-${exported++}`,
    objects,
    routes: [],
    grid: GRID,
    colorOf: () => "black",
    symbols: new SymbolRaster(),
    texts: new TextRaster(),
    textScale: 1,
    showPinNumbers,
    live: { parts: {}, lampsOf: () => undefined },
  })
  return { pictures: canvases[0].pictures, texts: canvases.flatMap((c) => c.texts), closedPaths: canvases.reduce((sum, c) => sum + c.closedPaths, 0), arcs: canvases.reduce((sum, c) => sum + c.arcs, 0) }
}

describe("the PNG export layers a board and a docked 7\" LCD as the field does (review, 2026-10-13)", () => {
  const doc = examples.find((e) => e.id === "open746-lcd")!.build(GRID)
  const board = doc.objects.find((o) => o.def === "open746i-c")!
  const lcd = doc.objects.find((o) => o.def === "lcd7-f")!

  it("the LCD's tail covers all forty contacts of P15, and with them the names the board prints there", () => {
    const body = bodyBounds(getDef("lcd7-f")!)
    const left = lcd.x + body.x * GRID
    const top = lcd.y + body.y * GRID
    const p15 = objectPins(board, GRID).filter((p) => p.pin.connector === "P15")
    expect(p15).toHaveLength(40)
    expect(p15.filter(({ point }) => !(point.x > left && point.x < left + body.w * GRID && point.y > top && point.y < top + body.h * GRID)).map((p) => p.pin.id)).toEqual([])
  })

  it("paints the board with its names once and its contacts above it", async () => {
    const alone = await painted([board])
    expect(alone.pictures.filter(image => image === BOARD_PICTURE || image === BOARD_PINS)).toEqual([BOARD_PICTURE, BOARD_PINS])
    expect(alone.texts.filter((text) => getDef("open746i-c")!.pins.some((p) => p.label === text))).toEqual([])
  })

  it("the LCD is painted over the board, whichever was placed first: boards lie under the wires and the other parts", async () => {
    const order = async (objects: readonly PlacedObject[]) => (await painted(objects)).pictures.map((image) => (image === BOARD_PICTURE ? "board" : image === BOARD_PINS ? "pins" : "lcd")).slice(0, 2)
    expect(await order([board, lcd])).toEqual(["board", "lcd"])
    expect(await order([lcd, board])).toEqual(["board", "lcd"])
  })
})

describe("the PNG export paints the wiring's marks through the field's own painter (findings 3.R5; verification)", () => {
  it("a T's dot and a dangling end reach the exported picture", async () => {
    const r1: PlacedObject = { id: "R1", def: "resistor", x: 0, y: 0, props: { ref: "R1" } }
    const r2: PlacedObject = { id: "R2", def: "resistor", x: 12 * GRID, y: 0, props: { ref: "R2" } }
    const pin = (o: PlacedObject, id: string) => objectPins(o, GRID).find((p) => p.pin.id === id)!.point
    const a = pin(r1, "2")
    const b = pin(r2, "1")
    const mid = { x: (a.x + b.x) / 2, y: a.y }
    const doc: Schematic = { objects: [r1, r2], wires: [{ id: "l", a, b: mid }, { id: "r", a: mid, b }, { id: "s", a: mid, b: { x: mid.x, y: mid.y + 3 * GRID } }], parts: {} }
    const w = wiringOf(new WireGraph(), doc)
    canvases = []
    await exportPng({ host: {} as Element, live: { parts: {}, lampsOf: () => undefined }, theme: `export-${exported++}`, objects: doc.objects, routes: w.routes, grid: GRID, colorOf: () => "black", symbols: new SymbolRaster(), texts: new TextRaster(), textScale: 1, marks: wireMarks(w.routes, w.dots, w.dangling, w.corners, () => "black", true) })
    expect.soft(canvases.reduce((sum, c) => sum + c.arcs, 0), "the dot and the open end, no white ring round the dot (the user, 2026-11-11)").toBe(2)
  })
})

it("exports physical package numbers only when enabled in View", async () => {
  const chip: PlacedObject = { id: "shift", def: "hc595", x: 0, y: 0, props: { ref: "U1" } }
  const off = await painted([chip])
  const on = await painted([chip], true)
  expect(off.texts).not.toContain("9")
  expect(on.texts.filter(s => /^\d+$/.test(s)).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
})

it("exports the sixteen numbers of the character LCD only when enabled in View", async () => {
  const lcd: PlacedObject = { id: "lcd", def: "lcd-1602", x: 0, y: 0, props: { ref: "DS1" } }
  const numbersOf = ({ texts }: Recording) => texts.filter(text => /^\d+$/.test(text)).map(Number)
  expect(numbersOf(await painted([lcd]))).toEqual([])
  expect(numbersOf(await painted([lcd], true))).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
})
