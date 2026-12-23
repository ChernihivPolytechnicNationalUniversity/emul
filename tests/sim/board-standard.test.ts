import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor, type BoardLayout, type Placement } from "@/schematic/boards/model"
import { boardFaults, type StandardRule } from "@/schematic/boards/standard"
import { cut } from "@/schematic/pcb"
import { workingProfile } from "@/schematic/boards/profile"
import { inkInside, outsideBy, overhang, penetration } from "@/schematic/oriented-box"
import { outlinePieces, outlinePoints } from "@/schematic/outline-points"
import { icPackageExamples, icPackagePitch } from "@/schematic/ic-package"
import { arrayFault, caseSizes, leadFault, markingFault, nearestCase, resistorCode } from "@/schematic/part-standard"
import type { MountedName } from "@/schematic/mounted-part"

describe.each(Object.entries(layouts))("%s", (_,layout) => {
  it.each(layout.models)("%s breaks no placement, marking or package rule", id => {
    expect(boardFaults(layout,sourceFor(id)).map(f => `${f.rule}: ${f.ref} ${f.detail}`)).toEqual([])
  })
})

const uno = layouts["arduino-uno"]
const change = (ref: string, patch: object): BoardLayout =>
  ({ ...uno,parts: uno.parts.map(p => p.ref === ref ? { ...p,...patch } as Placement : p) })
const open = layouts["open746i-c"]
const nucleo = layouts["nucleo-f429zi"]
const pill = layouts["weact-blackpill"]
const centreOf = ({ parts,main }: BoardLayout) => {
  const { x,y } = parts.find(p => p.ref === main)!
  return { x,y }
}
const slot = workingProfile(nucleo).openings.find(hole => hole.kind === "Slot")!
const broken: [StandardRule,string,BoardLayout][] = [
  ["overlap","a capacitor on top of the reset button",change("C1",{ x: 6.35,y: 3.94 })],
  ["overlap","a part under a reserved area",change("C1",{ x: 19.05,y: 23.95 })],
  ["edge","a crystal hanging over the side",change("Y1",{ x: 1 })],
  ["edge","a part inside the rectangle but past the shield step",change("C1",{ x: uno.width-1,y: 8 })],
  ["hole","a chip across a routed slot",{ ...nucleo,parts: nucleo.parts.map(p => p.kind === "ChipCapacitor" ? { ...p,x: slot.x,y: slot.y } : p) }],
  ["hole","a regulator over a mounting hole",change("U1",{ x: 13.97,y: 60.5 })],
  ["angle","an arbitrary rotation",change("C1",{ angle: 30 })],
  ["designator","a capacitor named as a resistor",change("C1",{ ref: "R77" })],
  ["case","a chip no manufacturer makes",change("C1",{ width: 2.6,height: 2 })],
  ["leads","seven leads in two rows",change("U5",{ pins: 7 })],
  ["leads","four terminals on a quad array",change("RN1",{ pins: 4 })],
  ["marking","a value on a ceramic capacitor",change("C1",{ print: { first: "104" } })],
  ["marking","an impossible resistance code",change("RN1",{ print: { first: "10kΩ" } })],
  ["text height","a caption nobody can print",change("RESET",{ label: { text: "RESET",size: .8,side: "left",angle: 270 } })],
  ["covered text","print under the processor",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 46.36,y: 44.58,size: 1.2 }] }],
  ["covered text","carrier print hidden under the plugged module",{ ...open,print: [{ kind: "BoardText",text: "FLASH",x: 51.3,y: 79.8,size: 1.15 }] }],
  ["covered text","module print under its own processor",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardText",text: "CORE",x: 28.8,y: 33.65,size: 1.2 }] } }],
  ["text edge","module print running past the module",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardText",text: "CORE746I",x: .5,y: 50,size: 1.2 }] } }],
  ["covered print","a line running under a connector",{ ...pill,print: [{ kind: "BoardLine",x: 26.75,y: 6.6,length: 50.5,stroke: .3 }] }],
  ["print gap","a line struck through a word",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 43,y: 26,size: 1.2 },{ kind: "BoardLine",x: 43,y: 26,length: 12,stroke: .2 }] }],
  ["covered print","a logo under the processor",{ ...nucleo,print: [{ kind: "BoardLogo",logo: "nucleo",...centreOf(nucleo) }] }],
  ["covered print","carrier logo hidden under the plugged module",{ ...open,print: [{ kind: "BoardLogo",logo: "registered",x: 51.3,y: 79.8 }] }],
  ["print gap","a bracket reaching the underscore of its neighbour",{ ...nucleo,print: [{ kind: "BoardText",text: "I2S_B",x: 65.2,y: 46.99,size: 1.5,angle: 90 },{ kind: "BoardLine",x: 63.85,y: 48.26,length: .9,stroke: .2 }] }],
  ["print gap","two words run together",{ ...uno,print: [{ kind: "BoardText",text: "TX",x: 43,y: 26,size: 1.2 },{ kind: "BoardText",text: "RX",x: 44.5,y: 26,size: 1.2 }] }],
  ["print edge","a line running off the board",{ ...uno,print: [{ kind: "BoardLine",x: uno.width-2,y: 40,length: 8,stroke: .2 }] }],
  ["print edge","a module logo past the module",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardLogo",logo: "stClosed",x: .5,y: 50 }] } }],
  ["text edge","print running off the board",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 80,y: 45,size: 1.2 }] }],
]

