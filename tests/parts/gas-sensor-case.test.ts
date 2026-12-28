import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { GasSensor } from "@/components/field/GasSensor"
import { tiers, type Tier } from "@/schematic/detail"
import { gasSensorDrawing, gasSensorPlastics, gasSensorSizes, type GasSensorPlastic, type GasSensorSize } from "@/schematic/gas-sensor"
import type { PartLabelSpec } from "@/schematic/part-label"
import { standardCase } from "@/schematic/part-standard"

const sizes = Object.keys(gasSensorSizes) as GasSensorSize[]
const plastics = Object.keys(gasSensorPlastics) as GasSensorPlastic[]
const label: PartLabelSpec = { text: "MQ-2", size: 1.5, side: "bottom", gap: .5, offset: 0, angle: 0 }
const render = (tier: Tier, size: GasSensorSize = "Ø 19", plastic: GasSensorPlastic = "Black", angle = 0, caption?: PartLabelSpec) =>
  renderToStaticMarkup(createElement(GasSensor, { name: "MQ", package: size, plastic, angle, tier, label: caption }))
const features = (svg: string) => [...svg.matchAll(/data-feature="([\w-]+)"/g)].map(([, role]) => role)

describe("MQ gas sensor cases", () => {
  it("keeps the makers' diameters and pin counts", () => {
    expect(gasSensorSizes).toEqual({ "Ø 9.4": 9.4, "Ø 16": 16, "Ø 16.7": 16.7, "Ø 19": 19 })
    for (const size of sizes) expect.soft(standardCase("GasSensor", { width: gasSensorSizes[size], height: gasSensorSizes[size], pins: size === "Ø 9.4" ? 3 : 6 })?.name, `${size}`).toBe(size)
  })
  it.each(sizes)("%s keeps every feature inside the case", size => {
    const radius = gasSensorSizes[size] / 2
    for (const tier of tiers) {
      const { rings, mesh, holes } = gasSensorDrawing(size, "Black", tier)
      const radii = rings.map(({ r }) => r)
      expect.soft(radii[0], `${tier}`).toBe(radius)
      expect.soft(radii, `${tier}`).toEqual(radii.toSorted((a, b) => b - a))
      expect.soft(new Set(radii).size, `${tier}`).toBe(radii.length)
      expect.soft([undefined, rings.find(({ role }) => role === "opening")?.r], "a mesh fills the opening").toContain(mesh)
      for (const { x, y, r } of holes) expect.soft(Math.hypot(x, y) + r, `${tier} ${x} ${y}`).toBeLessThan(radius)
    }
  })
  it("paints the red token on the Ø 16.7 case alone", () => {
    for (const tier of tiers) {
      expect.soft(render(tier, "Ø 16.7", "Red"), `${tier}`).toContain("var(--sensor-red)")
      expect.soft(render(tier, "Ø 16.7", "Black"), `${tier}`).not.toContain("var(--sensor-red)")
      for (const size of sizes.filter(size => size !== "Ø 16.7")) expect.soft(render(tier, size, "Red"), `${tier} ${size}`).toBe(render(tier, size, "Black"))
    }
  })
  it("adds features from silhouette to full", () => {
    for (const size of sizes) {
      const [least, middle, most] = tiers.map(tier => features(render(tier, size)))
      expect.soft(least, `${size}`).toEqual(["case"])
      expect.soft(middle.length, `${size}`).toBeGreaterThan(least.length)
      expect.soft(most.length, `${size}`).toBeGreaterThan(middle.length)
      expect.soft(middle.every(role => most.includes(role)), `${size}`).toBe(true)
    }
    expect(features(render("full", "Ø 16")).filter(role => role === "hole")).toHaveLength(4)
    expect(features(render("full", "Ø 9.4"))).toContain("tab")
    expect(sizes.filter(size => features(render("full", size)).includes("mesh"))).toEqual(["Ø 9.4", "Ø 16.7", "Ø 19"])
  })
  it("shows every parameter in the drawing", () => {
    for (const tier of tiers) expect.soft(new Set(sizes.map(size => render(tier, size))).size, `${tier}`).toBe(sizes.length)
    expect(render("full", "Ø 19", "Black", 30)).toContain("rotate(30)")
    expect(render("full", "Ø 19", "Black", 0, label)).toContain(">MQ-2</text>")
    for (const tier of ["simple", "silhouette"] as const) expect.soft(render(tier, "Ø 19", "Black", 0, label), `${tier}`).not.toContain("<text")
  })
  it("uses tokens alone and never prints a broken number", () => {
    for (const size of sizes) for (const plastic of plastics) for (const tier of tiers)
      expect.soft(render(tier, size, plastic, 37.5, label), `${size} ${plastic} ${tier}`).not.toMatch(/NaN|undefined|Infinity|#[\da-f]{3}|rgb\(|oklch\(\d/i)
  })
  it("refuses an unknown size or plastic", () => {
    for (const size of ["Ø 12", "toString"]) expect.soft(() => gasSensorDrawing(size as GasSensorSize, "Black", "full"), size).toThrow(RangeError)
    for (const plastic of ["Blue", "toString"]) expect.soft(() => gasSensorDrawing("Ø 19", plastic as GasSensorPlastic, "full"), plastic).toThrow(RangeError)
  })
})
