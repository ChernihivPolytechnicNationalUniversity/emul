import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { IcPackage } from "@/components/field/IcPackage"
import { icBanks, icPackageExamples, icPackagePitch, icPackageTier, icPackageSize, icPackagePrint, type IcPackageSpec } from "@/schematic/ic-package"

const reference = [
  ["Black Pill U1", "Leadless", 48, 7.6, 7.6],
  ["Core746I U1", "Four sides", 176, 26.6, 26.6],
  ["Netduino U5", "Two sides", 28, 10.2, 7.8],
  ["Uno ZU4", "DIP socket", 28, 35.5, 6.4],
  ["Uno U1", "SOT-223", 3, 6.5, 6.8],
  ["Netduino U1", "DPAK", 3, 6.6, 9.6],
] as const

const draw = (part: IcPackageSpec, tier: "full" | "simple" | "silhouette") => renderToStaticMarkup(createElement(IcPackage, {
  part, tier, name: "U1", angle: 135, mirror: true,
  print: { first: "A<", second: "B&", scale: 100, angle: -135 },
  label: { text: "U1", side: "right", gap: .45, offset: 0, size: 1.1, angle: 0 },
}))

describe("physical packages in the eight-board inventory", () => {
  it.each(reference)("%s retains the terminal count, projected envelope and pin-one mark", (id, layout, pins, width, height) => {
    const part = icPackageExamples[id]
    expect.soft(part).toMatchObject({ layout, width, height, pins })
    const svg = draw(part, "full")
    expect.soft(svg).toContain(`data-pins="${pins}"`)
    expect.soft(svg.match(/data-feature="lead"/g)).toHaveLength(id === "Core746I U1" ? 64 : pins)
    expect.soft(svg.match(/data-feature="case"/g)).toHaveLength(1)
    expect.soft(svg.match(/data-feature="index"/g)).toHaveLength(1)
    expect.soft(svg.match(/data-feature="print"/g)).toHaveLength(2)
    expect.soft(svg.match(/data-feature="label"/g)).toHaveLength(1)
    expect.soft(svg).toContain("A&lt;")
    expect.soft(svg).toContain("B&amp;")
    expect.soft(svg).toContain('transform="scale(-1 1)"')
    expect.soft(svg).not.toMatch(/NaN|Infinity|tabindex|data-pin=/)
    const pitch = icPackagePitch(part)
    expect.soft(icPackageTier(part, 2 / pitch)).toBe("full")
    expect.soft(icPackageTier(part, 1.999 / pitch)).not.toBe("full")
    for (const tier of ["simple", "silhouette"] as const) {
      const small = draw(part, tier)
      expect.soft(small).toContain('data-feature="case"')
      expect.soft(small).not.toMatch(/data-feature="lead"|<text|NaN|Infinity/)
    }
  })

  it("keeps all four rows centred over their original span with room for a pixel between Core746I strokes at 25%", () => {
    const part = icPackageExamples["Core746I U1"]
    const rows = icBanks(part)
    expect.soft(rows.map(row => row.angle)).toEqual([0, 90, 180, 270])
    for (const row of rows) {
      expect.soft(row.count).toBe(16)
      expect.soft(row.pitch * row.count).toBeCloseTo(26.6 * .62)
      expect.soft(row.edge).toBe(13.3)
    }
    const leads = [...draw(part, "full").matchAll(/data-feature="lead" x="([^"]+)" y="[^"]+" width="([^"]+)"/g)]
    const [first, second, last] = [leads[0], leads[1], leads[15]]
    expect.soft(Number(first[1]) + Number(last[1]) + Number(last[2])).toBeCloseTo(0)
    const gap = Number(second[1]) - Number(first[1]) - Number(first[2])
    expect.soft(gap * 6 / 2.54).toBeGreaterThanOrEqual(1)
  })

  it("limits only four-sided lead drawings, including uneven counts and rectangular cases", () => {
    const part = { ...icPackageExamples["Core746I U1"], height: 18 }
    for (const pins of [63, 64, 65, 100, 144, 176, 208]) {
      const rows = icBanks({ ...part, pins })
      expect.soft(rows.map(row => row.count)).toEqual([16, 16, 16, pins === 63 ? 15 : 16])
      expect.soft(rows[1].count * rows[1].pitch).toBeCloseTo(18 * .62)
      const svg = draw({ ...part, pins }, "full")
      expect.soft(svg).toContain(`data-pins="${pins}"`)
      expect.soft(svg.match(/data-feature="lead"/g)).toHaveLength(Math.min(pins, 64))
    }
    for (const layout of ["Leadless", "Two sides"] as const) {
      expect.soft(draw({ ...part, layout }, "full").match(/data-feature="lead"/g)).toHaveLength(176)
    }
  })

  it("resolves separate strokes on Black Pill down to 43% and Core746I down to 21%", () => {
    for (const [name, zoom] of [["Black Pill U1", 43], ["Core746I U1", 21]] as const) {
      expect.soft(icPackageTier(icPackageExamples[name], zoom * .24 / 2.54)).toBe("full")
      expect.soft(icPackageTier(icPackageExamples[name], (zoom - 1) * .24 / 2.54)).toBe("simple")
    }
  })

  it("fits the Uno socket and keeps the CAD 2.54 mm pitch", () => {
    const part = icPackageExamples["Uno ZU4"]
    expect.soft(icPackagePitch(part)).toBe(2.54)
    expect.soft(icPackageSize(part)).toEqual({ width: 36, height: 9.1 })
  })

  it("fits rotated and displaced print in its own inset", () => {
    for (const part of Object.values(icPackageExamples)) for (const angle of [0, 45, 135, 180, 270]) {
      const mark = { first: "STM32F746IGT6", second: "A000066", scale: 70, angle, x: 100, y: -100 }
      const print = icPackagePrint(part, mark)!
      expect.soft(print.size).toBeGreaterThan(0)
      expect.soft(Math.abs(print.x) + print.width / 2).toBeLessThanOrEqual(part.width / 2)
      expect.soft(Math.abs(print.y) + print.height / 2).toBeLessThanOrEqual(part.height / 2)
      expect.soft(icPackagePrint(part, { ...mark, first: "", second: "" })).toBeNull()
    }
  })

  it("rejects bad counts, cases and out-of-contract geometry in reusable parts", () => {
    const reference = icPackageExamples["Black Pill U1"]
    for (const input of [{ pins: 0 }, { pins: 3.1 }, { pins: 209 }, { width: 0 }, { height: NaN }, { layout: "DPAK" }, { layout: "unknown" }, { color: "Yellow" }]) {
      expect.soft(() => draw({ ...reference, ...input } as IcPackageSpec, "full")).toThrow()
    }
  })
})
