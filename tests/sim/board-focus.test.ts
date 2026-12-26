import { describe, expect, it } from "vitest"
import { tiers } from "@/schematic/detail"
import { beaconLength, FOCUS_FULL_PX, focusedTier, focusEmphasis, focusRoles, focusSchedule, neighbourFade, type FocusItem } from "@/schematic/focus"
import { GRID } from "@/schematic/grid"
import { rotatedSize } from "@/schematic/part-label"
import { ledBody } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { byModel, layouts } from "@/schematic/boards/layouts"
import { sourceFor } from "@/schematic/boards/model"
import { focusItems, focusPlan, ledRoom, pinEmphasis } from "@/schematic/boards/focus"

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

const scenes: [string,FocusItem[]][] = [
  ...[...byModel].map(([id,layout]): [string,FocusItem[]] => [id,focusItems(layout,sourceFor(id))]),
  ...Array.from({ length: 25 },(_,i): [string,FocusItem[]] => ["random scene "+(i+1),randomScene(i+1)]),
]

describe.each(scenes)("%s", (_,items) => {
  const schedule = focusSchedule(items)

  it("only ever adds content and detail while zooming in", () => {
    const faults = new Set<string>()
    for (const item of schedule) {
      let last = { opacity: 0, tier: 0 }
      for (const zoom of zooms) {
        const { opacity,cap } = focusEmphasis(item,pxAt(zoom))
        if (!(opacity >= 0 && opacity <= 1)) faults.add(item.ref+" opacity "+opacity)
        if (opacity < last.opacity-1e-12) faults.add(item.ref+" fades at "+zoom)
        if (rank[cap] < last.tier) faults.add(item.ref+" loses detail at "+zoom)
        last = { opacity,tier: rank[cap] }
      }
    }
    expect([...faults]).toEqual([])
  })

  it("fades every part over several wheel notches in both directions", () => {
    const faults = new Set<string>()
    for (const item of schedule) for (let px = pxAt(2); px < pxAt(700); px *= 1.004) {
      const far = focusEmphasis(item,px).opacity, near = focusEmphasis(item,px*notch).opacity
      if (Math.abs(near-far) > mostChangePerNotch) faults.add(item.ref+" changes by "+Math.abs(near-far).toFixed(2))
      if (Math.min(near,far) < .02 && Math.max(near,far) >= .4) faults.add(item.ref+" pops in")
    }
    expect([...faults]).toEqual([])
  })

  it("never schedules a live or main part and settles everything else at the full scale", () => {
    expect(schedule.map(i => i.ref).sort()).toEqual(items.filter(i => i.role !== "live" && i.role !== "main").map(i => i.ref).sort())
    for (const item of schedule) {
      expect.soft(item.full,item.ref).toBeLessThanOrEqual(FOCUS_FULL_PX)
      expect.soft(focusEmphasis(item,item.full),item.ref).toEqual({ opacity: 1,cap: "full" })
    }
  })

  it("keeps anchors visible at every scale and packages before the chips around them", () => {
    for (const item of schedule) {
      if (item.role === "anchor") expect.soft(focusEmphasis(item,.1).opacity,item.ref).toBeGreaterThanOrEqual(.65)
      if (item.role === "package") expect.soft(item.start*item.span,item.ref).toBeLessThanOrEqual(2+1e-9)
    }
  })

  it("depends on neither the order nor the position of the scene", () => {
    const moved = items.map(item => ({ ...item,box: { ...item.box,x: item.box.x+5.3,y: item.box.y-2.7 } })).reverse()
    const other = new Map(focusSchedule(moved).map(item => [item.ref,item]))
    for (const item of schedule) for (const key of ["start","detail","full"] as const)
      expect.soft(other.get(item.ref)![key],item.ref+" "+key).toBeCloseTo(item[key],8)
  })
})

it("a crowded part appears later than the same part alone", () => {
  const chip = (ref: string,x: number,y: number): FocusItem => ({ ref,role: "minor",box: { x,y,width: 1.6,height: .8 } })
  const crowd = [chip("a",32,7),chip("b",32,8),chip("c",32,9),chip("d",32,11)]
  const start = (items: FocusItem[],ref: string) => focusSchedule(items).find(i => i.ref === ref)!.start
  expect(start([...crowd,chip("busy",32,10),chip("free",10,10)],"busy")).toBeGreaterThan(start([chip("busy",32,10)],"busy"))
  expect(start([...crowd,chip("busy",32,10),chip("free",10,10)],"free")).toBe(start([chip("free",10,10)],"free"))
})

