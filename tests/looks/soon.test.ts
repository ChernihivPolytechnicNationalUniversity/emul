import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Soon, type SoonProps } from "@/components/field/Soon"
import { SOON_BLUR_CELLS } from "@/components/field/body-paint"
import { shapeAt } from "@/components/field/soon-gesture"
import { decodeSoonDrawing, encodeSoonDrawing } from "@/docs/soon-drawing"
import { SOON_SHAPE_LIMIT, soonLayout } from "@/schematic/soon"
import { MM_PER_CELL } from "@/schematic/usb-connectors"

const standard = { width: 16.3, height: 15.4, angle: 0, label: "Ethernet", pxPerMm: 24 / 2.54 } as const
const render = (props: Partial<SoonProps> & { design?: string }) => renderToStaticMarkup(createElement(Soon, { ...standard, ...props }))
const occupied = [
  [16.3, 15.4, 0], [14.6, 20.2, 90], [14.2, 15.9, 0], [23.5, 6.3, 0], [8.3, 14.5, 0], [4.7, 3.8, 90],
] as const

describe("Soon pointer gestures in the local drawing plane", () => {
  const origin = { x: 27.4, y: 54.3 }
  const shape = { kind: "Ellipse", color: "Black", x1: 47.1, y1: 17.6, x2: 12.6, y2: 80.1 } as const

  it("keeps both spans and the grab point on a reversed shape all the way to the limits", () => {
    const move = (x: number, y: number) => shapeAt({ mode: "move", shape }, origin, { x, y })
    expect(move(-200, 250)).toEqual({ ...shape, x1: 34.5, x2: 0, y1: 37.5, y2: 100 })
    expect(move(201, -250)).toEqual({ ...shape, x1: 100, x2: 65.5, y1: 0, y2: 62.5 })
    expect(move(origin.x, origin.y)).toEqual(shape)
  })

  it("keeps the opposite endpoint still and crosses it one editor step at a time", () => {
    for (const mode of ["first", "last"] as const) {
      const fixed = mode === "first" ? { x: shape.x2, y: shape.y2 } : { x: shape.x1, y: shape.y1 }
      const grip = mode === "first" ? { x: shape.x1, y: shape.y1 } : { x: shape.x2, y: shape.y2 }
      for (const sign of [-1, 1]) {
        const next = shapeAt({ mode, shape }, grip, { x: fixed.x + sign * .1, y: fixed.y })
        expect(mode === "first" ? [next.x2, next.y2] : [next.x1, next.y1], `${mode} ${sign}`).toEqual([fixed.x, fixed.y])
        expect(Math.abs(next.x2 - next.x1), `${mode} ${sign}`).toBeCloseTo(.1)
        expect(Math.abs(next.y2 - next.y1), `${mode} ${sign}`).toBeCloseTo(.1)
        expect(decodeSoonDrawing(encodeSoonDrawing([next])), `${mode} ${sign}`).toEqual([next])
      }
    }
  })

  it("keeps lines exactly horizontal or vertical and never turns a narrow drag into a default stamp", () => {
    for (const kind of ["Line", "Rectangle", "Ellipse"] as const) {
      const draw = { mode: "draw", kind } as const
      const from = { x: 100, y: 100 }
      const thin = kind === "Line" ? 100 : 99.9
      expect(shapeAt(draw, from, { x: 70, y: 100 }), `${kind}`).toEqual({ kind, x1: 100, y1: 100, x2: 70, y2: thin })
      expect(shapeAt(draw, from, { x: 100, y: 40 }), `${kind}`).toEqual({ kind, x1: 100, y1: 100, x2: thin, y2: 40 })
    }
  })
})