it.each(broken)("%s catches %s", (rule,_,layout) => {
  expect(boardFaults(layout,sourceFor(layout.models[0])).map(f => f.rule)).toContain(rule)
})

it("every rule has a failing example", () => {
  const rules: Record<StandardRule,true> = { overlap: true,edge: true,hole: true,angle: true,designator: true,case: true,leads: true,
    marking: true,"text height": true,"covered text": true,"text edge": true,"covered print": true,"print edge": true,"print gap": true }
  expect(new Set(broken.map(([rule]) => rule))).toEqual(new Set(Object.keys(rules)))
})

it("measures the penetration of rotated boxes along their own axes", () => {
  const box = (x: number,angle: number,width = 2,height = 2) => ({ x,y: 0,width,height,angle })
  expect(penetration(box(0,0),box(1.5,0))).toBeCloseTo(.5)
  expect(penetration(box(0,0),box(2.5,0))).toBeCloseTo(-.5)
  expect(penetration(box(0,45),box(2.2,0))).toBeCloseTo(Math.SQRT2-1.2)
  expect(penetration(box(0,45),{ x: 1.8,y: 1.8,width: 2,height: 2,angle: 0 })).toBeLessThan(0)
})

it("finds ink inside a box by its shape, not by the rectangle around it", () => {
  const box = (x: number,y: number,width = 2,height = 2,angle = 0) => ({ x,y,width,height,angle })
  const triangle = outlinePieces("M0 0L10 0L0 10Z")
  expect(inkInside(triangle,box(8,8))).toBe(0)
  expect(inkInside(triangle,box(2,2))).toBeCloseTo(1)
  expect(inkInside(triangle,box(5,-.8))).toBeCloseTo(.2)
  expect(inkInside(triangle,box(5,-1.2))).toBe(0)
  expect(inkInside(triangle,box(5.7,5.7,2,2,45))).toBeCloseTo(1-(5.7*Math.SQRT2-5*Math.SQRT2),2)
  const frame = outlinePieces("M0 0H10V10H0ZM1 1V9H9V1Z")
  expect(frame).toHaveLength(2)
  expect(inkInside(frame,box(5,5))).toBe(0)
  expect(inkInside(frame,box(.5,5,.4,.4))).toBeCloseTo(.2)
  expect(() => outlinePieces("L1 1")).toThrow("must start with M")
})

