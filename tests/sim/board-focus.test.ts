import { expect, it } from "vitest"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { byModel, layouts } from "@/docs/boards/layouts"
import { sourceFor, type Placement } from "@/docs/boards/model"
import { focusPlan, indicatorLength, pinEmphasis } from "@/docs/boards/focus"

const pxAt = (zoom: number) => GRID * zoom / (100*MM_PER_CELL)
const at = (id: string, zoom: number) => focusPlan(byModel.get(id)!,sourceFor(id),pxAt(zoom))

for (const [id,layout] of byModel) {
  it(id+" fades every background footprint monotonically at half-percent intervals in both directions", () => {
    const samples: number[][] = []
    const faults = new Set<string>()
    const sample = (zoom: number) => {
      const plan = at(id,zoom)
      return layout.parts.map(p => plan.get(p.ref)?.opacity ?? 1)
    }
    for (let zoom = 5; zoom <= 600; zoom += .5) {
      const values = sample(zoom)
      const prior = samples.at(-1)
      values.forEach((alpha,i) => {
        if (!(alpha >= 0 && alpha <= 1) || prior && (alpha < prior[i] || alpha-prior[i] > .1))
          faults.add(layout.parts[i].ref)
      })
      samples.push(values)
    }
    expect.soft([...faults],"reversals or abrupt opacity changes").toEqual([])
    for (let zoom = 600; zoom >= 5; zoom -= .5) {
      const expected = samples.pop()!
      const values = sample(zoom)
      if (values.some((value,i) => value !== expected[i])) expect(values,zoom+"%").toEqual(expected)
    }
  })

  it(id+" keeps all contacts, live parts and links, reveals every position and restores the same overview", () => {
    const working = layout.parts.filter(p => "bind" in p || ["PinHeader","TemporaryRibbon","Joystick","Jumper","SolderBridge","ZeroOhmLink","ZeroOhmSelector"].includes(p.kind))
    const original = JSON.stringify(layout)
    const overview = at(id,35)
    for (const zoom of [5,20,35,40,55,100,150,200,275,450,600]) {
      const plan = at(id,zoom)
      expect.soft(working.filter(p => plan.has(p.ref)),id+" "+zoom).toEqual([])
      if (zoom >= 275) expect.soft(plan.size).toBe(0)
    }
    expect.soft(at(id,35)).toEqual(overview)
    expect.soft(JSON.stringify(layout)).toBe(original)
  })
}

it("moving the same group across the board cannot change its visibility", () => {
  const layout = layouts["nucleo-f429zi"]
  const source = sourceFor(layout.models[0])
  const move = <T extends { x: number; y: number }>(p: T) => ({ ...p,x:p.x+5.3,y:p.y+2.7 })
  const moved = { ...layout,parts:layout.parts.map(move).reverse(),soon:layout.soon.map(move) }
  for (const px of [3,5,8,10,12,15,18,24]) {
    const before = focusPlan(layout,source,px)
    const after = focusPlan(moved,source,px)
    for (const p of layout.parts) {
      expect(after.get(p.ref)?.opacity ?? 1,p.ref).toBeCloseTo(before.get(p.ref)?.opacity ?? 1,8)
      expect(after.get(p.ref)?.tier,p.ref).toBe(before.get(p.ref)?.tier)
    }
  }
})

it("the local density limit distinguishes equal packages in crowded and empty regions", () => {
  const board = layouts["stm32f4-discovery"]
  const part = (ref: string,x: number,y: number): Placement => ({ ref,kind:"ChipResistor",width:1.6,height:.8,x,y })
  const parts = [part("free",10,10),part("busy",32,10)]
  const source = sourceFor(board.models[0])
  const empty = focusPlan({ ...board,parts,soon:[] },source,8)
  const other = [part("one",32,7),part("two",32,8),part("three",32,9),part("four",32,11)]
  const full = focusPlan({ ...board,parts:[...other,...parts],soon:[] },source,8)
  expect(empty.get("busy")?.opacity).toBe(.46)
  expect(full.get("free")?.opacity).toBe(.46)
  expect(full.get("busy")?.opacity).toBe(0)
})

it("the Focus threshold depends on projected size rather than hiding the entire family", () => {
  const discovery = layouts["stm32f4-discovery"]
  const caps = discovery.parts.filter(p => p.kind === "ChipCapacitor")
  const visible = (zoom: number) => {
    const plan = at(discovery.models[0],zoom)
    return caps.filter(p => plan.get(p.ref)?.opacity !== 0).map(p => p.ref)
  }
  expect(visible(35)).toEqual([])
  expect(visible(40)).toEqual(["C33"])
  expect(visible(300)).toHaveLength(caps.length)
  expect(visible(40)).toEqual(["C33"])
  expect(visible(35)).toEqual([])
})

it("the selected pin bank keeps its contrast while other banks fade with distance", () => {
  const { parts } = layouts["nucleo-f429zi"]
  const bank = (name: string) => parts.find(p => p.ref === name)!
  const current = bank("CN8")
  for (const ref of ["U8","B1","B2","CN1","CN8"]) expect(pinEmphasis(bank(ref),current,4)).toBe(1)
  expect(pinEmphasis(bank("CN7"),current,4)).toBeLessThan(pinEmphasis(bank("CN9"),current,4))
  expect(pinEmphasis(bank("CN7"),undefined,4)).toBe(1)
})

it("indicator growth is bounded and reversible without changing the centres or catalogue dimensions", () => {
  for (const layout of Object.values(layouts)) for (const part of layout.parts) if (part.kind === "SmdLed") {
    expect.soft(indicatorLength(part,pxAt(5))).toBeCloseTo(part.width*1.9)
    expect.soft(indicatorLength(part,pxAt(600))).toBe(part.width)
    expect.soft(indicatorLength(part,6)).toBeCloseTo(Math.max(part.width,layout.daughter ? 13/6 : 16/6))
  }
})

it("keeps the two Uno reservoir capacitors visible and equally detailed throughout the zoom range", () => {
  let previous = 0
  const errors: number[] = []
  for (let zoom = 5; zoom <= 600; zoom += .25) {
    const plan = at("arduino-uno",zoom)
    const left = plan.get("PC2")
    const right = plan.get("PC1")
    const level = left?.opacity ?? 1
    if (level < .6 || level < previous || left?.tier !== right?.tier || left?.opacity !== right?.opacity) errors.push(zoom)
    previous = level
  }
  expect(errors.slice(0,10)).toEqual([])
})
