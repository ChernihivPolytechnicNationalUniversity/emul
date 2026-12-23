import { readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { boardDef, boardLayoutOf, count, horizontal, vertical, type BoardPart, type BoardPin, type BoardSpec } from "@/schematic/boards/board-def"
import { readLayout, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { admitDef } from "@/schematic/boards/seal"
import { BoardIcon } from "@/schematic/icons"
import { allDefs, getDef } from "@/schematic/registry"
import type { ComponentDef } from "@/schematic/types"

const cell = 2.54
const at = (x: number, y: number) => ({ x: x*cell,y: y*cell })
const chip: Placement = { ref: "U1",kind: "IcPackage",...at(12,12),width: 5,height: 5,pins: 32,layout: "Leadless" }

const pinOn = (connector: string, connectorPin: number, more: Partial<BoardPin> = {}): BoardPin =>
  ({ id: connector+"-"+connectorPin,label: "P"+connectorPin,side: "left",labelAt: "right",kind: "digital",connector,connectorPin,...more })

const layoutOf = (parts: Placement[], more: object = {}): BoardLayout =>
  readLayout({ version: 1,models: ["arduino-nano"],main: "U1",width: 24*cell,height: 24*cell,print: [],soon: [],parts: [chip,...parts],...more })

const specOf = (more: Partial<BoardSpec> = {}): BoardSpec => ({
  id: "arduino-nano",name: "Bench board",category: "boards",icon: BoardIcon,headers: {},pins: [],parts: [],model: [],
  board: { vendor: "Bench",mcu: "ATmega328P",mhz: 16,volts: 5,tags: [],photo: "arduino-nano.webp",core: "AVR",memory: "32 KB / 2 KB",onBoard: [] },
  ...more,
})

const header: Placement = { ref: "J1",kind: "PinHeader",...at(4,6) }
const threeOnJ1 = { headers: { J1: vertical(count(3,1)) },pins: [1,2,3].map(n => pinOn("J1",n)) }
const part = (def: ComponentDef, id: string) => def.parts.find(p => p.id === id)!
const place = (p: Placement, device: BoardPart, more: Partial<BoardSpec> = {}) => part(boardDef(layoutOf([p]),specOf({ parts: [device],...more })),device.id)
const near = (got: unknown, want: Record<string, unknown>) => {
  for (const [key,value] of Object.entries(want)) {
    const actual = (got as Record<string, unknown>)[key]
    if (typeof value === "number") expect.soft(actual,key).toBeCloseTo(value,3)
    else if (value && typeof value === "object") near(actual,value as Record<string, unknown>)
    else expect.soft(actual,key).toBe(value)
  }
}

describe("a board definition is placed from its layout", () => {
  it("puts a header's contacts around the header's centre, in the connector's own rows and columns", () => {
    const def = boardDef(layoutOf([header]),specOf(threeOnJ1))
    expect(def.pins.map(p => [p.id,p.x,p.y])).toEqual([["J1-1",4,7],["J1-2",4,6],["J1-3",4,5]])
    const pair: Placement = { ref: "J1",kind: "PinHeader",x: 5*cell,y: 4.5*cell }
    const flat = boardDef(layoutOf([pair]),specOf({ headers: { J1: horizontal(count(1,5,2),count(2,6,2)) },pins: count(1,6).map(n => pinOn("J1",n)) }))
    expect(flat.pins.map(p => [p.connectorPin,p.x,p.y])).toEqual([[1,4,5],[2,4,4],[3,5,5],[4,5,4],[5,6,5],[6,6,4]])
  })

  it("keeps the definition's order, data and size in whole cells", () => {
    const def = boardDef(layoutOf([header],{ width: 24*cell-1 }),specOf(threeOnJ1))
    expect([def.width,def.height]).toEqual([24,24])
    expect(def.pins.map(p => p.label)).toEqual(["P1","P2","P3"])
    expect(def).not.toHaveProperty("headers")
    expect(def).not.toHaveProperty("soon")
    expect(boardLayoutOf(def)?.parts.map(p => p.ref)).toEqual(["U1","J1"])
  })

  it("follows a single pin's printed side", () => {
    const tx: BoardPin = { id: "VCP-TX",label: "TX",side: "top",labelAt: "left",kind: "digital" }
    const p: Placement = { ref: "VCP-TX",kind: "Pin",bind: "VCP-TX",...at(3,1) }
    expect(boardDef(layoutOf([p]),specOf({ pins: [tx] })).pins[0]).toMatchObject({ x: 3,y: 1,labelAt: "left" })
    expect(boardDef(layoutOf([{ ...p,labelSide: "Right" }]),specOf({ pins: [tx] })).pins[0].labelAt).toBe("right")
  })

  it("places a button with its cap, and the joystick's five contacts around its centre", () => {
    near(place({ ref: "SW1",kind: "PushButton",...at(6,6),bind: "RESET",package: "Nano" },{ type: "button",id: "RESET",label: "RESET" }),{ x: 6,y: 6,size: 1.9/cell })
    const ids = ["JOY_A","JOY_B","JOY_C","JOY_D","JOY_CTR"]
    const def = boardDef(layoutOf([{ ref: "S1",kind: "Joystick",...at(6,6) }]),specOf({ parts: ids.map(id => ({ type: "button",id,label: id })) }))
    const reach = 5.15/cell
    expect(ids.map(id => [part(def,id).x,part(def,id).y].map(v => Math.round(v*1e3)/1e3))).toEqual(
      [[6,6-reach],[6+reach,6],[6-reach,6],[6,6+reach],[6,6]].map(p => p.map(v => Math.round(v*1e3)/1e3)))
  })

  it("places an LED with the package and turn of its placement", () => {
    near(place({ ref: "D1",kind: "SmdLed",...at(6,6),angle: 90,bind: "L",color: "red",length: 2 },{ type: "led",id: "L",label: "L",color: "#ef4444" }),
      { x: 6,y: 6,style: "package",smd: { lengthMm: 2,angle: 90 } })
  })

  it("throws a slide switch towards its grip, whichever way it is turned or mirrored", () => {
    const device: BoardPart = { type: "switch",id: "BOOT",label: "BOOT" }
    const travel = .252*8.8/cell
    const slide = (more: object) => place({ ref: "S1",kind: "SlideSwitch",...at(6,6),bind: "BOOT",package: "BOOT",...more } as Placement,device)
    near(slide({}),{ x: 6,y: 6,span: travel,throws: { on: { x: 6+travel,y: 6 },off: { x: 6-travel,y: 6 } } })
    near(slide({ angle: 270 }),{ throws: { on: { x: 6,y: 6-travel },off: { x: 6,y: 6+travel } } })
    near(slide({ mirror: true }),{ throws: { on: { x: 6-travel,y: 6 },off: { x: 6+travel,y: 6 } } })
  })

  it("bridges a three-pad link's first pads while it is on, and spans a two-pad one", () => {
    const device: BoardPart = { type: "switch",id: "B0",label: "B0" }
    const bridge = (pads: 2 | 3, more: object = {}) => place({ ref: "B0",kind: "SolderBridge",...at(6,6),width: 3.81,height: 1.5,bind: "B0",pads,...more } as Placement,device)
    near(bridge(3),{ x: 6,y: 6,throws: { on: { x: 5.5,y: 6 },off: { x: 6.5,y: 6 } } })
    near(bridge(2),{ x: 5.625,y: 6,span: .75 })
    near(bridge(2,{ angle: 90 }),{ x: 6,y: 5.625,span: .75,vertical: true })
  })

  it("stands a jumper's switches on the posts each cap joins, and exposed posts carry their pins", () => {
    const links = ["VBATJ","VREFJ"]
    const jumper: Placement = { ref: "JP1",kind: "Jumper",...at(6.5,6.5),pattern: "Double",links }
    const rail = (id: string): BoardPin => ({ id,label: id,side: "bottom",labelAt: "bottom",kind: "power" })
    const def = boardDef(layoutOf([jumper]),specOf({ pins: [rail("VBAT"),rail("VREF+")],parts: links.map(id => ({ type: "switch",id,label: id })) }))
    near(part(def,"VBATJ"),{ x: 6,y: 6,span: 1,vertical: true })
    near(part(def,"VREFJ"),{ x: 7,y: 6,span: 1,vertical: true })
    expect(def.pins.map(p => [p.id,p.x,p.y])).toEqual([["VBAT",6,7],["VREF+",7,7]])
  })

  it("seats a socket so that its shell is centred on the placement", () => {
    const usb: BoardPart = { type: "usb",id: "USB",label: "USB",side: "top",connector: "mini-b",mouth: .41 }
    const placed = place({ ref: "J3",kind: "UsbConnector",...at(6,2),bind: "USB" },usb)
    expect(placed.x).toBeCloseTo(6)
    expect(placed.y).toBeLessThan(2)
  })

  it("lays a fixed link's box along its placement", () => {
    near(place({ ref: "R1",kind: "ChipResistor",...at(6,6),angle: 90,width: 1.6,height: .9,bind: "JMP1" },{ type: "link",id: "JMP1",label: "JMP1" }),
      { x: 6,y: 6,w: .9/cell,h: 1.6/cell })
  })

  it("draws the plate, the housings and the reserved areas as the board's silhouette", () => {
    const { body } = boardDef(layoutOf([header]),specOf(threeOnJ1))
    expect(body[0]).toMatchObject({ type: "rect",x: 0,y: 0,w: 24,h: 24,fill: "board" })
    expect(body.filter(s => s.type === "art").map(s => s.fill)).toEqual(["connector","chip"])
  })
})

describe("the gate refuses", () => {
  const led: BoardPart = { type: "led",id: "L",label: "L",color: "#ef4444" }
  const lamp: Placement = { ref: "D1",kind: "SmdLed",...at(6,6),bind: "L",color: "red",length: 2 }
  const slider: BoardPart = { type: "switch",id: "S",label: "S" }
  const changes = { kind: "SW",a: "a",b: "b",part: "S",closed: "off" } as const
  const cases: [string, Placement[], Partial<BoardSpec>, RegExp, object?][] = [
    ["a part the layout does not place",[],{ parts: [led] },/Missing connections L/],
    ["a part the board does not have",[lamp],{},/Invalid or duplicate led L/],
    ["a part placed twice",[lamp,{ ...lamp,ref: "D2",...at(8,8) }],{ parts: [led] },/Invalid or duplicate led L/],
    ["two parts with one id",[lamp],{ parts: [led,led] },/Duplicate part L/],
    ["two pins with one id",[header],{ ...threeOnJ1,pins: [...threeOnJ1.pins,pinOn("J1",3)] },/Duplicate pin J1-3/],
    ["a part of another kind",[lamp],{ parts: [{ type: "button",id: "L",label: "L" }] },/Invalid or duplicate led L/],
    ["an LED of another colour",[{ ...lamp,color: "green" } as Placement],{ parts: [led] },/colour of L/i],
    ["a pin whose header has no such pad",[header],{ ...threeOnJ1,pins: [...threeOnJ1.pins,pinOn("J1",4)] },/without a pad J1-4/],
    ["a pad without a pin",[header],{ ...threeOnJ1,pins: threeOnJ1.pins.slice(1) },/without a pin J1-1/],
    ["a pad drawn twice",[header],{ ...threeOnJ1,headers: { J1: vertical([1,2,2]) } },/Duplicate pad J1-2/],
    ["a header the board does not describe",[header],{},/Unknown header J1/],
    ["a header the layout leaves out",[],threeOnJ1,/Missing connections J1/],
    ["a ribbon tab in place of a header",[{ ref: "base:P15",kind: "TemporaryRibbon",...at(12,24) }],{ headers: { P15: horizontal([1],[2]) },pins: [1,2].map(n => pinOn("P15",n)) },/Unexpected connector base:P15/],
    ["rows of unequal length",[header],{ ...threeOnJ1,headers: { J1: vertical([1,2],[3]) } },/rectangular/],
    ["a contact off the grid",[{ ...header,x: 4.2*cell }],threeOnJ1,/Off-grid contact J1-3/],
    ["a contact off the board",[{ ...header,...at(4,1) }],threeOnJ1,/off-board contact J1-3/],
    ["two contacts on one point",[header,{ ref: "J2",kind: "PinHeader",...at(4,6) }],{ headers: { J1: vertical([1]),J2: vertical([1]) },pins: [pinOn("J1",1),pinOn("J2",1)] },/duplicate or off-board contact J2-1/],
    ["a change-over switch on a part with two terminals",[{ ref: "S",kind: "SolderBridge",...at(6,6),width: 3,height: 1.5,bind: "S",pads: 2 }],{ parts: [slider],model: [changes] },/change-over/],
    ["a switch that lies across the grid",[{ ref: "S",kind: "Jumper",...at(6,6),angle: 45,pattern: "Pair",links: ["S"] }],{ parts: [slider] },/along the grid/],
    ["an exposed post without its pin",[{ ref: "JP1",kind: "Jumper",...at(6.5,6),pattern: "Pair",links: ["VBATJ"] }],{ parts: [{ type: "switch",id: "VBATJ",label: "" }] },/Invalid, duplicate or off-board contact VBAT/],
    ["an area the board does not reserve",[],{},/Unexpected reservation J8/,{ soon: [{ ref: "J8",name: "J8",...at(12,4),width: 8,height: 8 }] }],
    ["a reserved area the layout leaves out",[],{ soon: ["J8"] },/Missing reservations J8/],
  ]
  it.each(cases)("%s",(_,parts,spec,message,more) => {
    expect(() => boardDef(layoutOf(parts,more),specOf(spec))).toThrow(message)
  })

  it("a layout drawn for another board", () => {
    expect(() => boardDef(layoutOf([]),specOf({ id: "arduino-uno" }))).toThrow(/arduino-uno/)
  })
})

describe("only the gate makes a board", () => {
  const made = () => boardDef(layoutOf([header]),specOf(threeOnJ1))

  it("lets a placed board and ordinary parts through", () => {
    const def = made()
    expect(admitDef(def)).toBe(def)
    expect(admitDef(getDef("resistor")!)).toBe(getDef("resistor"))
  })

  it.each([
    ["a card written by hand",(def: ComponentDef) => ({ ...def,board: { ...def.board! } })],
    ["no card at all",(def: ComponentDef) => ({ ...def,board: undefined })],
    ["other pins",(def: ComponentDef) => ({ ...def,pins: def.pins.map(p => ({ ...p })) })],
    ["other parts",(def: ComponentDef) => ({ ...def,parts: [] })],
    ["another drawing",(def: ComponentDef) => ({ ...def,body: [] })],
    ["another size",(def: ComponentDef) => ({ ...def,width: def.width+1 })],
    ["another board's card",(def: ComponentDef) => ({ ...def,id: "arduino-uno" })],
  ])("refuses a board with %s",(_,change) => {
    expect(() => admitDef(change(made()) as ComponentDef)).toThrow(/boardDef/)
  })

  it("covers every board in the registry", () => {
    const boards = allDefs().filter(d => d.category === "boards" || d.board)
    expect(boards).toHaveLength(10)
    for (const def of boards) expect.soft(boardLayoutOf(def)?.models,def.id).toContain(def.id)
  })

  it("and the seal is used by the gate and the registry alone", () => {
    const root = new URL("../../src/",import.meta.url)
    const using = readdirSync(root,{ recursive: true,encoding: "utf8" }).filter(f => /\.tsx?$/.test(f) && /\bsealBoard\b/.test(readFileSync(new URL(f,root),"utf8")))
    expect(using.map(f => f.replaceAll("\\","/")).sort()).toEqual(["schematic/boards/board-def.ts","schematic/boards/seal.ts"])
    expect(readFileSync(new URL("schematic/registry.ts",root),"utf8")).toMatch(/withPadClasses\(admitDef\(def\)\)/)
  })
})
