import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { sourceFor, type BoardLayout, type Placement } from "@/schematic/boards/model"
import { boardFaults, type StandardRule } from "@/schematic/boards/standard"
import { cut } from "@/schematic/pcb"
import { boardMarks, type BoardPrint } from "@/schematic/boards/printing"
import { namesOf } from "../lib/drawn-names"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { workingProfile } from "@/schematic/boards/profile"
import { inkInside, outsideBy, overhang, penetration } from "@/schematic/oriented-box"
import { outlinePieces, outlinePoints } from "@/schematic/outline-points"

describe.each(Object.entries<BoardLayout>({ ...layouts,...moduleLayouts }))("%s", (_,layout) => {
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
const olimex = layouts["olimex-stm32-h405"]
const bracket: BoardPrint = { kind: "BoardBracket",text: "I2S_B",x: 65.9,y: 46.99,length: 7.77,size: 1.35,stroke: .15,arm: .3,gap: .2,angle: 90 }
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
  ["case","a power inductor between two catalogue sizes",change("L2",{ width: 4.5,height: 4.5 })],
  ["housing","a tabbed regulator drawn with two rows",change("U1",{ layout: "Two sides",pins: 6 })],
  ["housing","a ceramic resonator in a metal can",change("Y2",{ form: "Metal" })],
  ["leads","seven leads in two rows",change("U5",{ pins: 7 })],
  ["leads","forty-eight leads on a 7 mm leadless case turned into sixty-four",{ ...pill,parts: pill.parts.map(p => p.ref === "U1" ? { ...p,pins: 64 } as Placement : p) }],
  ["leads","four terminals on a quad array",change("RN1",{ pins: 4 })],
  ["marking","a value on a ceramic capacitor",change("C1",{ print: { first: "104" } })],
  ["marking","an impossible resistance code",change("RN1",{ print: { first: "10kΩ" } })],
  ["text height","a caption nobody can print",change("RESET",{ label: { text: "RESET",size: .8,side: "left",angle: 270 } })],
  ["covered text","print under the processor",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 46.36,y: 44.58,size: 1.2 }] }],
  ["covered text","carrier print hidden under the plugged module",{ ...open,print: [{ kind: "BoardText",text: "FLASH",x: 51.3,y: 79.8,size: 1.15 }] }],
  ["covered text","module print under its own processor",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardText",text: "CORE",x: 28.8,y: 33.65,size: 1.2 }] } }],
  ["text edge","module print running past the module",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardText",text: "CORE746I",x: .5,y: 50,size: 1.2 }] } }],
  ["covered print","a line running under a connector",{ ...pill,print: [{ kind: "BoardLine",x: 26.75,y: pill.height/2,length: 50.5,stroke: .3 }] }],
  ["print gap","a line struck through a word",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 43,y: 26,size: 1.2 },{ kind: "BoardLine",x: 43,y: 26,length: 12,stroke: .2 }] }],
  ["covered print","a logo under the processor",{ ...nucleo,print: [{ kind: "BoardLogo",logo: "nucleo",...centreOf(nucleo) }] }],
  ["covered print","carrier logo hidden under the plugged module",{ ...open,print: [{ kind: "BoardLogo",logo: "registered",x: 51.3,y: 79.8 }] }],
  ["print gap","a bracket reaching the underscore of its neighbour",{ ...nucleo,print: [bracket,{ ...bracket,text: "SPI_B",x: 64.2,y: 52.07 }] }],
  ["print stub","a bracket put together from loose dashes",{ ...nucleo,print: [{ kind: "BoardLine",x: 65.65,y: 43.18,length: .9,stroke: .2 }] }],
  ["bracket ends","a bracket that starts between two pins",{ ...nucleo,print: [{ ...bracket,y: 47.6 }] }],
  ["bracket ends","a bracket one millimetre too long",{ ...nucleo,print: [{ ...bracket,length: 8.77 }] }],
  ["far caption","a USB caption that has drifted from its connector",{ ...olimex,print: olimex.print.map(p => p.kind === "BoardText" && p.text === "USB" ? { ...p,x: 13 } : p) }],
  ["print gap","two words run together",{ ...uno,print: [{ kind: "BoardText",text: "TX",x: 43,y: 26,size: 1.2 },{ kind: "BoardText",text: "RX",x: 44.5,y: 26,size: 1.2 }] }],
  ["print edge","a line running off the board",{ ...uno,print: [{ kind: "BoardLine",x: uno.width-2,y: 40,length: 8,stroke: .2 }] }],
  ["print edge","a module logo past the module",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardLogo",logo: "stClosed",x: .5,y: 50 }] } }],
  ["text edge","print running off the board",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 80,y: 45,size: 1.2 }] }],
]