describe("Soon reserves layout space independently of the simulated circuit", () => {
  it("uses the field blur in board units at every detail level without filtering the clock or text", () => {
    for (const [width, height, angle] of occupied) {
      for (const tier of ["full", "simple", "silhouette"] as const) {
        const svg = render({ width, height, angle, tier })
        expect(svg.match(/blur\([^)]+\)/g), `${width} ${height} ${angle}`).toEqual([`blur(${SOON_BLUR_CELLS * MM_PER_CELL}px)`])
        expect(svg, `${width} ${height} ${angle}`).toContain('data-blur="Grey"')
        expect(svg, `${width} ${height} ${angle}`).not.toMatch(/url\(|<filter|<mask|<image|\sid="/)
      }
    }
  })

  it("limits the blur colour to neutral tokens and rejects stale or injected paint", () => {
    const tones = ["Black", "Dark grey", "Grey", "Light grey"] as const
    const cases = tones.map(color => render({ color }))
    expect(new Set(cases.map(svg => svg.match(/<rect[^>]+data-blur="[^"]+"[^>]+fill="([^"]+)"/)?.[1])).size).toBe(4)
    for (const [i, svg] of cases.entries()) {
      expect(svg, `${i} ${svg}`).toContain(`data-blur="${tones[i]}"`)
      expect(svg, `${i} ${svg}`).toContain(">Ethernet</text>")
    }
    for (const color of ["Auto", "url(#node)", "__proto__", "constructor", ""]) {
      expect(render({ color } as SoonProps), color).toBe(render({}))
    }
  })

  it("blurs a bounded set of primitives together under one sharp upright badge", () => {
    const a = { kind: "Rectangle", x1: 7, y1: 90, x2: 21, y2: 10, color: "Black" } as const
    const b = { kind: "Ellipse", x1: 90, y1: 80, x2: 65, y2: 40 } as const
    const c = { kind: "Line", x1: 5, y1: 25, x2: 95, y2: 25, color: "Light grey" } as const
    const shapes = [a, b, c]
    for (const angle of [0, 90, 180, 270]) {
      const svg = render({ angle, shapes, color: "Dark grey" })
      expect(svg.match(/data-figure="[^"]+"/g), `${angle}`).toEqual(['data-figure="Rectangle"', 'data-figure="Ellipse"', 'data-figure="Line"'])
      expect(svg.match(/data-blur="[^"]+"/g), `${angle}`).toEqual(['data-blur="Black"', 'data-blur="Dark grey"', 'data-blur="Light grey"'])
      expect(svg.match(/blur\(/g), `${angle}`).toHaveLength(1)
      expect(svg.match(/data-badge=/g), `${angle}`).toHaveLength(1)
      expect(svg, `${angle}`).toContain(">Ethernet</text>")
      expect(svg, `${angle}`).not.toMatch(/NaN|Infinity|<text[^>]+rotate|<image|<use |<foreignObject|<script|tabindex|data-pin/)
    }
    expect(render({ shapes: [] })).toBe(render({}))
  })

  it("drops unsafe shapes, bounds coordinates and preserves the field preview budget", () => {
    const shape = { kind: "Rectangle", x1: -7, y1: 22, x2: 150, y2: 98 } as const
    const hostile = [{ ...shape, kind: "svg" }, { ...shape, x2: NaN }, null, { ...shape, y1: 98 }]
    expect(render({ shapes: hostile } as unknown as SoonProps)).toBe(render({}))
    const input = { ...shape, color: "url(#foreign)", onClick: "bad()", href: "unsafe" }
    const markup = render({ shapes: [input] } as unknown as SoonProps)
    expect(markup).toBe(render({ shapes: [{ ...shape, x1: 0, x2: 100 }] }))
    expect(render({ shapes: Array(1000).fill(shape) }).match(/data-figure=/g)).toHaveLength(SOON_SHAPE_LIMIT)
  })

  it("round trips every editable coordinate and colour through a Storybook-safe argument", () => {
    const shapes = [
      { kind: "Rectangle", x1: 0, y1: 0, x2: 27.1, y2: 100, color: "Black" },
      { kind: "Ellipse", x1: 41.5, y1: 2, x2: 5, y2: 49.6, color: "Light grey" },
      { kind: "Line", x1: 1, y1: 3, x2: 1, y2: 49.1 },
    ] as const
    const encoded = encodeSoonDrawing(shapes)
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeSoonDrawing(encoded)).toEqual(shapes)
    expect(decodeSoonDrawing("Rectangle-9-1-2-3-4_svg-0-1-2-3-4_Ellipse-0-bad-2-3-4")).toEqual([])
  })

  it("keeps the existing field thresholds and drops small lettering before the status symbol", () => {
    expect([0, 4.99, 5, 11.99, 12, 24].map(px => partTier("Soon",px))).toEqual(["silhouette", "silhouette", "simple", "simple", "full", "full"])
    const full = render({ tier: "full" })
    const simple = render({ tier: "simple" })
    const tiny = render({ tier: "silhouette" })
    expect.soft(full).toContain(">Ethernet</text>")
    expect.soft(full).toContain(">soon</text>")
    expect.soft(simple).toContain("data-clock=")
    expect.soft(simple + tiny).not.toContain("<text")
    expect.soft(tiny).not.toMatch(/<circle|<path/)
    const cost = (s: string) => s.match(/<(?:rect|path|circle|text|g)\b/g)?.length ?? 0
    expect.soft(cost(full)).toBeGreaterThan(cost(simple))
    expect.soft(cost(simple)).toBeGreaterThan(cost(tiny))
  })

  it("always draws the approved clock, even for stale Frame or Hatch input", () => {
    const baseline = render({})
    expect(baseline).toContain('data-soon="Clock"')
    expect(baseline).toContain("data-badge")
    expect(baseline).not.toMatch(/data-hatch|data-corners/)
    for (const design of ["Frame", "Clock", "Hatch"]) {
      const svg = render({ design })
      expect.soft(svg, design).toBe(baseline)
      expect.soft(svg, design).toContain('role="img"')
      expect.soft(svg, design).toContain('aria-label="Ethernet, drawing pending"')
      expect.soft(svg, design).not.toMatch(/tabindex|aria-pressed|data-pin|role="button"|data-pad|<image|<animate|<filter|<use |<foreignObject/)
    }
  })

  it("fits the six reviewed placements and the editor limits at every angle and scale", () => {
    const lettering: number[] = []
    for (const [width, height, angle] of [...occupied, [.3, 60, 270], [60, .3, 180], [.3, .3, 0], [60, 60, 315]]) {
      for (const zoom of [.1, .25, .5, 1, 3]) {
        const pxPerMm = standard.pxPerMm * zoom
        const spec = { width, height, angle, label: "Microphone", pxPerMm }
        const layout = soonLayout(spec)
        const { span, depth } = layout
        const radians = angle * Math.PI / 180
        const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians))
        expect.soft(span * c + depth * s, `${width} ${height} ${angle}`).toBeLessThanOrEqual(width + .000001)
        expect.soft(span * s + depth * c, `${width} ${height} ${angle}`).toBeLessThanOrEqual(height + .000001)
        if (layout.caption || layout.status) lettering.push(layout.font * pxPerMm)
        for (const design of ["Frame", "Clock", "Hatch"]) {
          const svg = render({ ...spec, design })
          expect.soft(svg, `${width} ${height} ${angle}`).toContain('data-soon="Clock"')
          expect.soft(svg, `${width} ${height} ${angle}`).not.toMatch(/NaN|undefined|Infinity|<text[^>]+rotate/)
          expect.soft(svg, `${width} ${height} ${angle}`).toContain('aria-label="Microphone, drawing pending"')
        }
      }
    }
    expect.soft(lettering.length).toBeGreaterThan(0)
    expect.soft(Math.min(...lettering), "smallest lettering, px").toBeGreaterThanOrEqual(11)
  })

  it("shows only a clock on a small microphone and restores the status text after zooming in", () => {
    const microphone = { width: 4.7, height: 3.8, angle: 90, label: "Microphone" }
    const small = render(microphone)
    expect(small).toContain("data-clock")
    expect(small).not.toContain("<text")
    expect(render({ ...microphone, pxPerMm: standard.pxPerMm * 3 })).toContain(">soon</text>")
  })

  it("preserves the full accessible name on truncation and treats the label as plain text", () => {
    const label = "<unsafe> " + "W".repeat(250)
    const svg = render({ label })
    expect(svg).not.toContain("<unsafe>")
    expect(svg).toContain("&lt;unsafe&gt; " + "W".repeat(250))
    expect(svg).toContain("…</text>")
    expect(render({ label: "  " })).toContain('aria-label="Drawing pending"')
    expect(render({ label: "  " })).toContain(">soon</text>")
    expect(render({ width: 0, height: -.1, angle: NaN, pxPerMm: Infinity })).not.toMatch(/NaN|Infinity|undefined|width="-|height="-/)
  })
})
