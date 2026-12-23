import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { boardDef, boardLayoutOf, vertical, type BoardPart, type BoardPin, type BoardSpec } from "@/schematic/boards/board-def"
import { readControl, turnControl } from "@/schematic/boards/controls"
import { readLayout, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { faceOffset } from "@/schematic/boards/mirror"
import { readBoard, sourceFor } from "@/schematic/boards/model"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { admitDef } from "@/schematic/boards/seal"
import { bodyCentre } from "@/schematic/geometry"
import { BoardIcon } from "@/schematic/icons"
import { getDef } from "@/schematic/registry"
import type { ComponentDef } from "@/schematic/types"
import contacts from "../data/module-contacts.json"
import { at, walk } from "./markup-frame"

const cell = 2.54
const chip: Placement = { ref: "U1",kind: "IcPackage",x: 25,y: 25,width: 5,height: 5,pins: 32,layout: "Leadless" }
const layoutOf = (parts: Placement[], more: object = {}): BoardLayout =>
  readLayout({ version: 1,models: ["usb-uart-ch340g"],main: "U1",width: 40,height: 40,print: [],soon: [],parts: [chip,...parts],...more })
const specOf = (more: Partial<BoardSpec> = {}): BoardSpec =>
  ({ id: "usb-uart-ch340g",name: "Bench module",category: "instruments",icon: BoardIcon,headers: {},pins: [],parts: [],model: [],...more })
const pin = (id: string): BoardPin => ({ id,label: id,side: "right",labelAt: "left",kind: "digital" })
const header: Placement = { ref: "UART",kind: "PinHeader",x: 38,y: 10 }
const onUart = { headers: { UART: vertical(["A","B","C"]) },pins: ["A","B","C"].map(pin) }
const frame = { x: 38-10*cell,y: 10-2*cell,width: 10*cell,height: 4*cell }
const posts = ["5V","VCC","3V3"]
const selector: Placement = { ref: "JP1",kind: "Jumper",x: 5*cell,y: 5*cell,angle: 90,pattern: "Three posts",links: ["VIO","VIO"],posts }
const throws: BoardPart = { type: "switch",id: "VIO",label: "VIO",initial: { on: false } }
const picked = specOf({ pins: posts.map(pin),parts: [throws],model: [{ kind: "SW",a: "VCC",b: "3V3",part: "VIO",closed: "off" }] })

describe("a definition's box may stand anywhere on the board", () => {
  it("counts contacts from the frame's corner and keeps the frame's size", () => {
    const def = boardDef(layoutOf([header],{ frame }),specOf(onUart))
    expect([def.width,def.height]).toEqual([10,4])
    expect(def.pins.map(p => [p.id,p.x,p.y])).toEqual([["A",10,1],["B",10,2],["C",10,3]])
    expect(def.body[0]).toMatchObject({ type: "rect",fill: "board",w: 15.748 })
    expect((def.body[0] as { x: number }).x).toBeCloseTo(-frame.x/cell,3)
  })

  it("still refuses a contact off the frame's grid or off the board", () => {
    expect(() => boardDef(layoutOf([header],{ frame: { ...frame,x: frame.x+.4 } }),specOf(onUart))).toThrow(/Off-grid contact A/)
    const outside = layoutOf([{ ...header,x: 39.5 }],{ frame: { ...frame,x: 39.5-10*cell } })
    expect(() => boardDef(outside,specOf(onUart))).toThrow(/off-board contact A/)
  })

  it.each([{ width: 9.5*cell },{ height: 0 },{ x: Infinity },{ angle: 90 }])("refuses a frame with %j", patch => {
    expect(() => layoutOf([header],{ frame: { ...frame,...patch } })).toThrow()
  })

  it("keeps the reference beside a part that is no board, and none on a board", () => {
    expect(boardDef(layoutOf([header],{ frame }),specOf(onUart)).body.filter(s => s.type === "text").map(s => s.text)).toEqual(["{ref}"])
    expect(getDef("arduino-uno")!.body.some(s => s.type === "text")).toBe(false)
  })
})

describe("a cap that one change-over switch throws", () => {
  const def = boardDef(layoutOf([selector]),picked)

  it("stands on posts that are the module's own pins", () => {
    expect(def.pins.map(p => [p.id,p.x,p.y])).toEqual([["5V",5,4],["VCC",5,5],["3V3",5,6]])
    expect(def.parts[0]).toMatchObject({ x: 5,y: 5,span: 1,throws: { on: { x: 5,y: 4 },off: { x: 5,y: 6 } } })
  })

  it("sits on the first pair while the switch is on and on the second while it is off", () => {
    expect(readControl(selector,def,{})).toBe(2)
    expect(readControl(selector,def,{ VIO: { on: true } })).toBe(1)
    expect(turnControl(selector,def,{},1)).toEqual([["VIO",{ on: true }]])
    expect(turnControl(selector,def,{},2)).toEqual([])
    expect(turnControl(selector,def,{},0)).toEqual([["VIO",{ on: true }]])
    expect(turnControl(selector,def,{ VIO: { on: true } },0)).toEqual([["VIO",{ on: false }]])
  })

  it.each([
    ["one switch on two caps that are independent",{ pattern: "Double",posts: undefined }],
    ["fewer names than posts",{ posts: ["5V","VCC"] }],
  ])("refuses %s", (_,patch) => {
    const { posts: _posts,...rest } = { ...selector,...patch } as typeof selector
    expect(() => layoutOf([patch.posts ? { ...rest,posts: patch.posts } as Placement : rest as Placement])).toThrow(/Invalid placement JP1/)
  })
})

describe("the gate for a part that is no board", () => {
  const usb: BoardPart = { type: "usb",id: "USB",label: "USB",side: "left",connector: "usb-a-plug",reach: 19 }
  const plug = (x: number): Placement => ({ ref: "USB",kind: "UsbConnector",x,y: 20,bind: "USB" })

  it("lets a plug reach past the board's edge but not stand clear of it", () => {
    expect(boardDef(layoutOf([plug(-5)]),specOf({ parts: [usb] })).parts[0].x).toBeCloseTo((-5-9.5)/cell,3)
    expect(() => boardDef(layoutOf([plug(-10)]),specOf({ parts: [usb] }))).toThrow(/USB stands clear/)
    expect(() => layoutOf([{ ...chip,ref: "U2",x: -5 }])).toThrow(/Invalid location U2/)
  })

  it("takes the pin of a single contact from the definition alone", () => {
    const pad: Placement = { ref: "A",kind: "Pin",bind: "A",x: 5*cell,y: 5*cell }
    expect(boardDef(layoutOf([pad]),specOf({ pins: [pin("A")] })).pins[0]).toMatchObject({ x: 5,y: 5 })
    expect(() => boardDef(layoutOf([pad]),specOf())).toThrow(/contact A/)
  })

  it("needs a chip as the main part only where the layout has one", () => {
    const crystal: Placement = { ref: "Y1",kind: "Crystal",x: 20,y: 20,width: 10.9,height: 4.65,form: "Metal" }
    const alone = { version: 1,models: ["usb-uart-ch340g"],width: 40,height: 40,print: [],soon: [],parts: [crystal] }
    expect(readLayout({ ...alone,main: "Y1" }).main).toBe("Y1")
    expect(() => readLayout({ ...alone,main: "Y2" })).toThrow(/main part is not on the board/)
    expect(() => layoutOf([{ ...crystal,x: 8,y: 8 }],{ main: "Y1" })).toThrow(/must be an IC package/)
  })

  it("needs a card for a board and refuses a module changed after the gate", () => {
    expect(() => boardDef(layoutOf([]),specOf({ category: "boards" }))).toThrow(/board card/)
    const def = boardDef(layoutOf([header],{ frame }),specOf(onUart))
    expect(admitDef(def)).toBe(def)
    expect(() => admitDef({ ...def,body: [] })).toThrow(/must come from boardDef/)
    expect(() => admitDef({ ...def,assembly: { headers: {} } })).toThrow(/must come from boardDef/)
  })
})

const modules = Object.entries<BoardLayout>(moduleLayouts).flatMap(([key,layout]) => layout.models.map(id => [id,key,layout] as const))

describe.each(modules)("%s", (id,key,layout) => {
  const def = getDef(id)!

  it("has not moved a pin, resized its box or lost its reference: saved wires still end on it", () => {
    const { size,pins } = contacts[id as keyof typeof contacts]
    expect([def.width,def.height]).toEqual(size)
    expect(def.pins.map(p => [p.id,p.x,p.y,p.side])).toEqual(pins)
    expect(def.body.filter(s => s.type === "text").map(s => s.text)).toEqual(["{ref}"])
  })

  it("comes from its layout, which survives JSON", () => {
    expect(boardLayoutOf(def)).toBe(layout)
    expect(readBoard(JSON.parse(JSON.stringify(layout)))).toEqual(layout)
    expect(admitDef(def)).toBe(def)
  })

  it("matches its parts inventory", () => {
    const inventory: Record<string,string> = JSON.parse(readFileSync(new URL("./modules/"+key+".json",import.meta.url),"utf8"))
    expect(Object.fromEntries(layout.parts.map(p => [p.ref,p.kind]))).toEqual(inventory)
  })

  it.each([0,90,180,270].flatMap(rotation => [false,true].map(mirror => ({ rotation: rotation as 0 | 90 | 180 | 270,mirror }))))("draws every contact on its pin, $rotation° mirror $mirror", ({ rotation,mirror }) => {
    const markup = renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(id),rotation,mirror,px: 12,focus: false,contacts: true,states: {} }))
    const shift = faceOffset(layout,mirror)
    const drawn = new Map<string,{ x: number; y: number }>()
    let name = ""
    walk(markup,(_,attributes,matrix) => {
      if (attributes["data-pin"]) name = attributes["data-pin"]
      if ("data-marker" in attributes) drawn.set(name,at(matrix,+attributes.cx,+attributes.cy))
    })
    expect(drawn.size).toBeGreaterThan(2)
    for (const [pinId,p] of drawn) {
      const own = def.pins.find(item => item.id === pinId)!
      expect.soft((p.x+shift.x)/cell,pinId+" x").toBeCloseTo(mirror ? def.width-own.x : own.x,3)
      expect.soft((p.y+shift.y)/cell,pinId+" y").toBeCloseTo(own.y,3)
    }
  })

  it("turns about the same point as before", () => {
    const { size } = contacts[id as keyof typeof contacts]
    const plain = { ...def,width: size[0],height: size[1] } as ComponentDef
    expect(bodyCentre(def,{ rotation: 90,mirror: false })).toEqual(bodyCentre(plain,{ rotation: 90,mirror: false }))
  })
})
