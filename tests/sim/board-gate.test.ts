import { readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { boardDef, boardLayoutOf, count, horizontal, vertical, type BoardPart, type BoardPin, type BoardSpec } from "@/schematic/boards/board-def"
import { drawnByHand, placedParts } from "@/schematic/boards/admission"
import { admitted, readLayout, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { bareLayouts } from "@/schematic/boards/bare-layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { cornerOf, workingProfile } from "@/schematic/boards/profile"
import { admitDef } from "@/schematic/boards/seal"
import { slideCases, slideOffset } from "@/schematic/slide-switch"
import { CATALOGUE } from "@/schematic/catalogue.gen"
import { BoardIcon } from "@/schematic/icons"
import { partPolicies } from "@/schematic/part-library"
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
    near(place({ ref: "SW1",kind: "PushButton",...at(6,6),bind: "RESET",package: "4 × 2.5, cap Ø 1.9" },{ type: "button",id: "RESET",label: "RESET" }),{ x: 6,y: 6,size: 1.9/cell })
    const ids = ["JOY_A","JOY_B","JOY_C","JOY_D","JOY_CTR"]
    const def = boardDef(layoutOf([{ ref: "S1",kind: "Joystick",...at(6,6) }]),specOf({ parts: ids.map(id => ({ type: "button",id,label: id })) }))
    const reach = 5.15/cell
    expect(ids.map(id => [part(def,id).x,part(def,id).y].map(v => Math.round(v*1e3)/1e3))).toEqual(
      [[6,6-reach],[6+reach,6],[6-reach,6],[6,6+reach],[6,6]].map(p => p.map(v => Math.round(v*1e3)/1e3)))
  })

  it("places an LED with the package and turn of its placement", () => {
    near(place({ ref: "D1",kind: "SmdLed",...at(6,6),angle: 90,bind: "L",color: "red",length: 2 },{ type: "led",id: "L",label: "L",color: "#ef4444" }),
      { x: 6,y: 6,style: "package",smd: { lengthMm: 2,widthMm: 1.25,angle: 90 } })
  })

  it("throws a slide switch towards its grip, whichever way it is turned or mirrored", () => {
    const device: BoardPart = { type: "switch",id: "BOOT",label: "BOOT" }
    const travel = slideOffset(slideCases.DPDT,1)/cell
    const slide = (more: object) => place({ ref: "S1",kind: "SlideSwitch",...at(6,6),bind: "BOOT",package: "DPDT",...more } as Placement,device)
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
    ["a header in place of a ribbon tab",[header],{ ...threeOnJ1,headers: { J1: { ...vertical(count(3,1)),ribbon: true } } },/Unexpected connector J1/],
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

  const slide = (name: "DPDT" | "DP3T"): Placement => ({ ref: "S1",kind: "SlideSwitch",...at(6,6),package: name,bind: "S" })
  const three: BoardPart = { ...slider,positions: ["A","B","C"] } as BoardPart
  const reaching = (of: number) => ({ parts: [of === 3 ? three : slider],model: [{ kind: "SW",a: "a",b: "b",part: "S",closed: { at: 0,of } }] }) as Partial<BoardSpec>
  it("a slide switch whose case has another number of positions than its circuit", () => {
    expect(() => boardDef(layoutOf([slide("DPDT")]),specOf(reaching(2)))).not.toThrow()
    expect(() => boardDef(layoutOf([slide("DP3T")]),specOf(reaching(3)))).not.toThrow()
    expect(() => boardDef(layoutOf([slide("DP3T")]),specOf({ parts: [slider] }))).toThrow(/S1 has 3 positions, its circuit 2/)
    expect(() => boardDef(layoutOf([slide("DPDT")]),specOf(reaching(3)))).toThrow(/S1 has 2 positions, its circuit 3/)
    expect(() => boardDef(layoutOf([slide("DP3T")]),specOf({ ...reaching(3),model: reaching(2).model }))).toThrow(/S1 has 3 positions, its circuit 2/)
  })

  it("a layout that did not come from the reader, or a copy of one that did", () => {
    const read = layoutOf([header])
    expect(Object.isFrozen(read)).toBe(true)
    for (const copy of [structuredClone(read),{ ...read },Object.freeze({ ...read }) as BoardLayout])
      expect.soft(() => boardDef(copy,specOf(threeOnJ1))).toThrow(/readLayout/)
  })

  it("a layout drawn for another board", () => {
    expect(() => boardDef(layoutOf([]),specOf({ id: "arduino-uno" }))).toThrow(/arduino-uno/)
  })
})

