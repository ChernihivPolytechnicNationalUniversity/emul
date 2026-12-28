import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { dcExamples, usbExamples } from "@/components/field/connector-examples"
import { DcConnector } from "@/components/field/DcConnector"
import { UsbConnector } from "@/components/field/UsbConnector"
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
  const seen: string[] = []
  zooms.reduce((before,zoom) => {
    const now = tier(cellAt(zoom))
    if (rank(now) < before) seen.push("drops at "+zoom+"%")
    if (seen.at(-1) !== now) seen.push(now)
    return rank(now)
  },0)
  return seen
}

describe("detail only grows between 5% and 600% zoom", () => {
  it("every part, opening and logo passes all three tiers once", () => {
    for (const kind of Object.keys(cellRules) as CellDetailed[]) expect.soft(sweep(px => partTier(kind,px)),kind).toEqual(tiers)
    for (const [name,rule] of [["openings",openingRule],["logos",logoRule]] as const) expect.soft(sweep(px => tierAt(rule,px)),name).toEqual(tiers)
  })
  it("a chip package ends in full after the tiers its size allows", () => {
    for (const [name,part] of Object.entries(icPackageExamples)) {
      const seen = sweep(px => icPackageTier(part,px/MM_PER_CELL))
      expect.soft(seen,name).toEqual(tiers.filter(tier => seen.includes(tier)))
      expect.soft(seen.length,name).toBeGreaterThan(1)
      expect.soft(seen.at(-1),name).toBe("full")
    }
  })
  it("catches a dip in the middle of the range", () => {
    expect(sweep(px => px > 17 && px < 18 ? "silhouette" : partTier("ZeroOhmLink",px)).join()).toMatch(/drops at 7\d/)
  })
})

describe("the detail of USB and DC sockets", () => {
  it.each([...usbExamples.allKinds,...dcExamples.allKinds])("$connector loses fine detail but not the plug's place or the contact target", part => {
    for (const plugged of [true,false]) {
      const render = (cellPx: number) => {
        const props = { g:(n: number) => n*MM_PER_CELL,value:plugged,tier:partTier(part.type === "usb" ? "UsbConnector" : "DcConnector",cellPx),name:part.label,keyboard:true,onChange:() => {} }
        return renderToStaticMarkup(part.type === "usb"
          ? createElement(UsbConnector,{ ...props,part,textScale:1,partText:() => undefined })
          : createElement(DcConnector,{ ...props,part }))
      }
      const [full,simple,tiny] = [render(12),render(7),render(4)]
      expect(tiny, `${plugged}`).toContain('data-tier="silhouette"')
      expect(simple, `${plugged}`).toContain('data-tier="simple"')
      expect(full, `${plugged}`).toContain('data-tier="full"')
      expect(tiny.length, `${plugged}`).toBeLessThan(simple.length)
      expect(simple.length, `${plugged}`).toBeLessThan(full.length)
      for (const image of [simple,tiny]) {
        expect(image, `${plugged} ${image}`).not.toContain("<text")
        expect(image, `${plugged} ${image}`).toContain('aria-pressed="'+plugged+'"')
        for (const pattern of [/translateX\([^)]+\)/,/<rect[^>]+fill-transparent[^>]+>/]) expect(image, `${plugged} ${image}`).toContain(full.match(pattern)![0])
      }
    }
  })
})

describe("detail rules", () => {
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
})

const steps = Array.from({ length: 20 },(_,i) => cellAt(5*120**(i/19))/MM_PER_CELL)
describe("a board drawn while zooming in", () => {
  it.each(Object.entries(layouts))("%s only gains parts and detail, with focus or without", (_,layout) => {
    const source = sourceFor(layout.models[0])
    for (const focus of [true,false]) {
      let before = new Map<string,number>()
      for (const px of steps) {
        const image = renderToStaticMarkup(createElement(BoardFace,{ layout,source,rotation: 0,px,focus,states: {} }))
        const now = new Map<string,number>()
        for (const [,ref,body] of image.matchAll(/data-ref="([^"]+)"(.*?)(?=data-ref="|data-reserved="|$)/gs)) {
          const tier = body.match(/data-tier="(\w+)"/)?.[1] as Tier | undefined
          if (tier) now.set(ref,rank(tier))
        }
        for (const [ref,tier] of before) expect.soft(now.get(ref) ?? -1,`${ref} at ${px.toFixed(2)}, focus ${focus}`).toBeGreaterThanOrEqual(tier)
        before = now
      }
      expect.soft(before.size,"focus "+focus).toBeGreaterThan(5)
    }
  })
})
