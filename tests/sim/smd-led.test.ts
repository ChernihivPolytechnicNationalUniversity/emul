import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SmdLed } from "@/components/field/SmdLed"
import { ledAppearance, ledHaloRadius, ledUnit } from "@/components/field/smd-led-detail"
import { partTier } from "@/schematic/detail"
import { caseSizes } from "@/schematic/part-standard"
import { ledBody, smdLed, smdLedColors, isSmdLed, type SmdLedSpec } from "@/schematic/smd-led"
import { partBox } from "@/schematic/printed-text"
import type { PartDef } from "@/schematic/types"

describe("SMD LED", () => {
  it("keeps the eleven approved emissions separate from the board theme", () => {
    expect.soft(Object.keys(smdLedColors)).toEqual([
      "red", "orange", "amber", "yellow", "yellow-green", "green", "cyan", "blue", "violet", "warm-white", "white",
    ])
    expect.soft(new Set(Object.values(smdLedColors)).size).toBe(11)
  })

  it("builds a standard board part with its original electrical identity and a rotatable footprint", () => {
    const part: PartDef = smdLed({ id: "L", x: 3, y: 5, color: "yellow", angle: 90, pin: "J2-15", mcu: "PB5" })
    expect.soft(part).toMatchObject({ type: "led", id: "L", label: "L", x: 3, y: 5, color: "#eab308", pin: "J2-15", mcu: "PB5" })
    expect.soft(isSmdLed(part)).toBe(true)
    expect.soft(partBox(part)!.w).toBeCloseTo(2 / 2.54)
    expect.soft(partBox(part)!.h).toBeCloseTo(1.25 / 2.54)
    const upright = smdLed({ id: "PWR", x: 3, y: 5, color: "green", lengthMm: 1.6, angle: 0 })
    expect.soft(partBox(upright)!.h).toBeCloseTo(1.6 / 2.54)
    expect.soft(partBox(upright)!.w).toBeCloseTo(0.8 / 2.54)
    expect.soft(isSmdLed({ type: "led", id: "L", label: "", color: "green", x: 0, y: 0 })).toBe(false)
    expect.soft(() => smdLed({ id: "L", x: 0, y: 0, color: "green", lengthMm: 0 })).toThrow(RangeError)
    expect.soft(() => smdLed({ id: "L", x: 0, y: 0, color: "green", widthMm: NaN })).toThrow(RangeError)
  })

  it("takes the width of the standard case nearest in length and keeps its proportions when drawn larger", () => {
    for (const [name, { width, height }] of Object.entries(caseSizes.SmdLed)) {
      expect.soft(ledBody(height), name).toEqual({ width, height })
      const beacon = ledBody(height, height * 1.5)
      expect.soft(beacon.height, name).toBeCloseTo(height * 1.5)
      expect.soft(beacon.width, name).toBeCloseTo(width * 1.5)
    }
  })

  const draw = (spec: Partial<SmdLedSpec>, tier: "full" | "simple" | "silhouette" = "full") =>
    renderToStaticMarkup(createElement(SmdLed, { part: smdLed({ id: "L", x: 0, y: 0, color: "green", printed: true, ...spec }), g: cells => cells * 2.54, level: 0, tier }))
  const boxes = (svg: string, feature: string) => [...svg.matchAll(new RegExp(`data-feature="${feature}" x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"`, "g"))]
    .map(([, ...sides]) => sides.map(Number))

  it("draws the case at its real width in every detail", () => {
    for (const { width, height } of Object.values(caseSizes.SmdLed)) for (const tier of ["full", "simple", "silhouette"] as const) {
      const [[, , w, h]] = boxes(draw({ lengthMm: height }, tier), "case")
      expect.soft(w / h, `${height} ${tier}`).toBeCloseTo(width / height)
      if (tier !== "full") expect.soft([w, h], `${height} ${tier}`).toEqual([expect.closeTo(width), expect.closeTo(height)])
    }
  })

  it.each(["full", "simple", "silhouette"] as const)("draws nothing but the case and the lens at %s", (tier) => {
    expect(draw({ lengthMm: 2 }, tier)).not.toMatch(/cathode|muted-foreground/)
  })

  it("keeps fractional rotations and wraps a complete turn", () => {
    const angleOf = (angle: number) => smdLed({ id: "PWR", color: "green", x: 0, y: 0, angle }).smd.angle
    expect.soft(angleOf(-22.5)).toBe(337.5)
    expect.soft(angleOf(810.25)).toBe(90.25)
    expect.soft(angleOf(360)).toBe(0)
    expect.soft(angleOf(NaN)).toBe(0)
  })

  it("encodes the lens in sRGB and keeps the core proportional to the light level", () => {
    const dim = ledAppearance(0.01)
    expect.soft(dim.glow).toBeCloseTo(0.09985282, 7)
    expect.soft(dim.level).toBe(0.01)
    expect.soft(ledAppearance(0.25).glow).toBeCloseTo(0.53709873, 7)
    expect.soft(ledAppearance(1.2).level).toBe(1)
    for (const brightness of [-1, 0, NaN, Infinity]) {
      expect.soft(ledAppearance(brightness)).toMatchObject({ level: 0, glow: 0 })
    }
  })

  it.each(["SmdLed", "BicolourLed", "AddressableLed"] as const)("%s keeps full detail down to five pixels per cell", kind => {
    expect.soft(partTier(kind, 11.99)).toBe("full")
    expect.soft(partTier(kind, 5)).toBe("full")
    expect.soft(partTier(kind, 4.99)).toBe("simple")
    expect.soft(partTier(kind, 3)).toBe("simple")
    expect.soft(partTier(kind, 2.99)).toBe("silhouette")
  })

  it("leaves the socket thresholds alone", () => {
    expect.soft(partTier("UsbConnector", 12)).toBe("full")
    expect.soft(partTier("UsbConnector", 11.99)).toBe("simple")
    expect.soft(partTier("UsbConnector", 5)).toBe("simple")
    expect.soft(partTier("UsbConnector", 4.99)).toBe("silhouette")
  })

  it("keeps the original radius from 100% up and loses less size than the board below it", () => {
    const unit = ledUnit(1.6)
    for (const zoom of [1, 1.25, 8]) expect.soft(ledHaloRadius(24 * zoom, unit)).toBe(24)
    let previous = 24
    for (const zoom of [.9, .5, .3, .2, .1]) {
      const radius = ledHaloRadius(24 * zoom, unit) * zoom
      expect.soft(radius).toBeGreaterThan(24 * zoom)
      expect.soft(radius).toBeLessThan(previous)
      previous = radius
    }
  })

  it("has no memory: any zoom path to the same scale ends in the same drawing", () => {
    for (const path of [[2.4, 3, 5], [192, 5], [4.99, 5], [2.99, 192, 5]]) expect.soft(path.map(px => partTier("SmdLed", px)).at(-1)).toBe("full")
    for (const path of [[192, 4.99], [2.99, 4.99]]) expect.soft(path.map(px => partTier("SmdLed", px)).at(-1)).toBe("simple")
  })

  it("is dark until a brightness arrives", () => {
    const css = readFileSync("src/components/field/SmdLed.css", "utf8")
    const base = /^\.smd-led \{([^}]*)\}/m.exec(css)![1]
    for (const name of new Set([...css.matchAll(/var\((--led-(?:level|glow))\)/g)].map((match) => match[1]))) {
      expect.soft(base, name).toContain(name + ": 0;")
    }
  })
})
