import { partTier } from "@/schematic/detail"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SolderBridge } from "@/components/field/SolderBridge"
import { ZeroOhmLink } from "@/components/field/ZeroOhmLink"
import { ZeroOhmSelector } from "@/components/field/ZeroOhmSelector"
import { bridgeShapes, linkShapes, selectorShapes, zeroPrint } from "@/schematic/fixed-link"
import { rotatedSize } from "@/schematic/part-label"

const tiers = ["full", "simple", "silhouette"] as const
const selector = { width: 3.5, height: 1.2 }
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
      expect.soft(zoom.map(px => partTier(kind, px))).toEqual([
        "silhouette", "silhouette", "simple", "simple", "simple", "simple", "full", "full", "full", "full",
      ])
    }
  })

  it("retains all three lands and moves both end caps and the zero together in Detail C", () => {
    for (const right of [true, false]) {
      const parts = selectorShapes(selector, right, "full")
      const lands = parts.filter(p => p.role === "land")
      const body = parts.find(p => p.role === "chip")!
      const ends = parts.filter(p => p.role === "termination")
      expect.soft(lands).toMatchObject([-.328 * selector.width, 0, .328 * selector.width].map(x => ({ kind: "rect", x })))
      const centre = (right ? 1 : -1) * .164 * selector.width
      expect.soft(body).toMatchObject({ x: centre, width: .59 * selector.width, height: .69 * selector.height })
      expect.soft(ends).toMatchObject([-1, 1].map(sign => ({ kind: "rect", x: ((right ? .164 : -.164) + sign * .24) * selector.width })))
      expect.soft(zeroPrint(selector, right, zero).x).toBe(centre)
      expect.soft(selectorShapes(selector, right, "simple").map(p => p.role)).toEqual(["frame", "chip"])
      expect.soft(selectorShapes(selector, right, "silhouette").map(p => p.role)).toEqual(["chip"])
    }
  })

  it("removing a two-pad 0 Ω device leaves the lands and removes the chip marking in every tier", () => {
    for (const tier of tiers) {
      const on = linkShapes(link, true, tier)
      const off = linkShapes(link, false, tier)
      expect.soft(on.some(s => s.role === "chip")).toBe(true)
      expect.soft(off.some(s => s.role === "land")).toBe(true)
      if (tier !== "silhouette") {
        expect.soft(on.find(s => s.role === "land"), `${tier} pads stay in place`).toEqual(off.find(s => s.role === "land"))
      }
      expect.soft(off.some(s => s.role === "chip" || s.role === "termination")).toBe(false)
      for (const fitted of [false, true]) {
        const svg = renderToStaticMarkup(createElement(ZeroOhmLink, { ...link, tier, value: fitted, print: zero, angle: 90 }))
        expect.soft(svg.includes(">0</text>")).toBe(fitted && tier === "full")
        expect.soft(svg).toContain('data-pair="' + (fitted ? "1-2" : "open") + '"')
        expect.soft(svg).toContain("rotate(90)")
      }
    }
  })

  it("preserves exactly one joined pair on BOOT and a visible open gap on two pads", () => {
    for (const tier of tiers) {
      const right = bridgeShapes(boot, 3, true, tier)
      const left = bridgeShapes(boot, 3, false, tier)
      expect.soft(left).not.toEqual(right)
      expect.soft(left.filter(p => p.role === "joint")).toHaveLength(1)
      expect.soft(right.filter(p => p.role === "joint")).toHaveLength(1)
      const open = bridgeShapes(link, 2, false, tier)
      expect.soft(open.some(p => p.role === "joint")).toBe(false)
      expect.soft(open).not.toEqual(bridgeShapes(link, 2, true, tier))
      for (const pads of [2, 3] as const) for (const active of [false, true]) {
        const pair = pads === 3 ? active ? "2-3" : "1-2" : active ? "1-2" : "open"
        const svg = renderToStaticMarkup(createElement(SolderBridge, { ...boot, pads, value: active, tier, mirror: true }))
        expect.soft(svg).toContain('data-pair="' + pair + '"')
        expect.soft(svg).not.toMatch(/data-shunt|data-pin|data-post|tabindex|>0<|NaN|Infinity/)
      }
    }
  })

  it("keeps the zero inside the part at every editable angle and removes it below Full", () => {
    for (const angle of [-180, -125, -90, 0, 30, 90, 180]) for (const scale of [25, 100]) {
      for (const right of [true, false, undefined]) {
        const { x, size } = zeroPrint(selector, right, { angle, scale })
        const printed = rotatedSize(size, size, angle)
        expect.soft(printed.width).toBeLessThanOrEqual(selector.width * (right === undefined ? .46 : .33) + 1e-9)
        expect.soft(printed.height).toBeLessThanOrEqual(selector.height * (right === undefined ? .53 : .54) + 1e-9)
        expect.soft(Math.abs(x) * 2 + printed.width).toBeLessThan(selector.width)
      }
    }
    for (const tier of tiers) for (const right of [false, true]) {
      const svg = renderToStaticMarkup(createElement(ZeroOhmSelector, { ...selector, tier, value: right, mirror: true, print: zero }))
      expect.soft(svg).toContain('data-pair="' + (right ? "2-3" : "1-2") + '"')
      expect.soft(svg.includes(">0</text>")).toBe(tier === "full")
      expect.soft(svg).not.toMatch(/data-post|data-pin|tabindex|NaN|Infinity/)
    }
  })

  it("rejects non-finite, negative and zero footprint dimensions, unsupported pad counts and invalid print", () => {
    for (const bad of [NaN, Infinity, 0, -5]) for (const axis of ["width", "height"]) {
      const shape = { ...link, [axis]: bad }
      expect.soft(() => selectorShapes(shape, false, "full")).toThrow(RangeError)
      expect.soft(() => linkShapes(shape, false, "full")).toThrow(RangeError)
      expect.soft(() => bridgeShapes(shape, 2, false, "full")).toThrow(RangeError)
    }
    for (const n of [1, 4, 2.5, NaN]) expect.soft(() => bridgeShapes(boot, n as 2, false, "full")).toThrow(RangeError)
    for (const scale of [0, 24, 101, NaN]) expect.soft(() => zeroPrint(link, undefined, { scale, angle: 0 })).toThrow(RangeError)
  })
})
