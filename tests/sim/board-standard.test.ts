/** @module-tag standard */
import { pendingHeaderFaults } from "../lib/pending-header-faults"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Jumper } from "@/components/field/Jumper"
import { placementLabel,readLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { sourceFor, type BoardLayout, type Placement } from "@/schematic/boards/model"
import { boardFaults, readingFaults, seenTexts, type StandardRule } from "@/schematic/boards/standard"
import { assemblyHeader, headerNames, tableNames } from "@/schematic/boards/headers"
import { cut } from "@/schematic/pcb"
import { boardMarks, type BoardPrint } from "@/schematic/boards/printing"
import { namesOf } from "../lib/drawn-names"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { workingProfile } from "@/schematic/boards/profile"
import { inkInside, outsideBy, overhang, penetration } from "@/schematic/oriented-box"
import { outlinePieces, outlinePoints } from "@/schematic/outline-points"

describe.each(Object.entries<BoardLayout>({ ...layouts,...moduleLayouts }))("%s", (name,layout) => {
  it.each(layout.models)("%s has exactly the documented findings pending review", id => {
    expect(boardFaults(layout,sourceFor(id))).toEqual(pendingHeaderFaults(name))
  })
})

const uno = layouts["arduino-uno"]
const change = (ref: string, patch: object): BoardLayout =>
  ({ ...uno,parts: uno.parts.map(p => p.ref === ref ? { ...p,...patch } as Placement : p) })
const open = layouts["open746i-c"]
const nucleo = layouts["nucleo-f429zi"]
const pill = layouts["weact-blackpill"]
const olimex = layouts["olimex-stm32-h405"]
const bracket = { kind: "BoardBracket",text: "I2S_B",x: 65.9,y: 46.99,length: 7.77,size: 1.35,stroke: .15,arm: .3,gap: .2,angle: 90 } satisfies BoardPrint
const adapter = moduleLayouts["usb-i2c-spi-ch341a"]
const sonar = moduleLayouts["hc-sr04"]
const crystalAt = (x: number, y: number): BoardLayout => ({ ...sonar,parts: sonar.parts.map(p => p.ref === "Y1" ? { ...p,x,y,width: 3.2,height: 1.5,form: "SMD metal" } as Placement : p) })
const centreOf = ({ parts,main }: BoardLayout) => {
  const { x,y } = parts.find(p => p.ref === main)!
  return { x,y }
}
const slot = workingProfile(nucleo).openings.find(hole => hole.kind === "Slot")!
const namePlace = (layout: BoardLayout, header: string, text: string) => {
  const source = sourceFor(layout.models[0]), part = layout.parts.find(p => p.ref === header) as Extract<Placement,{ kind: "PinHeader" }>
  const { x,y } = [...headerNames(source,part),...tableNames(source,part)].find(name => name.text === text)!.box
  return { x,y }
}
const moved = (layout: BoardLayout, ref: string, patch: object): BoardLayout => ({ ...layout,parts: layout.parts.map(p => p.ref === ref ? { ...p,...patch } as Placement : p) })
const spare = (layout: BoardLayout, at: { x: number; y: number }, ref = "C99"): BoardLayout =>
  ({ ...layout,parts: [...layout.parts,{ kind: "ChipCapacitor",ref,...at,width: 1.6,height: .8 }] })
const belowName = (layout: BoardLayout, header: string, text: string, by: number) => {
  const { x,y } = namePlace(layout,header,text)
  return { x,y: y+by }
}
const core = open.daughter!
const ring = moduleLayouts["led-ring-12"]
const seat = (degrees: number, radius: number) => ({ x: ring.width/2+radius*Math.cos(degrees*Math.PI/180),y: ring.height/2+radius*Math.sin(degrees*Math.PI/180) })
const seated = (degrees: number, radius = 14.732) => ({ ...seat(degrees,radius),angle: (degrees+270) % 360 })
const ringLed = ring.parts.find(p => p.kind === "AddressableLed" && Math.hypot(p.x-seat(15,14.732).x,p.y-seat(15,14.732).y) < .01)!.ref
const besidePin = (dx: number, dy: number): BoardLayout => {
  const { x,y } = ring.parts.find(p => p.ref === "VDD")!
  const alone: BoardLayout = { ...ring,parts: ring.parts.filter(p => p.kind === "Pin" || p.ref === "D1") }
  return spare(alone,{ x: x+dx,y: y+dy })
}
const printing = (text: string): BoardLayout => ({ ...uno,print: [{ kind: "BoardText",text,x: 60,y: 26,size: 1.2 }] })
const broken: [StandardRule,string,BoardLayout][] = [
  ["overlap","a capacitor on top of the reset button",change("C1",{ x: 6.35,y: 3.94 })],
  ["pin side","a table between the top row and the board edge",change("IOH",{ side: "Right" })],
  ["pin name size","a header with names of two sizes",uno],
  ["overlap","a part under a reserved area",change("C1",{ x: 19.05,y: 23.95 })],
  ["overlap","a crystal under the rim of a round can",crystalAt(16.4,12)],
  ["overlap","two cans that touch",{ ...sonar,parts: sonar.parts.map(p => p.ref === "R" ? { ...p,x: 25 } : p) }],
  ["hole","a can over a mounting hole",{ ...sonar,parts: sonar.parts.map(p => p.ref === "T" ? { ...p,x: 8.4,y: 8.4,package: "Ø 24" } as Placement : p) }],
  ["edge","a can past the edge of its board",{ ...sonar,parts: sonar.parts.map(p => p.ref === "T" ? { ...p,y: 7.5 } : p) }],
  ["edge","a crystal hanging over the side",change("Y1",{ x: 1 })],
  ["edge","a part inside the rectangle but past the shield step",change("C1",{ x: uno.width-1,y: 8 })],
  ["hole","a chip across a routed slot",{ ...nucleo,parts: nucleo.parts.map(p => p.kind === "ChipCapacitor" ? { ...p,x: slot.x,y: slot.y } : p) }],
  ["hole","a regulator over a mounting hole",change("U1",{ x: 13.97,y: 60.5 })],
  ["angle","an arbitrary rotation",change("C1",{ angle: 30 })],
  ["angle","an LED of a ring turned off its radius",moved(ring,ringLed,{ angle: 290 })],
  ["angle","an LED of a ring turned by a quarter",moved(ring,ringLed,{ angle: 15 })],
  ["angle","an LED off the even spacing of its ring",moved(ring,ringLed,seated(17))],
  ["angle","an LED off the radius of its ring",moved(ring,ringLed,seated(15,15.2))],
  ["angle","a capacitor on a ring neither along the radius nor at 45 degrees",moved(ring,"C2",{ angle: 20 })],
  ["angle","an LED along the radius of a rectangular board",moved(moduleLayouts["led-stick-8"],"D1",{ angle: 195 })],
  ["overlap","a part straight beside a single pin",besidePin(2,0)],
  ["overlap","a part diagonally beside a single pin",besidePin(1.6,1.2)],
  ["designator","a capacitor named as a resistor",change("C1",{ ref: "R77" })],
  ["case","a chip no manufacturer makes",change("C1",{ width: 2.6,height: 2 })],
  ["case","a power inductor between two catalogue sizes",change("L2",{ width: 4.5,height: 4.5 })],
  ["case","an indicator between two catalogue lengths",change("L",{ length: 2.5 })],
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
  ["print gap","a bracket too close to the hanging letters of its own caption",{ ...nucleo,print: [{ ...bracket,flip: true }] }],
  ["print stub","a bracket put together from loose dashes",{ ...nucleo,print: [{ kind: "BoardLine",x: 65.65,y: 43.18,length: .9,stroke: .2 }] }],
  ["bracket ends","a bracket that starts between two pins",{ ...nucleo,print: [{ ...bracket,y: 47.6 }] }],
  ["bracket ends","a bracket one millimetre too long",{ ...nucleo,print: [{ ...bracket,length: 8.77 }] }],
  ["far caption","a USB caption that has drifted from its connector",{ ...olimex,print: olimex.print.map(p => "text" in p && p.text === "USB" ? { ...p,x: 13 } : p) }],
  ["print gap","two words run together",{ ...uno,print: [{ kind: "BoardText",text: "TX",x: 43,y: 26,size: 1.2 },{ kind: "BoardText",text: "RX",x: 44.5,y: 26,size: 1.2 }] }],
  ["print gap","facing headers whose names read as one word",{ ...adapter,parts: adapter.parts.flatMap(p => p.ref === "P1" ? [p,{ ...p,ref: "base:P1",x: p.x+12 }] : [p]) }],
  ["print edge","a line running off the board",{ ...uno,print: [{ kind: "BoardLine",x: uno.width-2,y: 40,length: 8,stroke: .2 }] }],
  ["print edge","a module logo past the module",{ ...open,daughter: { ...open.daughter!,print: [{ kind: "BoardLogo",logo: "stClosed",x: .5,y: 50 }] } }],
  ["covered name","a capacitor over a name in the table of a header",spare(uno,namePlace(uno,"AD","A2"))],
  ["covered name","a capacitor over a name beside a header",spare(nucleo,namePlace(nucleo,"CN8","NRST"))],
  ["covered name","a capacitor over the name of a jumper post",spare(open,{ x: open.parts.find(p => p.ref === "base:JMP3.3-4")!.x-4.5,y: open.parts.find(p => p.ref === "base:JMP3.3-4")!.y },"base:C99")],
  ["covered name","the names of a strip running into the plugged module",moved(open,"base:P20",{ nameSize: 1.5 })],
  ["covered name","a capacitor over the second line of a name",spare(olimex,belowName(olimex,"JTAG","NC",1))],
  ...[["lcd-1602",18.4],["lcd-1602",19],["oled-ssd1306-i2c",14.3],["oled-ssd1306-i2c",14.85],["oled-ssd1306-spi",14.3],["oled-ssd1306-spi",14.85]].map(([id,y]): [StandardRule,string,BoardLayout] =>
    ["covered name",`the glass of ${id} at ${y} mm, over the names or too close to them`,moved(moduleLayouts[id as keyof typeof moduleLayouts],"GLASS",{ y })]),
  ["designator","an indicator named as a capacitor",moved(uno,"L",{ ref: "C99" })],
  ["designator","a chip named as a resistor",moved(uno,"U1",{ ref: "R99" })],
  ["designator","a socket named as a chip",moved(uno,"X2",{ ref: "U99" })],
  ["marking","an impossible resistance code printed for one model only",{ ...uno,modelPrint: { "arduino-uno": { RN1: { first: "XYZ" } } } }],
  ["port edge","a USB socket in the middle of the board",moved(uno,"X2",{ x: 40 })],
  ["port edge","a power socket pulled back from the edge",moved(open,"base:Power1",{ y: open.parts.find(p => p.ref === "base:Power1")!.y+1 })],
  ["port edge","a module socket short of the edge of its module",moved(open,"core:USB.J1",{ y: open.parts.find(p => p.ref === "core:USB.J1")!.y-3 })],
  ["under module","a carrier part under the plugged module",moved(open,"base:C1",{ x: core.x+20,y: core.y+20 })],
  ["edge","a module button past the edge of its module",moved(open,"core:RESET",{ x: core.x })],
  ["text height","names of jumper posts nobody can print",moved(open,"core:POWER JMP",{ postLabelSize: .2 })],
  ["text edge","print running off the board",{ ...uno,print: [{ kind: "BoardText",text: "ARDUINO",x: 80,y: 45,size: 1.2 }] }],
  ["text edge","the name of a pin running into the edge of the board",moved(olimex,"JTAG",{ nameSize: 1.5 })],
  ["separator","the rejected caption of the display",printing("LCD 1602 · PCF8574 · 0x27")],
  ["separator","the same caption with bullets",printing("LCD 1602 • PCF8574 • 0x27")],
  ["separator","a button caption with a dot",moved(uno,"RESET",{ label: { text: "RESET · SW1",side: "left",angle: 270 } })],
  ["separator","a case marking with a dot",{ ...uno,modelPrint: { "arduino-uno": { ZU4: { first: "ATMEGA · 328P" } } } }],
  ["separator","a Soon area with a dot in its name",{ ...uno,soon: uno.soon.map(area => ({ ...area,name: "ATmega16U2 · JP2" })) }],
  ["filled text","a text filled from a property",printing("LCD 1602 {address}")],
  ["filled text","a caption filled from a property",moved(uno,"RESET",{ label: { text: "{vout}",side: "left",angle: 270 } })],
]

it.each(broken)("%s catches %s", (rule,_,layout) => {
  expect(boardFaults(layout,sourceFor(layout.models[0])).map(f => f.rule)).toContain(rule)
})

it("looks for a jumper caption where the drawing puts it, beyond the names of the posts", () => {
  const label = { text: "POWER",size: 1.2,side: "top" }
  const jumper = moved(open,"core:POWER JMP",{ label }).parts.find(p => p.ref === "core:POWER JMP") as Extract<Placement,{ kind: "Jumper" }>
  const markup = renderToStaticMarkup(createElement(Jumper,{ ...jumper,value: [],tier: "full",label: placementLabel(jumper) }))
  const [,x,y] = /data-feature="label"[^>]*translate\(([-\d.]+) ([-\d.]+)\)/.exec(markup)!.map(Number)
  const layout = spare(moved(open,jumper.ref,{ label }),{ x: jumper.x+x,y: jumper.y+y },"core:C99")
  expect(boardFaults(layout,sourceFor("open746i-c"))).toContainEqual(expect.objectContaining({ rule: "covered text",ref: "core:POWER JMP caption",detail: expect.stringContaining("core:C99") }))
})

const onTurnedBoards: StandardRule[] = ["reading direction"]

it("reports a vertical text that reads against the names beside it on a turned board", () => {
  const source = sourceFor("open746i-c"), seen = seenTexts(open,source,{ turn: 180 })
  expect(readingFaults(seen)).toEqual([])
  const against = (...names: string[]) => readingFaults(seen.map(item => names.includes(item.text) ? { ...item,shown: item.shown+180 } : item))
  const found = against("POWER","VBAT","Core7XXI","PWM/D3")
  expect(found.map(f => f.rule)).toEqual(found.map(() => onTurnedBoards[0]))
  expect(found.map(f => `${f.ref} ${f.detail}`)).toEqual([
    "print Core7XXI reads downwards, against the names beside it","base:CN2 POWER reads downwards, against the names beside it",
    "base:CN4 PWM/D3 stands upside down","core:POWER JMP VBAT reads downwards, against the names beside it",
  ])
  expect(readingFaults(seenTexts(open,source,{})).map(f => f.ref+" "+f.detail),"at rest the direction of the photograph stays").toContain("core:POWER JMP VBAT reads downwards, against the names beside it")
})

it("every rule has a failing example", () => {
  const rules: Record<StandardRule,true> = { overlap: true,edge: true,hole: true,angle: true,designator: true,case: true,housing: true,leads: true,
    marking: true,"text height": true,"covered text": true,"text edge": true,"covered print": true,"print edge": true,"print gap": true,"print stub": true,"bracket ends": true,"far caption": true,"covered name": true,"pin side": true,"pin name size": true,"port edge": true,"under module": true,separator: true,"filled text": true,"reading direction": true }
  expect(new Set([...broken.map(([rule]) => rule),...onTurnedBoards])).toEqual(new Set(Object.keys(rules)))
})

it("measures the penetration of rotated boxes along their own axes", () => {
  const box = (x: number,angle: number,width = 2,height = 2) => ({ x,y: 0,width,height,angle })
  expect(penetration(box(0,0),box(1.5,0))).toBeCloseTo(.5)
  expect(penetration(box(0,0),box(2.5,0))).toBeCloseTo(-.5)
  expect(penetration(box(0,45),box(2.2,0))).toBeCloseTo(Math.SQRT2-1.2)
  expect(penetration(box(0,45),{ x: 1.8,y: 1.8,width: 2,height: 2,angle: 0 })).toBeLessThan(0)
})

it("measures a round part by its circle, not by the square around it", () => {
  const can = { x: 0,y: 0,width: 16,height: 16,angle: 0,round: true } as const
  const chip = (x: number,y: number,angle = 0) => ({ x,y,width: 2,height: 2,angle })
  expect(penetration(can,chip(7.5,7.5))).toBeCloseTo(8-6.5*Math.SQRT2)
  expect(penetration(chip(7.5,7.5),can)).toBeCloseTo(8-6.5*Math.SQRT2)
  expect(penetration(can,chip(8,0))).toBeCloseTo(1)
  expect(penetration(can,chip(6,6,45))).toBeCloseTo(8-(6*Math.SQRT2-1))
  expect(penetration(can,{ ...can,x: 12,y: 12 })).toBeCloseTo(16-12*Math.SQRT2)
  expect(inkInside(outlinePieces("M7 7H9V9H7Z"),can)).toBe(0)
  expect(inkInside(outlinePieces("M5 5H9V9H5Z"),can)).toBeCloseTo(8-5*Math.SQRT2)
  expect(inkInside(outlinePieces("M-9 -9H9V9H-9Z"),can)).toBe(8)
  const plate = outlinePoints("M-10 -10H10V10H-10Z")
  expect(overhang(can,plate)).toBeLessThan(0)
  expect(overhang({ ...can,x: 3 },plate)).toBeCloseTo(1)
})

it("lets the parts of a ring stand along the radius, and only its LEDs need even places", () => {
  const angles = (layout: BoardLayout) => boardFaults(layout,sourceFor(layout.models[0])).filter(f => f.rule === "angle").map(f => f.ref)
  const capacitors = ring.parts.filter(p => p.kind === "ChipCapacitor").map(p => Math.round(Math.atan2(p.y-ring.height/2,p.x-ring.width/2)*180/Math.PI+360) % 360).toSorted((a,b) => a-b)
  expect(new Set(capacitors.map((at,i) => (capacitors[(i+1) % capacitors.length]-at+360) % 360)).size).toBeGreaterThan(1)
  expect(angles(ring)).toEqual([])
  expect(angles(moved(ring,"C2",{ angle: 0 }))).toEqual([])
  expect(angles(moved(ring,ringLed,seated(17)))).toEqual([ringLed])
})

it("counts a single pin as the circle it is drawn as", () => {
  const overlaps = (dx: number, dy: number) => boardFaults(besidePin(dx,dy),sourceFor("led-ring-12")).filter(f => f.rule === "overlap").map(f => f.ref+" "+f.detail)
  expect(overlaps(2,0)).toEqual(["VDD C99 by 0.07 mm"])
  expect(overlaps(1.6,1.2)).toHaveLength(1)
  expect(overlaps(2.1,0)).toEqual([])
  expect(overlaps(1.9,1.5)).toEqual([])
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
  const curve = outlinePoints("M0 0Q5 10 10 0")
  expect(curve).toHaveLength(9)
  expect(curve[4]).toEqual({ x: 5, y: 5 })
  expect(curve.at(-1)).toEqual({ x: 10, y: 0 })
  expect(outlinePoints("M2 3q5 10 10 0")).toEqual(curve.map(p => ({ x: p.x + 2, y: p.y + 3 })))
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
  expect(columns.sort((a,b) => a-b)).toEqual([7.64,20.5,65.3,65.9,78.75])
  for (const x of columns) expect(new Set(column(x).map(b => b.gap)).size).toBe(1)
  expect(column(65.3).map(b => b.text)).toEqual(["SPI_B"])
})

it("stands the captions beside one row of pins in one column, though their brackets overlap", () => {
  const left = nucleo.print.filter(print => print.kind === "BoardBracket" && print.x > 60 && print.x < 70)
  const words = boardMarks(left).map(mark => mark.x-mark.texts![0].y)
  expect(words).toHaveLength(6)
  for (const x of words) expect(x).toBeCloseTo(words[0])
})

it("lets the last arm reach past a neighbouring bracket", () => {
  const tips = (lastArm?: number) => outlinePieces(boardMarks([{ ...bracket,lastArm }])[0].path!).flat().map(p => p.y)
  expect(Math.min(...tips())).toBeCloseTo(-bracket.arm)
  expect(Math.min(...tips(.9))).toBeCloseTo(-.9)
  expect(() => readLayout({ ...structuredClone(nucleo),print: [{ ...bracket,lastArm: 6 }] })).toThrow("Invalid board bracket I2S_B")
})

it("slides a caption along its bracket, and no farther than its ends", () => {
  const words = (shift?: number) => boardMarks([{ ...bracket,shift }])[0].texts![0]
  expect(words(-1.8)).toEqual({ ...words(),x: -1.8 })
  const withShift = (shift: number) => () => readLayout({ ...structuredClone(nucleo),print: [{ ...bracket,shift }] })
  expect(withShift(3.8)).not.toThrow()
  expect(withShift(3.9)).toThrow("Invalid board bracket I2S_B")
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
        const words = mark.role === "contact" ? [] : (mark.texts ?? []).map(t => penetration({ ...place(t.x+({ start: .5,middle: 0,end: -.5 }[t.anchor ?? "middle"])*t.text.length*.6*t.size,t.y),width: t.text.length*.6*t.size*scale,height: .75*t.size*scale,angle: mark.angle ?? 0 },name))
        return Math.max(ink,...words) > 0 ? [`${text} under print ${i}`] : []
      })
    })
  })
}

it.each(Object.values(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const)))("%s has the names of its tables where the header draws them", (id,layout) => {
  const source = sourceFor(id)
  for (const part of layout.parts) if (part.kind === "PinHeader" && assemblyHeader(source,part).orientation === "Vertical") for (const { pin,text,box } of tableNames(source,part)) {
    const drawn = namesOf(id).get(pin)?.find(name => name.text === text)
    expect.soft(drawn && (drawn.from+drawn.to)/2*MM_PER_CELL,part.ref+" "+text).toBeCloseTo(box.x,2)
    expect.soft(drawn && (drawn.to-drawn.from)*MM_PER_CELL,part.ref+" "+text).toBeCloseTo(box.width,2)
  }
})

it.each(Object.values(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const)))("%s prints nothing over the names of its pins", (id,layout) => {
  expect(strikes(layout,id)).toEqual([])
})

it("notices a bracket drawn through pin names", () => {
  expect(strikes({ ...nucleo,print: [{ ...bracket,text: "COMP",x: 8.7,y: 82.55,length: 2.69 }] },"nucleo-f429zi")).toEqual(["D72 under print 0","D71 under print 0"])
})
