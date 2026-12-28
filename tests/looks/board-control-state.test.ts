import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { capsOf, joystickButtons, readControl, turnControl, type PartStates, type Patch } from "@/schematic/boards/controls"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor, type BoardLayout, type Placement } from "@/schematic/boards/model"
import { jumperPatterns, seatedCaps } from "@/schematic/jumper"
import { slideCases } from "@/schematic/slide-switch"
import { boardMarkup } from "../lib/board-markup"

const applied = (states: PartStates, patches: Patch[]) => patches.reduce<PartStates>((all,[id,state]) => ({ ...all,[id]: { ...all[id],...state } }),states)
const draw = (layout: BoardLayout, states: PartStates, full = false) => renderToStaticMarkup(createElement(BoardFace,{
  layout,source: sourceFor(layout.models[0]),rotation: 0,px: 9.45,focus: false,full,states,change: () => {},
}))
const inputs = ["PushButton","SolderBridge","ZeroOhmLink","ZeroOhmSelector","SmdLed","UsbConnector","DcConnector"]

describe.each(Object.entries(layouts))("%s", (_,layout) => {
  const source = sourceFor(layout.models[0])
  const ids = new Set(source.parts.map(p => p.id))

  it("reads back every state and position a control is moved to and writes only parts the definition has", () => {
    for (const p of layout.parts.filter(p => inputs.includes(p.kind))) for (const next of [true,false,true]) {
      const patches = turnControl(p,source,{},next)
      expect.soft(readControl(p,source,applied({},patches)),p.ref+" "+next).toBe(next)
      for (const [id] of patches) expect.soft(ids.has(id),p.ref+" writes "+id).toBe(true)
    }
    for (const p of layout.parts.filter(p => p.kind === "SlideSwitch")) {
      const { positions } = slideCases[p.package]
      for (const next of [...Array(positions).keys(),0]) {
        const patches = turnControl(p,source,{},next)
        expect.soft(patches.map(([id]) => id),p.ref+" "+next+" writes only its own part").toEqual([p.bind])
        expect.soft(ids.has(p.bind),p.ref+" writes "+p.bind).toBe(true)
        expect.soft(readControl(p,source,applied({},patches)),p.ref+" "+next).toBe(next)
      }
      expect.soft(readControl(p,source,{ [p.bind]: { on: true } }),p.ref+" saved on").toBe(positions-1)
      expect.soft(readControl(p,source,{ [p.bind]: { on: false } }),p.ref+" saved off").toBe(0)
    }
  })

  it("leaves the contacts to the pin layer without losing a printed name", () => {
    const { face,pins } = boardMarkup(source)
    const names = (image: string) => [...image.matchAll(/<text[^>]*>(.*?)<\/text>/gs)].map(m => m[1].replace(/<[^>]+>/g,"")).sort()
    expect(pins).toContain("data-marker")
    expect(names(face).length).toBeGreaterThan(0)
    expect(names(face)).toEqual(names(draw(layout,{},true)))
  })
})

const joystick = layouts["open746i-c"].parts.find(p => p.kind === "Joystick")!
const open = sourceFor("open746i-c")

describe("board controls", () => {
  it.each(Object.entries(layouts).filter(([,{ parts }]) => parts.some(p => p.kind === "Jumper")))("%s draws every saved jumper combination, impossible caps included", (_,layout) => {
    const states = layout.parts.filter(p => p.kind === "Jumper").flatMap((p): PartStates[] =>
      Array.from({ length: 1 << p.links.length },(_,mask) => Object.fromEntries(p.links.map((id,i) => [id,{ on: !!(mask & 1 << i) }]))))
    for (const saved of states) expect.soft(() => draw(layout,saved),JSON.stringify(saved)).not.toThrow()
  })

  it("closes one joystick contact at a time and opens the last one on release", () => {
    let states: PartStates = {}
    for (const next of ["up","right","center","down","left"] as const) {
      states = applied(states,turnControl(joystick,open,states,next))
      expect(Object.keys(states).filter(id => states[id].pressed), `${next}`).toEqual([joystickButtons[next]])
      expect(readControl(joystick,open,states), `${next}`).toBe(next)
    }
    states = applied(states,turnControl(joystick,open,states,"neutral"))
    expect(Object.values(states).some(s => s.pressed)).toBe(false)
    expect(turnControl(joystick,open,states,"neutral")).toEqual([])
  })

  it("moves a shared-post cap by opening the first link and closing the second", () => {
    const selector = layouts["open746i-c"].parts.find((p): p is Extract<Placement,{ kind: "Jumper" }> => p.ref === "base:JMP5")!
    const before = capsOf(Number(readControl(selector,open,{})))
    const patches = turnControl(selector,open,{},before.reduce((mask,i) => mask | 1 << (i ^ 3)-1,0))
    expect(patches.length).toBeGreaterThan(0)
    for (const [id,state] of patches) expect(state.on, id).toBe(!before.includes(selector.links.indexOf(id)+1))
  })

  it("never seats two caps on one post", () => {
    for (const [name,{ choices }] of Object.entries(jumperPatterns)) for (let mask = 0; mask < 1 << choices.length; mask++) {
      const seated = seatedCaps(name as keyof typeof jumperPatterns,capsOf(mask))
      const posts = seated.flatMap(i => [...choices[i-1]])
      expect.soft(new Set(posts).size,name+" "+mask).toBe(posts.length)
      expect.soft(mask > 0 && !seated.length,name+" "+mask+" keeps a cap").toBe(false)
    }
  })
})
