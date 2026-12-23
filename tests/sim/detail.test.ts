import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { fieldDetail } from "@/components/field/detail"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"
import { cellRules, logoRule, openingRule, partTier, scaleStep, tierAt, tiers, type CellDetailed, type Tier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { icPackageExamples, icPackageTier } from "@/schematic/ic-package"
import { partPolicies } from "@/schematic/part-library"
import { MM_PER_CELL } from "@/schematic/usb-connectors"

const rank = (tier: Tier) => tiers.indexOf(tier)
const zooms = Array.from({ length: 2381 },(_,i) => 5+i*.25)
const cellAt = (zoom: number) => GRID*zoom/100

function sweep(tier: (cellPx: number) => Tier) {
  const seen: Tier[] = []
  zooms.reduce((before,zoom) => {
    const now = tier(cellAt(zoom))
    if (rank(now) < before) throw Error("detail drops at "+zoom+"%")
    if (seen.at(-1) !== now) seen.push(now)
    return rank(now)
  },0)
  return seen
}

describe("detail only grows between 5% and 600% zoom", () => {
  it.each(Object.keys(cellRules) as CellDetailed[])("%s passes all three tiers once", kind => {
    expect(sweep(px => partTier(kind,px))).toEqual(tiers)
    expect(sweep(px => fieldDetail(GRID,px/GRID,1).tier(kind))).toEqual(tiers)
  })
  it.each(Object.entries(icPackageExamples))("package %s ends in full after the tiers its size allows", (_,part) => {
    const seen = sweep(px => icPackageTier(part,px/MM_PER_CELL))
    expect(seen).toEqual(tiers.filter(tier => seen.includes(tier)))
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.at(-1)).toBe("full")
  })
  it.each([["openings",openingRule],["logos",logoRule]] as const)("%s follow an ordered rule", (_,rule) => {
    expect(sweep(px => tierAt(rule,px))).toEqual(tiers)
  })
  it("catches a dip in the middle of the range", () => {
    expect(() => sweep(px => px > 17 && px < 18 ? "silhouette" : partTier("ZeroOhmLink",px))).toThrow(/drops at 7\d/)
  })
})

it("every approved part has a detail rule or its own reason not to", () => {
  const own = new Set(["IcPackage","PinHeader","Pin","PCB","TemporaryRibbon","BoardText","BoardLogo","BoardLine","BoardBracket"])
  for (const kind of Object.keys(partPolicies)) expect.soft(kind in cellRules || own.has(kind),kind).toBe(true)
  for (const kind of own) expect.soft(kind in cellRules,kind).toBe(false)
})

it("raster steps never exceed the true scale and never decrease", () => {
  zooms.reduce((before,zoom) => {
    const px = cellAt(zoom)/MM_PER_CELL, step = scaleStep(px)
    expect(step).toBeLessThanOrEqual(px*(1+1e-6))
    expect(step).toBeGreaterThan(px*.84)
    expect(step).toBeGreaterThanOrEqual(before)
    return step
  },0)
})

const steps = Array.from({ length: 36 },(_,i) => cellAt(5*120**(i/35))/MM_PER_CELL)
describe.each(Object.entries(layouts))("%s", (_,layout) => {
  it.each([true,false])("focus %s only adds drawn parts and detail while zooming in", focus => {
    const source = sourceFor(layout.models[0])
    let before = new Map<string,number>()
    for (const px of steps) {
      const image = renderToStaticMarkup(createElement(BoardFace,{ layout,source,rotation: 0,px,focus,selected: false,pick: () => {},select: () => {},states: {} }))
      const now = new Map<string,number>()
      for (const [,ref,body] of image.matchAll(/data-ref="([^"]+)"(.*?)(?=data-ref="|data-reserved="|$)/gs)) {
        const tier = body.match(/data-tier="(\w+)"/)?.[1] as Tier | undefined
        if (tier) now.set(ref,rank(tier))
      }
      for (const [ref,tier] of before) expect.soft(now.get(ref) ?? -1,ref+" at "+px.toFixed(2)).toBeGreaterThanOrEqual(tier)
      before = now
    }
    expect(before.size).toBeGreaterThan(5)
  })
})