describe("the reader refuses", () => {
  const board = layouts["open746i-c"]
  it("the temporary tab anywhere but on its own board", () => {
    const tab: Placement = { ref: "base:P15",kind: "TemporaryRibbon",...at(12,22) }
    expect(() => layoutOf([tab])).toThrow(/Invalid placement base:P15/)
    expect(() => readLayout(structuredClone(board))).not.toThrow()
    expect(admitted("TemporaryRibbon","base:P14",["open746i-c"])).toBe(false)
    expect(() => readLayout({ ...structuredClone(board),models: ["open746i-c","arduino-nano"] })).toThrow(/Invalid placement base:P15/)
  })

  it("the temporary tab while a part inside it is not approved", () => {
    const policies = partPolicies as Record<string,{ status: string }>
    const approved = policies.Pin
    const tab = () => admitted("TemporaryRibbon","base:P15",["open746i-c"])
    expect(tab()).toBe(true)
    try {
      policies.Pin = { status: "candidate" }
      expect(tab()).toBe(false)
    } finally {
      policies.Pin = approved
    }
  })

  it.each<[string,Placement]>([
    ["a push button",{ ref: "SW1",kind: "PushButton",...at(6,6),package: "6 × 6, cap Ø 3.1",bind: "SW1",print: { first: "K1" } } as Placement],
    ["a zero-ohm link",{ ref: "R1",kind: "ZeroOhmLink",...at(6,6),width: 1.6,height: .8,bind: "R1",print: { scale: 90 } }],
    ["a zero-ohm selector",{ ref: "R1",kind: "ZeroOhmSelector",...at(6,6),width: 2.4,height: .8,bind: "R1",print: { scale: 90 } }],
  ])("another marking for one model on %s, which never draws it",(_,placed) => {
    const other = (ref: string) => layoutOf([placed],{ modelPrint: { "arduino-nano": { [ref]: { first: "X" } } } })
    expect(() => layoutOf([placed])).not.toThrow()
    expect(() => other(placed.ref)).toThrow(/Unexpected assembly fields/)
  })

  it("a shield edge that folds over itself", () => {
    const uno = layouts["arduino-uno"]
    const step = (shieldStep: number) => () => readLayout({ ...structuredClone(uno),shieldStep })
    for (const fine of [6.35,25.4,uno.height-2.794]) expect.soft(step(fine),String(fine)).not.toThrow()
    for (const folded of [0,6.34,uno.height-2.79,uno.height]) expect.soft(step(folded),String(folded)).toThrow(/shield step/)
  })
})

