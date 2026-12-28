import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SolderBridge } from "@/components/field/SolderBridge"
import { ZeroOhmLink } from "@/components/field/ZeroOhmLink"
import { ZeroOhmSelector } from "@/components/field/ZeroOhmSelector"
import { bridgeShapes, linkShapes, selectorShapes, zeroPrint } from "@/schematic/fixed-link"
import { rotatedSize } from "@/schematic/part-label"
import { caseFault } from "@/schematic/part-standard"

const tiers = ["full", "simple", "silhouette"] as const
const selector = { width: 4.15, height: 1.3 }
const link = { width: 2.4, height: 1.2 }
const boot = { width: 3.81, height: 1.52 }
const zero = { angle: 0, scale: 100 }

describe("Open746I-C H6–H12, Nucleo SB7 and H405 BOOT", () => {
  it("keeps the studio's tier boundaries on both sides of each transition", () => {
    const zoom = [0, 4.99, 5, 5.99, 6, 9.99, 10, 13.99, 14, 100]
    expect.soft(zoom.map(px => partTier("ZeroOhmSelector", px))).toEqual([
      "silhouette", "silhouette", "silhouette", "silhouette", "simple", "simple", "simple", "simple", "full", "full",
    ])
    for (const kind of ["ZeroOhmLink", "SolderBridge"] as const) {
      expect.soft(zoom.map(px => partTier(kind, px)), `${kind}`).toEqual([
        "silhouette", "silhouette", "simple", "simple", "simple", "simple", "full", "full", "full", "full",
      ])
    }
  })

  it("retains all three lands and moves both end caps and the zero together in Detail C", () => {
    for (const right of [true, false]) {
      const parts = selectorShapes(selector, right, "full").filter(p => p.kind === "rect")
      const lands = parts.filter(p => p.role === "land")
      const body = parts.find(p => p.role === "chip")!
      const ends = parts.filter(p => p.role === "termination")
      expect.soft(lands, `${right}`).toHaveLength(3)
      expect.soft([lands[1].x, lands[0].x + lands[2].x], "evenly about the middle").toEqual([expect.closeTo(0), expect.closeTo(0)])
      // 0603: 1.6 × 0.8 mm (Yageo RC)
      expect.soft(body, `${right}`).toMatchObject({ width: expect.closeTo(1.6), height: expect.closeTo(.8) })
      const centre = body.x
      expect.soft(Math.sign(centre), `${right}`).toBe(right ? 1 : -1)
      expect.soft(ends, `${right}`).toHaveLength(2)
      expect.soft(ends[0].x + ends[1].x, "one cap on each end").toBeCloseTo(2 * centre)
      const joined = right ? lands.slice(1) : lands.slice(0, 2)
      for (const land of joined) expect.soft(Math.abs(land.x - centre) < (land.width + body.width) / 2, `${right} ${land.kind}`).toBe(true)
      expect.soft(zeroPrint(selector, right, zero).x, `${right}`).toBeCloseTo(centre)
      expect.soft(selectorShapes(selector, right, "simple").map(p => p.role), `${right}`).toEqual(["frame", "chip"])
      expect.soft(selectorShapes(selector, right, "silhouette").map(p => p.role), `${right}`).toEqual(["chip"])
    }
  })

  it("fits a standard 0603 chip on both footprints", () => {
    for (const parts of [selectorShapes(selector, true, "full"), linkShapes(link, true, "full")]) {
      const chip = parts.find(p => p.role === "chip")!
      if (chip.kind !== "rect") throw Error("The chip must be a rectangle")
      expect.soft(caseFault("ChipResistor", chip)).toBeUndefined()
      expect.soft(chip.width).toBeCloseTo(1.6, 0)
    }
  })

  it("removing a two-pad 0 Ω device leaves the lands and removes the chip marking in every tier", () => {
    const land = (fitted: boolean, tier: "full" | "simple") => linkShapes(link, fitted, tier).find(s => s.role === "land")
    for (const tier of ["full", "simple"] as const) expect.soft(land(true, tier), `${tier} pads stay in place`).toEqual(land(false, tier))
    for (const tier of tiers) {
      const on = linkShapes(link, true, tier)
      const off = linkShapes(link, false, tier)
      expect.soft(on.some(s => s.role === "chip"), `${tier}`).toBe(true)
      expect.soft(off.some(s => s.role === "land"), `${tier}`).toBe(true)
      expect.soft(off.some(s => s.role === "chip" || s.role === "termination"), `${tier}`).toBe(false)
      for (const fitted of [false, true]) {
        const svg = renderToStaticMarkup(createElement(ZeroOhmLink, { ...link, tier, value: fitted, print: zero, angle: 90 }))
        expect.soft(svg.includes(">0</text>"), `${tier} ${fitted}`).toBe(fitted && tier === "full")
        expect.soft(svg, `${tier} ${fitted}`).toContain('data-pair="' + (fitted ? "1-2" : "open") + '"')
        expect.soft(svg, `${tier} ${fitted}`).toContain("rotate(90)")
      }
    }
  })

  it("preserves exactly one joined pair on BOOT and a visible open gap on two pads", () => {
    for (const tier of tiers) {
      const right = bridgeShapes(boot, 3, true, tier)
      const left = bridgeShapes(boot, 3, false, tier)
      expect.soft(left, `${tier}`).not.toEqual(right)
      expect.soft(left.filter(p => p.role === "joint"), `${tier}`).toHaveLength(1)
      expect.soft(right.filter(p => p.role === "joint"), `${tier}`).toHaveLength(1)
      const open = bridgeShapes(link, 2, false, tier)
      expect.soft(open.some(p => p.role === "joint"), `${tier}`).toBe(false)
      expect.soft(open, `${tier}`).not.toEqual(bridgeShapes(link, 2, true, tier))
      for (const pads of [2, 3] as const) for (const active of [false, true]) {
        const pair = pads === 3 ? active ? "2-3" : "1-2" : active ? "1-2" : "open"
        const svg = renderToStaticMarkup(createElement(SolderBridge, { ...boot, pads, value: active, tier, mirror: true }))
        expect.soft(svg, `${tier} ${pads} ${active}`).toContain('data-pair="' + pair + '"')
        expect.soft(svg, `${tier} ${pads} ${active}`).not.toMatch(/data-shunt|data-pin|data-post|tabindex|>0<|NaN|Infinity/)
      }
    }
  })

  it("keeps the zero inside the part at every editable angle and removes it below Full", () => {
    for (const angle of [-180, -125, -90, 0, 30, 90, 180]) for (const scale of [25, 100]) {
      for (const right of [true, false, undefined]) {
        const { x, size } = zeroPrint(selector, right, { angle, scale })
        const printed = rotatedSize(size, size, angle)
        expect.soft(printed.width, `${angle} ${scale}`).toBeLessThanOrEqual(selector.width * (right === undefined ? 1 : .5))
        expect.soft(printed.height, `${angle} ${scale}`).toBeLessThanOrEqual(selector.height)
        expect.soft(Math.abs(x) * 2 + printed.width, `${angle} ${scale}`).toBeLessThan(selector.width)
      }
    }
    for (const tier of tiers) for (const right of [false, true]) {
      const svg = renderToStaticMarkup(createElement(ZeroOhmSelector, { ...selector, tier, value: right, mirror: true, print: zero }))
      expect.soft(svg, `${tier} ${right}`).toContain('data-pair="' + (right ? "2-3" : "1-2") + '"')
      expect.soft(svg.includes(">0</text>"), `${tier} ${right}`).toBe(tier === "full")
      expect.soft(svg, `${tier} ${right}`).not.toMatch(/data-post|data-pin|tabindex|NaN|Infinity/)
    }
  })

  it("rejects non-finite, negative and zero footprint dimensions, unsupported pad counts and invalid print", () => {
    for (const bad of [NaN, Infinity, 0, -5]) for (const axis of ["width", "height"]) {
      const shape = { ...link, [axis]: bad }
      expect.soft(() => selectorShapes(shape, false, "full"), `${bad} ${axis}`).toThrow(RangeError)
      expect.soft(() => linkShapes(shape, false, "full"), `${bad} ${axis}`).toThrow(RangeError)
      expect.soft(() => bridgeShapes(shape, 2, false, "full"), `${bad} ${axis}`).toThrow(RangeError)
    }
    for (const n of [1, 4, 2.5, NaN]) expect.soft(() => bridgeShapes(boot, n as 2, false, "full"), `${n}`).toThrow(RangeError)
    for (const scale of [0, 24, 101, NaN]) expect.soft(() => zeroPrint(link, undefined, { scale, angle: 0 }), `${scale}`).toThrow(RangeError)
  })
})
