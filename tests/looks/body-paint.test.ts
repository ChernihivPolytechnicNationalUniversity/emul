import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { paintShape } from "@/components/field/body-paint"
import type { FieldPalette } from "@/components/field/field-palette"
import { allDefs } from "@/schematic/registry"
import type { BodyShape } from "@/schematic/types"

const GRID = 24
const HAIRLINE_PX = 1

type Soon = Extract<BodyShape, { type: "soon" }>
type Drawn = { text: string; font: string }
type Recording = { strokes: number[]; drawn: Drawn[] }

const reserved = allDefs().flatMap((def) => def.body.filter((s): s is Soon => s.type === "soon").map((s) => [def.id, s.label, s] as const))

function recordingContext(recording: Recording): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = { font: "", lineWidth: 1 }
  return new Proxy(state, {
    get(target, key) {
      if (key === "stroke") return () => recording.strokes.push(target.lineWidth as number)
      if (key === "fillText") return (text: string) => recording.drawn.push({ text, font: target.font as string })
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

let canvases: Recording[] = []

function fakeCanvas(width = 1, height = 1) {
  const recording: Recording = { strokes: [], drawn: [] }
  canvases.push(recording)
  const context = recordingContext(recording)
  return { width, height, getContext: () => context, toDataURL: () => "data:image/png;base64," }
}

const palette = (theme: string): FieldPalette => ({
  theme,
  body: {
    board: { fill: "white", stroke: "grey" },
    zone: { fill: "lightgrey", stroke: "grey" },
    chip: { fill: "black", stroke: "black" },
    connector: { fill: "silver", stroke: "grey" },
    foreground: { fill: "black", stroke: "black" },
    none: { fill: null, stroke: "grey" },
    grip: { fill: null, stroke: null },
  },
  pinMark: { power: "red", gnd: "black", analog: "orange", digital: "black", node: "black", nc: "grey" },
  symbolStroke: "black",
  mutedStroke: "grey",
  text: { plain: "black", muted: "grey", inverse: "white", mono: "monospace", sans: "sans-serif" },
})

describe("the raster picture of a reserved area", () => {
  beforeEach(() => {
    vi.stubGlobal("Path2D", class { addPath() {} })
    vi.stubGlobal("DOMMatrix", class { scale() { return this } })
    vi.stubGlobal("OffscreenCanvas", class { constructor(width: number, height: number) { return fakeCanvas(width, height) } })
    vi.stubGlobal("document", { documentElement: { classList: { contains: () => false } }, createElement: () => fakeCanvas() })
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("strokes its outlines one canvas pixel wide and adds no badge or word of its own", () => {
    expect(reserved.length).toBeGreaterThan(0)
    for (const [id, label, soon] of reserved) {
      canvases = []
      const field: Recording = { strokes: [], drawn: [] }
      paintShape(recordingContext(field), soon, GRID, 1, palette(`hairline-${id}-${label}`))
      expect.soft(new Set(canvases[0]?.strokes), `${id} ${label}`).toEqual(new Set([HAIRLINE_PX]))
      expect.soft(field, `${id} ${label}: the board's own drawing carries them`).toEqual({ strokes: [], drawn: [] })
    }
  })
})