it("follows notches and rounded corners instead of the bounding rectangle", () => {
  const contour = outlinePoints("M0 0H8L10 2V10H1A1 1 0 0 1 0 9Z")
  expect(outsideBy({ x: 9.5,y: .5 },contour)).toBeCloseTo(Math.SQRT1_2)
  expect(outsideBy({ x: 5,y: 1 },contour)).toBeCloseTo(-1)
  expect(outsideBy({ x: 0,y: 10 },contour)).toBeCloseTo(Math.SQRT2-1,2)
  expect(outsideBy({ x: 1,y: 9 },contour)).toBeCloseTo(-1,2)
  const notch = outlinePoints("M0 0H10V10H0V6h2v-2h-2Z")
  expect(overhang({ x: 2,y: 5,width: 3,height: 8,angle: 0 },notch)).toBeCloseTo(1,1)
  expect(overhang({ x: 5,y: 5,width: 4,height: 4,angle: 45 },notch)).toBeLessThan(0)
  expect(outlinePoints("M2 0h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-6Z")).toHaveLength(20)
  expect(() => outlinePoints("M0 0C1 1 2 2 3 3")).toThrow("Unsupported")
  for (const layout of Object.values(layouts)) expect(outlinePoints(workingProfile(layout).outline).length).toBeGreaterThan(3)
  expect(cut("Slot",0,0,1).length).toBe(3)
})

it("accepts IEC 60062 resistance codes and refuses written values", () => {
  for (const code of ["103","1002","4R7","R047","10K","1M5","01C","0","000","1.0"]) expect.soft(resistorCode(code),code).toBe(true)
  for (const code of ["10kΩ","10 k","1","12","12345","ABC","01Q",""]) expect.soft(resistorCode(code),code).toBe(false)
})

it("markings follow the case: none on ceramics or on 0402 resistors", () => {
  expect(markingFault("ChipResistor",1.6,.8,{ first: "103" })).toBeUndefined()
  expect(markingFault("ChipResistor",1,.5,{ first: "103" })).toMatch(/0402/)
  expect(markingFault("ChipResistor",1,.5)).toBeUndefined()
  for (const kind of ["ChipCapacitor","FerriteBead","Varistor"]) expect(markingFault(kind,1.6,.8,{ first: "103" })).toMatch(/without a marking/)
})

it("every catalogue case resolves to itself and tolerates no more than 0.3 mm", () => {
  for (const [kind,sizes] of Object.entries(caseSizes)) for (const [name,[w,h]] of Object.entries(sizes)) {
    expect.soft(nearestCase(kind as MountedName,w,h),kind+" "+name).toMatchObject({ name,error: 0,standard: true })
    expect.soft(nearestCase(kind as MountedName,w*3+5,h),kind+" "+name).toMatchObject({ standard: false })
  }
  expect(nearestCase("ChipResistor",1.6,1.1)!.standard).toBe(true)
  expect(nearestCase("ChipResistor",1.6,1.15)!.standard).toBe(false)
  expect(nearestCase("Crystal",3,3)).toBeUndefined()
})

it("lead counts match what the packages are made with", () => {
  for (const [name,part] of Object.entries(icPackageExamples)) expect.soft(leadFault(part),name).toBeUndefined()
  const body = { width: 10,height: 10 }
  expect(leadFault({ layout: "Four sides",...body,pins: 66 })).toBeDefined()
  expect(leadFault({ layout: "Four sides",...body,pins: 176 })).toMatch(/0.4/)
  expect(leadFault({ layout: "Two sides",width: 3,height: 12,pins: 20 })).toMatch(/0.4/)
  expect(leadFault({ layout: "Leadless",width: 6,height: 6,pins: 40 })).toBeUndefined()
  expect(leadFault({ layout: "Leadless",width: 4,height: 4,pins: 40 })).toMatch(/0.4/)
  expect(icPackagePitch({ layout: "Leadless",width: 6,height: 6,pins: 40 })).toBeCloseTo(.5)
  expect(leadFault({ layout: "Two sides",...body,pins: 9 })).toBeDefined()
  expect(leadFault({ layout: "Two sides",...body,pins: 5 })).toBeUndefined()
  expect(arrayFault(3.2,1.6,8)).toBeUndefined()
  expect(arrayFault(1.6,1.6,8)).toBeDefined()
})