it.each([...byModel.keys()])("%s keeps contacts, controls, links and the processor out of the fading plan at any zoom", id => {
  const layout = byModel.get(id)!
  const working = layout.parts.filter(p => p.ref === layout.main || "bind" in p ||
    ["PinHeader","TemporaryRibbon","Joystick","Jumper","SolderBridge","ZeroOhmLink","ZeroOhmSelector"].includes(p.kind))
  for (const zoom of [5,20,35,40,55,100,150,200,275,450,600])
    expect.soft(working.filter(p => at(id,zoom).has(p.ref)).map(p => p.ref),zoom+"%").toEqual([])
  expect(at(id,600).size).toBe(0)
})

it.each([...byModel.keys()])("%s leaves the fading plan without a jump", id => {
  const layout = byModel.get(id)!, source = sourceFor(id)
  const shown = (px: number) => {
    const plan = focusPlan(layout,source,px)
    return new Map(layout.parts.map(p => [p.ref,plan.get(p.ref)?.opacity ?? 1]))
  }
  const faults = new Set<string>()
  for (let px = pxAt(5); px < pxAt(600); px *= 1.05) {
    const far = shown(px), near = shown(px*notch)
    for (const [ref,opacity] of far) if (Math.abs(near.get(ref)!-opacity) > mostChangePerNotch) faults.add(ref)
  }
  expect([...faults]).toEqual([])
})

it("a turned Soon area claims the ground it covers after the turn", () => {
  const layout = byModel.get("netduino-plus-2")!
  const upright = { ...layout,soon: layout.soon.map(area => ({ ...area,...rotatedSize(area.width,area.height,area.angle ?? 0),angle: 0 })) }
  expect(layout.soon.some(area => (area.angle ?? 0) % 180 && area.width !== area.height)).toBe(true)
  const source = sourceFor("netduino-plus-2")
  for (const zoom of zooms) expect(focusPlan(layout,source,pxAt(zoom))).toEqual(focusPlan(upright,source,pxAt(zoom)))
})

it("both Uno reservoir capacitors share one state throughout the zoom range", () => {
  for (const zoom of zooms) expect(at("arduino-uno",zoom).get("PC1")).toEqual(at("arduino-uno",zoom).get("PC2"))
})

it("a focus cap can lower a tier and never raise it", () => {
  for (const natural of tiers) for (const cap of tiers) {
    const tier = focusedTier(natural,{ opacity: 1,cap })
    expect(rank[tier]).toBe(Math.min(rank[natural],rank[cap]))
  }
  expect(focusedTier("full")).toBe("full")
})

it("the selected pin bank keeps its contrast while other banks fade with distance", () => {
  const { parts } = layouts["nucleo-f429zi"]
  const bank = (name: string) => parts.find(p => p.ref === name)!
  const current = bank("CN8")
  for (const ref of ["U8","B1","B2","CN8"]) expect(pinEmphasis(bank(ref),current,4),ref).toBe(1)
  expect(pinEmphasis(bank("CN7"),current,4)).toBeLessThan(pinEmphasis(bank("CN9"),current,4))
  expect(pinEmphasis(bank("CN7"),undefined,4)).toBe(1)
  expect(neighbourFade(1e6)).toBeCloseTo(.76)
})

it.each(Object.entries(layouts))("%s indicators grow at most by half, shrink back and never reach each other", (_,layout) => {
  const room = ledRoom(layout)
  const leds = layout.parts.filter(p => p.kind === "SmdLed")
  for (const zoom of [5,20,35,60,100,200,600]) {
    const px = pxAt(zoom)
    const size = (p: typeof leds[number]) => {
      const { width,height } = ledBody(p.length,beaconLength(p.length,px,room.get(p.ref)!))
      return (p.angle ?? 0) % 180 ? [height,width] : [width,height]
    }
    leds.forEach((p,i) => {
      const length = beaconLength(p.length,px,room.get(p.ref)!)
      expect.soft(length,p.ref).toBeGreaterThanOrEqual(p.length)
      expect.soft(length,p.ref).toBeLessThanOrEqual(p.length*1.5+1e-9)
      if (zoom === 600) expect.soft(length,p.ref).toBe(p.length)
      for (const other of leds.slice(i+1)) {
        const [w,h] = size(p), [v,u] = size(other)
        expect.soft(Math.abs(p.x-other.x) >= (w+v)/2 || Math.abs(p.y-other.y) >= (h+u)/2,p.ref+"/"+other.ref+" "+zoom+"%").toBe(true)
      }
    })
  }
})

it("measures the room beside a round can from its circle", () => {
  const crystal: FocusItem = { ref: "Y1", role: "landmark", box: { x: 13, y: -7, width: 11, height: 4.6 } }
  const can = (round?: true): FocusItem => ({ ref: "T", role: "live", box: { x: 0, y: 0, width: 16.2, height: 16.2, round } })
  const full = (items: FocusItem[]) => focusSchedule(items).find(item => item.ref === "Y1")!.full
  expect(full([crystal, can(true)])).toBeLessThan(full([crystal, can()]))
})