describe("the outline of a board", () => {
  it.each(Object.entries({ ...layouts,...moduleLayouts }))("%s does not depend on the order of its models",(_,layout) => {
    const profile = workingProfile(layout), corner = cornerOf(layout)
    const turned = { ...layout,models: layout.models.toReversed() }
    expect(workingProfile(turned)).toEqual(profile)
    expect(cornerOf(turned)).toEqual(corner)
  })

  it("is not guessed for models with two outlines or with none", () => {
    const nano = layouts["arduino-nano"]
    expect(() => workingProfile({ ...nano,models: ["arduino-nano","arduino-uno"] })).toThrow(/one outline/)
    expect(() => workingProfile({ ...nano,models: ["gy-521"] })).toThrow(/one outline/)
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
    ["its circuit left out",(def: ComponentDef) => Object.fromEntries(Object.entries(def).filter(([key]) => key !== "model"))],
    ["another size",(def: ComponentDef) => ({ ...def,width: def.width+1 })],
    ["another board's card",(def: ComponentDef) => ({ ...def,id: "arduino-uno" })],
  ])("refuses a board with %s",(_,change) => {
    expect(() => admitDef(change(made()) as ComponentDef)).toThrow(/boardDef/)
  })

  it.each(["hc-sr04","arduino-nano","lcd-1602"])("refuses %s drawn by hand, whatever it says of itself", id => {
    const { assembly: _,board: __,...rest } = getDef(id)!
    const byHand: ComponentDef = { ...rest,category: "ics",body: [{ type: "rect",x: 0,y: 0,w: 9,h: 9,fill: "board" }] }
    expect(() => admitDef(byHand)).toThrow(new RegExp(id+".*boardDef"))
  })

  it("refuses a new part drawn by hand, and a hand-drawn part that calls itself a board", () => {
    const resistor = getDef("resistor")!
    expect(() => admitDef({ ...resistor,id: "gy-521" })).toThrow(/gy-521.*boardDef/)
    expect(() => admitDef({ ...resistor,category: "boards" })).toThrow(/boardDef/)
    expect(() => admitDef({ ...resistor,assembly: made().assembly })).toThrow(/boardDef/)
  })

  it("and knows the parts from its own lists, which match the layouts and the registry", () => {
    const placed = [...Object.values(layouts),...Object.values(moduleLayouts),...Object.values<BoardLayout>(bareLayouts)].flatMap(layout => layout.models)
    expect([...placedParts].sort()).toEqual([...placed].sort())
    expect([...placedParts,...drawnByHand].sort()).toEqual(CATALOGUE.map(entry => entry.id).sort())
    for (const list of [placedParts,drawnByHand]) expect.soft(() => (list as string[]).push("x")).toThrow()
  })

  it("nothing inside a placed part can be changed afterwards, its circuit included", () => {
    const model: NonNullable<ComponentDef["model"]> = [{ kind: "R",a: "J1-1",b: "J1-2",value: 1000 } as never]
    const def = boardDef(layoutOf([header]),{ ...specOf(threeOnJ1),model: Object.freeze(model) as typeof model })
    expect(() => Object.assign(def.model![0],{ value: 1 })).toThrow(TypeError)
    const fixed = (value: unknown): boolean => !value || typeof value !== "object" || Object.isFrozen(value) && Object.values(value).every(fixed)
    expect(Object.entries(def).filter(([key,value]) => key !== "icon" && !fixed(value))).toEqual([])
  })

  it("a copy with another card has no layout to show", () => {
    const def = made()
    expect(boardLayoutOf(def)).toBeDefined()
    expect(boardLayoutOf({ ...def,board: { ...def.board! } })).toBeUndefined()
  })

  it("the reader works on a copy and leaves what it was given alone", () => {
    const given = structuredClone(layouts["arduino-nano"])
    expect(readLayout(given)).not.toBe(given)
    expect(Object.isFrozen(given)).toBe(false)
  })

  it.each(allDefs().map(def => [def.id,def] as const))("%s is in the registry exactly as it was admitted",(id,def) => {
    expect(admitDef(def)).toBe(def)
    if (!placedParts.includes(id)) return
    expect(Object.isFrozen(def.model)).toBe(true)
    expect(() => def.model!.push(def.model![0])).toThrow(TypeError)
    for (const element of def.model!) expect.soft(Object.isFrozen(element),element.kind).toBe(true)
  })

  it("covers every board in the registry", () => {
    const boards = allDefs().filter(d => d.category === "boards" || d.board)
    expect(boards).toHaveLength(11)
    for (const def of boards) expect.soft(boardLayoutOf(def)?.models,def.id).toContain(def.id)
  })

  it("and the seal is used by the gate and the registry alone", () => {
    const root = new URL("../../src/",import.meta.url)
    const using = readdirSync(root,{ recursive: true,encoding: "utf8" }).filter(f => /\.tsx?$/.test(f) && /\bsealBoard\b/.test(readFileSync(new URL(f,root),"utf8")))
    expect(using.map(f => f.replaceAll("\\","/")).sort()).toEqual(["schematic/boards/board-def.ts","schematic/boards/seal.ts"])
    expect(readFileSync(new URL("schematic/registry.ts",root),"utf8")).toMatch(/byId\.set\(def\.id, admitDef\(def\)\)/)
  })
})
