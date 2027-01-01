import { describe, expect, it } from "vitest"
import { tiers } from "@/schematic/detail"
import { beaconLength, FOCUS_FULL_PX, focusedTier, focusEmphasis, focusRoles, focusSchedule, type FocusItem } from "@/schematic/focus"
import { GRID } from "@/schematic/grid"
import { rotatedSize } from "@/schematic/part-label"
import { ledBody } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { byModel, layouts } from "@/schematic/boards/layouts"
import { sourceFor, type BoardLayout } from "@/schematic/boards/model"
import { focusItems, focusPlan, ledRoom } from "@/schematic/boards/focus"

const pxAt = (zoom: number) => GRID * zoom / (100*MM_PER_CELL)
const at = (id: string, zoom: number) => focusPlan(byModel.get(id)!,sourceFor(id),pxAt(zoom))
const zooms = Array.from({ length: 1191 },(_,i) => 5+i*.5)
const rank = Object.fromEntries(["silhouette","simple","full"].map((tier,i) => [tier,i]))

function randomScene(seed: number): FocusItem[] {
  let state = seed
  const next = () => (state = state*48271 % 2147483647)/2147483647
  return Array.from({ length: 30 },(_,i) => ({ ref: "P"+i, role: focusRoles[Math.floor(next()*focusRoles.length)],
    box: { x: next()*80, y: next()*60, width: .5+next()*12, height: .5+next()*12 } }))
}

const notch = 1.2
const mostChangePerNotch = .4

type Scene = { name: string; items: FocusItem[] }
const scenes: [string,Scene[]][] = [
  ...Object.entries(layouts).map(([key,layout]): [string,Scene[]] => [key,layout.models.map(id => ({ name: id,items: focusItems(layout,sourceFor(id)) }))]),
  ["random scenes",Array.from({ length: 25 },(_,i) => ({ name: "random scene "+(i+1),items: randomScene(i+1) }))],
]

describe.each(scenes)("%s", (_,drawn) => {
  const planned = drawn.map(({ name,items }) => ({ name,items,schedule: focusSchedule(items) }))

  it("only ever adds content and detail while zooming in", () => {
    const faults = new Set<string>()
    for (const { name,schedule } of planned) for (const item of schedule) {
      const part = name+" "+item.ref
      let last = { opacity: 0, tier: 0 }
      for (const zoom of zooms) {
        const { opacity,cap } = focusEmphasis(item,pxAt(zoom))
        if (!(opacity >= 0 && opacity <= 1)) faults.add(part+" opacity "+opacity)
        if (opacity < last.opacity-1e-12) faults.add(part+" fades at "+zoom)
        if (rank[cap] < last.tier) faults.add(part+" loses detail at "+zoom)
        last = { opacity,tier: rank[cap] }
      }
    }
    expect([...faults]).toEqual([])
  })

  it("fades every part over several wheel notches in both directions", () => {
    const faults = new Set<string>()
    for (const { name,schedule } of planned) for (const item of schedule) for (let px = pxAt(2); px < pxAt(700); px *= 1.004) {
      const far = focusEmphasis(item,px).opacity, near = focusEmphasis(item,px*notch).opacity
      if (Math.abs(near-far) > mostChangePerNotch) faults.add(name+" "+item.ref+" changes by "+Math.abs(near-far).toFixed(2))
      if (Math.min(near,far) < .02 && Math.max(near,far) >= .4) faults.add(name+" "+item.ref+" pops in")
    }
    expect([...faults]).toEqual([])
  })

  it("never fades live and main parts, keeps anchors visible and shows packages before the chips", () => {
    for (const { name,items,schedule } of planned) {
      expect.soft(schedule.map(i => i.ref).sort(),name).toEqual(items.filter(i => i.role !== "live" && i.role !== "main").map(i => i.ref).sort())
      for (const item of schedule) {
        expect.soft(item.full,name+" "+item.ref).toBeLessThanOrEqual(FOCUS_FULL_PX)
        expect.soft(focusEmphasis(item,item.full),name+" "+item.ref).toEqual({ opacity: 1,cap: "full" })
      }
      for (const item of schedule.filter(i => i.role === "anchor")) expect.soft(focusEmphasis(item,.1).opacity,name+" anchor "+item.ref).toBeGreaterThanOrEqual(.65)
      for (const item of schedule.filter(i => i.role === "package")) expect.soft(item.start*item.span,name+" package "+item.ref).toBeLessThanOrEqual(2+1e-9)
    }
  })

  it("depends on neither the order nor the position of the scene", () => {
    for (const { name,items,schedule } of planned) {
      const moved = items.map(item => ({ ...item,box: { ...item.box,x: item.box.x+5.3,y: item.box.y-2.7 } })).reverse()
      const other = new Map(focusSchedule(moved).map(item => [item.ref,item]))
      for (const item of schedule) for (const key of ["start","detail","full"] as const)
        expect.soft(other.get(item.ref)![key],name+" "+item.ref+" "+key).toBeCloseTo(item[key],8)
    }
  })
})