it.each(broken)("%s catches %s", (rule,_,layout) => {
  expect(boardFaults(layout,sourceFor(layout.models[0])).map(f => f.rule)).toContain(rule)
})

it("every rule has a failing example", () => {
  const rules: Record<StandardRule,true> = { overlap: true,edge: true,hole: true,angle: true,designator: true,case: true,housing: true,leads: true,
    marking: true,"text height": true,"covered text": true,"text edge": true,"covered print": true,"print edge": true,"print gap": true,"print stub": true,"bracket ends": true,"far caption": true }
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

it("draws a bracket as one unbroken line whatever the length of its caption", () => {
  for (const text of ["IO","ADC_IN","A GROUP NAME LONGER THAN ITS PINS"]) for (const flip of [false,true]) {
    const [mark] = boardMarks([{ ...bracket,text,flip }])
    expect(outlinePieces(mark.path!)).toHaveLength(1)
    expect(mark.path).toBe(boardMarks([{ ...bracket,flip }])[0].path)
    const [{ y }] = mark.texts!
    expect(Math.sign(y)).toBe(flip ? -1 : 1)
  }
})

it("keeps every Nucleo bracket identical in weight, arms and lettering, in one column per side", () => {
  const all = nucleo.print.filter(print => print.kind === "BoardBracket")
  expect(all).toHaveLength(15)
  expect(new Set(all.map(b => [b.size,b.stroke,b.arm,b.angle].join()))).toEqual(new Set(["1.35,0.15,0.3,90"]))
  const column = (x: number) => all.filter(b => b.x === x)
  const columns = [...new Set(all.map(b => b.x))]
  expect(columns.sort((a,b) => a-b)).toEqual([7.64,20.5,63.8,65.9,78.75])
  for (const x of columns) expect(new Set(column(x).map(b => b.gap)).size).toBe(1)
  expect(column(63.8).map(b => b.text)).toEqual(["SPI_B"])
})

it("centres the Black Pill debug header between its two rows", () => {
  const at = (ref: string) => pill.parts.find(p => p.ref === ref)!.y
  expect(at("P3")).toBeCloseTo((at("P1")+at("P2"))/2)
  expect(at("P1")).toBeCloseTo(pill.height-at("P2"))
})

function strikes(layout: BoardLayout, id: string) {
  const marks = boardMarks(layout.print)
  return [...namesOf(id)].flatMap(([pin,names]) => {
    const at = sourceFor(id).pins.find(p => p.id === pin)!
    return names.flatMap(({ text,from,to }) => {
      const name = { x: (from+to)/2*MM_PER_CELL,y: at.y*MM_PER_CELL,width: (to-from)*MM_PER_CELL+.2,height: 1.3,angle: 0 }
      return marks.flatMap((mark,i) => {
        const turn = (mark.angle ?? 0)*Math.PI/180, scale = mark.scale ?? 1
        const place = (x: number,y: number) => ({ x: mark.x+(x*Math.cos(turn)-y*Math.sin(turn))*scale,y: mark.y+(x*Math.sin(turn)+y*Math.cos(turn))*scale })
        const ink = mark.path && mark.role !== "contact" ? inkInside(outlinePieces(mark.path).map(piece => piece.map(p => place(p.x,p.y))),name) : 0
        const words = mark.role === "contact" ? [] : (mark.texts ?? []).map(t => penetration({ ...place(t.x,t.y),width: t.text.length*.6*t.size*scale,height: .75*t.size*scale,angle: mark.angle ?? 0 },name))
        return Math.max(ink,...words) > 0 ? [`${text} under print ${i}`] : []
      })
    })
  })
}

it.each(Object.values(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const)))("%s prints nothing over the names of its pins", (id,layout) => {
  expect(strikes(layout,id)).toEqual([])
})

it("notices a bracket drawn through pin names", () => {
  expect(strikes({ ...nucleo,print: [{ ...bracket,text: "COMP",x: 8.7,y: 82.55,length: 2.69 }] },"nucleo-f429zi")).toEqual(["D72 under print 0","D71 under print 0"])
})
