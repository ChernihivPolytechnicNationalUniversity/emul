import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { capsOf, isWired, joystickButtons, readControl, turnControl, type PartStates, type Patch } from "@/schematic/boards/controls"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor, type BoardLayout, type Placement } from "@/schematic/boards/model"
import { jumperPatterns, seatedCaps } from "@/schematic/jumper"
import { slidePackages } from "@/schematic/slide-switch"

const applied = (states: PartStates, patches: Patch[]) => patches.reduce<PartStates>((all,[id,state]) => ({ ...all,[id]: { ...all[id],...state } }),states)
const draw = (layout: BoardLayout, states: PartStates, contacts = true) => renderToStaticMarkup(createElement(BoardFace,{
  layout,source: sourceFor(layout.models[0]),rotation: 0,px: 9.45,focus: false,selected: false,pick: () => {},select: () => {},states,contacts,change: () => {},
}))
const inputs = ["PushButton","SolderBridge","ZeroOhmLink","ZeroOhmSelector","SmdLed","UsbConnector","DcConnector"]

describe.each(Object.entries(layouts))("%s", (_,layout) => {
  const source = sourceFor(layout.models[0])
  const ids = new Set(source.parts.map(p => p.id))

  it("reads back every state a control is turned to and writes only parts the definition has", () => {
    for (const p of layout.parts.filter(p => inputs.includes(p.kind))) for (const next of [true,false,true]) {
      const patches = turnControl(p,source,{},next)
      expect.soft(readControl(p,source,applied({},patches)),p.ref+" "+next).toBe(next)
      if (isWired(p)) for (const [id] of patches) expect.soft(ids.has(id),p.ref+" writes "+id).toBe(true)
      else expect.soft(ids.has(p.ref),p.ref+" has no electrical model").toBe(false)
    }
  })

  it("reads back every position a slide switch is moved to and writes only its own part", () => {
    for (const p of layout.parts) {
      if (p.kind !== "SlideSwitch") continue
      const { positions } = slidePackages[p.package]
      for (const next of [...Array(positions).keys(),0]) {
        const patches = turnControl(p,source,{},next)
        expect.soft(patches.map(([id]) => id)).toEqual([p.bind])
        expect.soft(ids.has(p.bind)).toBe(true)
        expect.soft(readControl(p,source,applied({},patches)),p.ref+" "+next).toBe(next)
      }
      expect.soft(readControl(p,source,{ [p.bind]: { on: true } }),p.ref+" saved on").toBe(positions-1)
      expect.soft(readControl(p,source,{ [p.bind]: { on: false } }),p.ref+" saved off").toBe(0)
    }
  })

  it("draws every saved jumper combination, including caps that cannot sit side by side", () => {
    const states = layout.parts.flatMap((p): PartStates[] => p.kind !== "Jumper" ? [] :
      Array.from({ length: 1 << p.links.length },(_,mask) => Object.fromEntries(p.links.map((id,i) => [id,{ on: !!(mask & 1 << i) }]))))
    for (const saved of states) expect(() => draw(layout,saved),JSON.stringify(saved)).not.toThrow()
  })

  it("leaves the contacts to the pin layer without losing a printed name", () => {
    const alone = draw(layout,{}), beneath = draw(layout,{},false)
    const names = (image: string) => [...image.matchAll(/<text[^>]*>(.*?)<\/text>/gs)].map(m => m[1].replace(/<[^>]+>/g,"")).sort()
    expect(alone).toContain("data-marker")
    expect(beneath).not.toMatch(/data-marker|data-nc|data-switch-contact/)
    expect(names(beneath)).toEqual(names(alone))
  })
})

const joystick = layouts["open746i-c"].parts.find(p => p.kind === "Joystick")!
const open = sourceFor("open746i-c")

it("closes one joystick contact at a time and opens the last one on release", () => {
  let states: PartStates = {}
  for (const next of ["up","right","center","down","left"] as const) {
    states = applied(states,turnControl(joystick,open,states,next))
    expect(Object.keys(states).filter(id => states[id].pressed)).toEqual([joystickButtons[next]])
    expect(readControl(joystick,open,states)).toBe(next)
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
  for (const [id,state] of patches) expect(state.on).toBe(!before.includes(selector.links.indexOf(id)+1))
})

it("never seats two caps on one post", () => {
  for (const [name,{ choices }] of Object.entries(jumperPatterns)) for (let mask = 0; mask < 1 << choices.length; mask++) {
    const seated = seatedCaps(name as keyof typeof jumperPatterns,capsOf(mask))
    const posts = seated.flatMap(i => [...choices[i-1]])
    expect.soft(new Set(posts).size,name+" "+mask).toBe(posts.length)
    expect.soft(mask > 0 && !seated.length,name+" "+mask+" keeps a cap").toBe(false)
  }
})