describe("board focus", () => {
  it("a crowded part appears later than the same part alone", () => {
    const chip = (ref: string,x: number,y: number): FocusItem => ({ ref,role: "minor",box: { x,y,width: 1.6,height: .8 } })
    const crowd = [chip("a",32,7),chip("b",32,8),chip("c",32,9),chip("d",32,11)]
    const start = (items: FocusItem[],ref: string) => focusSchedule(items).find(i => i.ref === ref)!.start
    expect(start([...crowd,chip("busy",32,10),chip("free",10,10)],"busy")).toBeGreaterThan(start([chip("busy",32,10)],"busy"))
    expect(start([...crowd,chip("busy",32,10),chip("free",10,10)],"free")).toBe(start([chip("free",10,10)],"free"))
  })

  it("never fades the contacts, controls, links and processor of any board, at any zoom", () => {
    for (const layout of Object.values<BoardLayout>(layouts)) {
      const working = layout.parts.filter(p => p.ref === layout.main || "bind" in p ||
        ["PinHeader","TemporaryRibbon","Joystick","Jumper","SolderBridge","ZeroOhmLink","ZeroOhmSelector"].includes(p.kind))
      for (const id of layout.models) {
        for (const zoom of [5,20,35,40,55,100,150,200,275,450,600])
          expect.soft(working.filter(p => at(id,zoom).has(p.ref)).map(p => p.ref),id+" "+zoom+"%").toEqual([])
        expect.soft(at(id,600).size,id+" 600%").toBe(0)
      }
    }
  })

  it("fades every board without a jump", () => {
    const faults = new Set<string>()
    for (const layout of Object.values<BoardLayout>(layouts)) {
      const shown = (id: string,px: number) => {
        const plan = focusPlan(layout,sourceFor(id),px)
        return new Map(layout.parts.map(p => [p.ref,plan.get(p.ref)?.opacity ?? 1]))
      }
      for (const id of layout.models) for (let px = pxAt(5); px < pxAt(600); px *= 1.05) {
        const far = shown(id,px), near = shown(id,px*notch)
        for (const [ref,opacity] of far) if (Math.abs(near.get(ref)!-opacity) > mostChangePerNotch) faults.add(id+" "+ref)
      }
    }
    expect([...faults]).toEqual([])
  })

  it("a turned Soon area claims the ground it covers after the turn", () => {
    const layout = byModel.get("netduino-plus-2")!
    const upright = { ...layout,soon: layout.soon.map(area => ({ ...area,...rotatedSize(area.width,area.height,area.angle ?? 0),angle: 0 })) }
    expect(layout.soon.some(area => (area.angle ?? 0) % 180 && area.width !== area.height)).toBe(true)
    const source = sourceFor("netduino-plus-2")
    for (const zoom of zooms) expect(focusPlan(layout,source,pxAt(zoom)), `${zoom}`).toEqual(focusPlan(upright,source,pxAt(zoom)))
  })

  it("both Uno reservoir capacitors share one state throughout the zoom range", () => {
    for (const zoom of zooms) expect(at("arduino-uno",zoom).get("PC1"), `${zoom}`).toEqual(at("arduino-uno",zoom).get("PC2"))
  })

  it("a focus cap can lower a tier and never raise it", () => {
    for (const natural of tiers) for (const cap of tiers) {
      const tier = focusedTier(natural,{ opacity: 1,cap })
      expect(rank[tier], `${natural} ${cap}`).toBe(Math.min(rank[natural],rank[cap]))
    }
    expect(focusedTier("full")).toBe("full")
  })

  it("indicators grow at most by half, shrink back and never reach each other", () => {
    for (const [board,layout] of Object.entries(layouts)) {
      const room = ledRoom(layout)
      const leds = layout.parts.filter(p => p.kind === "SmdLed")
      const lengthAt = (p: typeof leds[number],zoom: number) => beaconLength(p.length,pxAt(zoom),room.get(p.ref)!)
      for (const p of leds) expect.soft(lengthAt(p,600),board+" "+p.ref+" 600%").toBe(p.length)
      for (const zoom of [5,20,35,60,100,200,600]) {
        const size = (p: typeof leds[number]) => {
          const { width,height } = ledBody(p.length,lengthAt(p,zoom))
          return (p.angle ?? 0) % 180 ? [height,width] : [width,height]
        }
        leds.forEach((p,i) => {
          expect.soft(lengthAt(p,zoom),board+" "+p.ref+" "+zoom+"%").toBeGreaterThanOrEqual(p.length)
          expect.soft(lengthAt(p,zoom),board+" "+p.ref+" "+zoom+"%").toBeLessThanOrEqual(p.length*1.5+1e-9)
          for (const other of leds.slice(i+1)) {
            const [w,h] = size(p), [v,u] = size(other)
            expect.soft(Math.abs(p.x-other.x) >= (w+v)/2 || Math.abs(p.y-other.y) >= (h+u)/2,board+" "+p.ref+"/"+other.ref+" "+zoom+"%").toBe(true)
          }
        })
      }
    }
  })

  it("measures the room beside a round can from its circle", () => {
    const crystal: FocusItem = { ref: "Y1", role: "landmark", box: { x: 13, y: -7, width: 11, height: 4.6 } }
    const can = (round?: true): FocusItem => ({ ref: "T", role: "live", box: { x: 0, y: 0, width: 16.2, height: 16.2, round } })
    const full = (items: FocusItem[]) => focusSchedule(items).find(item => item.ref === "Y1")!.full
    expect(full([crystal, can(true)])).toBeLessThan(full([crystal, can()]))
  })
})
