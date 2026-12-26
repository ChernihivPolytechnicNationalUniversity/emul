import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { UltrasonicTransducer } from "@/components/field/UltrasonicTransducer"
import { tiers, type Tier } from "@/schematic/detail"
import type { PartLabelSpec } from "@/schematic/part-label"
import { nearestCase } from "@/schematic/part-standard"
import { MESH_PITCH, MESH_REACH, MESH_WIRE, meshLines, transducerShapes, transducerSizes, type TransducerSize } from "@/schematic/ultrasonic-transducer"

const sizes = Object.keys(transducerSizes) as TransducerSize[]
const label: PartLabelSpec = { text: "T", size: 1.5, side: "bottom", gap: .5, offset: 0, angle: 0 }
const render = (tier: Tier, size: TransducerSize = "Ø 16", angle = 0, caption?: PartLabelSpec) =>
  renderToStaticMarkup(createElement(UltrasonicTransducer, { name: "T", package: size, angle, tier, label: caption }))
const roles = (svg: string) => [...svg.matchAll(/data-feature="([\w-]+)"/g)].map(([, role]) => role)

describe("open 40 kHz transducer cans", () => {
  it("keeps the diameters printed in the Pro-Wave catalogue", () => {
    expect(transducerSizes).toEqual({ "Ø 10": 9.7, "Ø 13": 12.7, "Ø 16": 16.2, "Ø 18": 18.2, "Ø 24": 24 })
    for (const size of sizes) expect.soft(nearestCase("UltrasonicTransducer", transducerSizes[size], transducerSizes[size])).toMatchObject({ name: size, standard: true })
  })
  it.each(sizes)("%s nests the rim and the mesh inside the can at every tier", size => {
    for (const tier of tiers) {
      const radii = transducerShapes(size, tier).map(shape => shape.r)
      expect.soft(radii[0] * 2).toBe(transducerSizes[size])
      expect.soft(radii).toEqual(radii.toSorted((a, b) => b - a))
      expect.soft(new Set(radii).size).toBe(radii.length)
      expect.soft(radii.at(-1)).toBeGreaterThan(0)
    }
  })
  it("draws both mesh directions on an even pitch and ends every wire on the opening", () => {
    for (const radius of [3, 6.45, 9]) {
      const lines = meshLines(radius)
      const falling = lines.filter(([x1, y1, x2, y2]) => (x2 - x1) * (y2 - y1) > 0)
      expect.soft(falling.length * 2).toBe(lines.length)
      for (const [x1, y1, x2, y2] of lines) {
        expect.soft(Math.hypot(x1, y1)).toBeCloseTo(radius)
        expect.soft(Math.hypot(x2, y2)).toBeCloseTo(radius)
        expect.soft(Math.abs(x2 - x1)).toBeCloseTo(Math.abs(y2 - y1))
      }
      const offsets = falling.map(([x1, y1]) => (y1 - x1) / Math.SQRT2).sort((a, b) => a - b)
      for (let i = 1; i < offsets.length; i++) expect.soft(offsets[i] - offsets[i - 1]).toBeCloseTo(MESH_PITCH)
      expect.soft(radius - offsets.at(-1)!).toBeLessThanOrEqual(MESH_PITCH)
    }
  })
  it("draws the released 16 mm can: radii, bands, mesh pitch and wire", () => {
    const scale = 8 / (transducerSizes["Ø 16"] / 2)
    expect(transducerShapes("Ø 16", "full").map(({ r, band }) => [+(r * scale).toFixed(3), band]))
      .toEqual([[8, .1], [6.9, .12], [6.5, 0], [4.6, .1], [3.3, .12], [2.8, 0]])
    expect([MESH_REACH * 8, MESH_PITCH, MESH_WIRE]).toEqual([6.45, .705, .102])
    expect(meshLines(6.45)).toHaveLength(38)
  })
  it("lays a light mesh over the inner rings of a light can", () => {
    const svg = render("full")
    expect(roles(svg).at(-1)).toBe("mesh")
    expect(new Set([...svg.matchAll(/fill="([^"]+)"/g)].map(([, fill]) => fill))).toEqual(new Set(["var(--muted)", "var(--card)", "none"]))
    expect(svg).not.toContain("var(--foreground)")
  })
  it("only adds features from silhouette to full", () => {
    expect(roles(render("silhouette"))).toEqual(["case"])
    expect(roles(render("simple"))).toEqual(["case", "rim", "cone", "disc"])
    expect(roles(render("full"))).toEqual(["case", "rim", "opening", "cone", "disc", "centre", "mesh"])
  })
  it("shows every parameter in the drawing", () => {
    for (const tier of tiers) expect.soft(new Set(sizes.map(size => render(tier, size))).size).toBe(sizes.length)
    expect(render("full", "Ø 16", 30)).toContain("rotate(30)")
    expect(render("full", "Ø 16", 0, label)).toContain(">T</text>")
    for (const tier of ["simple", "silhouette"] as const) expect.soft(render(tier, "Ø 16", 0, label)).not.toContain("<text")
  })
  it("uses tokens alone and never prints a broken number", () => {
    for (const size of sizes) for (const tier of tiers) {
      expect.soft(render(tier, size, 37.5, label)).not.toMatch(/NaN|undefined|Infinity|#[\da-f]{3}|rgb\(|oklch\(\d/i)
    }
  })
  it("refuses an unknown size", () => {
    for (const size of ["Ø 12", "toString"]) expect.soft(() => transducerShapes(size as TransducerSize, "full")).toThrow(RangeError)
  })
})
