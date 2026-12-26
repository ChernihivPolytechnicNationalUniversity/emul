import { gasSensorPlastics } from "@/schematic/gas-sensor"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { LiveView } from "@/components/field/live-view"
import { PinHeader } from "@/components/field/PinHeader"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { ledRoom } from "@/schematic/boards/focus"
import { beaconLength } from "@/schematic/focus"
import { assemblyHeader, placementLabel, readBoard, sourceFor, type BoardLayout, type Placement } from "@/schematic/boards/model"
import { isSymbolPart } from "@/schematic/symbol-parts"
import { ledBody } from "@/schematic/smd-led"
import { penetration } from "@/schematic/oriented-box"
import { headerFootprint } from "@/schematic/pin-header"
import { encoderDetents, encoderShafts } from "@/schematic/push-encoder"
import { allDefs } from "@/schematic/registry"
import { onField, partOnField } from "../lib/on-field"

vi.mock("@/sim/sim-store", async original => ({ ...await original<typeof import("@/sim/sim-store")>(),useObjectDamage: () => undefined,useObjectLive: () => false }))

const rotations = [0,90,180,270] as const
function draw(layout: BoardLayout, px: number, focus = true, rotation: typeof rotations[number] = 0, states = {}) {
  return renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(layout.models[0]),rotation,px,focus,states }))
}

const everything = Object.entries({ ...layouts,...moduleLayouts })

describe.each(everything)("%s", (_,layout) => {
  it("draws real components in every rotation and at every tier without an invalid number", () => {
    for (const rotation of rotations) for (const px of [.6,2,4,9.45,30]) {
      const image = draw(layout,px,true,rotation)
      expect.soft(image.length,rotation+"° "+px).toBeGreaterThan(1000)
      expect.soft(image,rotation+"° "+px).not.toMatch(/NaN|Infinity|undefined/)
    }
  })
})

const uno = layouts["arduino-uno"]
const patched = (kind: Placement["kind"], patch: object): BoardLayout =>
  ({ ...uno,parts: uno.parts.map(p => p.kind === kind ? { ...p,...patch } as Placement : p) })

it("every label keeps its given angle on the upright board and never reads upside down on a turned one", () => {
  for (const side of ["top","right","bottom","left"]) for (const angle of [0,90,270]) for (const rotation of rotations) {
    const layout = patched("ChipCapacitor",{ label: { text: "C1",side,angle } })
    expect(() => readBoard(layout)).not.toThrow()
    const label = placementLabel(layout.parts.find(p => p.kind === "ChipCapacitor")!,rotation)!
    expect(label.angle).toBeLessThan(360)
    const seen = (label.angle+rotation)%360
    if (rotation) expect(seen >= 90 && seen < 270,side+angle+"/"+rotation).toBe(false)
    else expect(label.angle,side+angle).toBe(angle)
    expect(() => draw(layout,30,true,rotation)).not.toThrow()
  }
})

const nucleo = layouts["nucleo-f429zi"]
it.each([{},{ angle: 0 },{ scale: 5 },{ angle: 0,scale: 90 },{ scale: 90,first: "0" }])("a zero marking %o the renderer cannot draw is refused with the layout", print => {
  const parts = nucleo.parts.map(p => p.kind === "ZeroOhmLink" ? { ...p,print } as Placement : p)
  expect(parts).not.toEqual(nucleo.parts)
  expect(() => readBoard({ ...nucleo,parts })).toThrow()
})

it("an indicator's caption stays where it is printed and the growing lamp stops 0.1 mm short of it", () => {
  const layout = layouts["arduino-nano"]
  const lamp = layout.parts.find(p => p.ref === "PWR")!
  if (lamp.kind !== "SmdLed") throw Error("PWR must be an indicator")
  const room = ledRoom(layout).get("PWR")!
  const caption = (px: number) => draw(layout,px).match(/<g data-ref="PWR".*?<\/text>/s)![0].match(/<text[^>]*translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number)
  const drawn = (px: number) => ledBody(lamp.length,beaconLength(lamp.length,px,room))
  expect(drawn(4).height).toBeGreaterThan(drawn(30).height)
  for (const px of [4,5,6,8,12]) expect(caption(px),px+" px/mm").toEqual(caption(30))
  expect(Math.abs(caption(30)[1])).toBeGreaterThan(Math.abs(caption(30)[0]))
  const gap = placementLabel(lamp)!.gap-(drawn(4).height-drawn(30).height)/2
  expect(gap).toBeGreaterThanOrEqual(.1-1e-6)
  expect(gap).toBeLessThan(.11)
})

it("indicators at mixed angles leave each other room", () => {
  const lamp = (ref: string,x: number,y: number,angle: number): Placement => ({ ref,x,y,angle,kind: "SmdLed",color: "red",length: 1.6,bind: ref })
  for (const [a,b] of [[0,90],[45,45],[45,0],[45,135]]) {
    const parts = [lamp("A",10,10,a),lamp("B",11.9,11.9,b)]
    const room = ledRoom({ ...uno,parts })
    const box = (p: Placement,length: number) => ({ x: p.x,y: p.y,...ledBody(1.6,length),angle: p.angle! })
    const reach = room.get("A")!
    expect(penetration(box(parts[0],reach),box(parts[1],Math.max(1.6,reach))),a+"/"+b).toBeLessThanOrEqual(-.2)
    expect(penetration(box(parts[0],reach+.01),box(parts[1],Math.max(1.6,reach+.01))),a+"/"+b).toBeGreaterThan(-.2)
  }
})

it("module contacts gain contrast continuously, without steps", () => {
  const opacity = (px: number) => Number(draw(layouts["open746i-c"],px).match(/data-daughter.*?<\/g><g opacity="([\d.]+)"/s)![1])
  const values = Array.from({ length: 101 },(_,i) => opacity(1.9+i*.0125))
  values.slice(1).forEach((value,i) => {
    expect.soft(value).toBeGreaterThanOrEqual(values[i])
    expect.soft(value-values[i]).toBeLessThan(.01)
  })
  expect(values.at(-1)!).toBeGreaterThan(values[0]+.25)
})

it("the collision body of a box header covers its drawn shroud", () => {
  const board = layouts["olimex-stm32-h405"]
  const part = board.parts.find(p => p.ref === "JTAG")!
  if (part.kind !== "PinHeader") throw Error("JTAG must be a header")
  const header = assemblyHeader(sourceFor("olimex-stm32-h405"),part)
  const image = renderToStaticMarkup(createElement(PinHeader,{ header,grid: 1,placement: "Printed" }))
  const [width,height] = image.match(/data-shroud="\w+"><rect[^>]*? width="([\d.]+)" height="([\d.]+)"/)!.slice(1).map(Number)
  expect(headerFootprint(header)).toEqual({ across: width,along: height })
  expect(headerFootprint({ ...header,shroud: undefined })).toEqual({ across: 2,along: 10 })
})

const ports = allDefs().flatMap(def => def.parts.flatMap(p => p.type === "usb" || p.type === "dc" ? [[def.id,p.id] as const] : []))
it.each(ports)("%s on the field draws its %s port coarser as it is zoomed out", (id,port) => {
  const tier = (scale: number,live?: LiveView) => partOnField(port,{ object: { id: "U1",def: id,x: 0,y: 0 },scale,live }).match(/data-tier="(\w+)"/)![1]
  for (const at of [(scale: number) => tier(scale),(scale: number) => tier(scale,new LiveView({ x: 0,y: 0,scale }))]) {
    expect(at(1)).toBe("full")
    expect(at(.25)).toBe("simple")
    expect(at(.1)).toBe("silhouette")
  }
})

it("nothing drawn as a symbol holds a part that only a board can draw", () => {
  expect(allDefs().filter(def => !boardLayoutOf(def)).flatMap(def => def.parts.filter(p => !isSymbolPart(p)).map(p => def.id+" "+p.id))).toEqual([])
})

it.each([["esp-01",["PWR","LED"]],["esp-01s",["LED"]],["esp-12e",["LED"]]] as const)("%s shows its LEDs with the power off", (id,leds) => {
  for (const led of leds) expect(onField({ object: { id: "U1",def: id,x: 0,y: 0 },scale: 1 }),led).toContain(`data-led="${led}"`)
})

it("a header side or table that would change nothing is refused", () => {
  const patch = (ref: string, change: object) => () => readBoard({ ...uno,parts: uno.parts.map(p => p.ref === ref ? { ...p,...change } as Placement : p) })
  expect(patch("AD",{ side: "Left" })).not.toThrow()
  expect(patch("IOH",{ table: false })).toThrow()
  const board = layouts["olimex-stm32-h405"]
  const jtag = (change: object) => () => readBoard({ ...board,parts: board.parts.map(p => p.ref === "JTAG" ? { ...p,...change } as Placement : p) })
  expect(jtag({ side: "Right" })).not.toThrow()
  expect(jtag({ placement: "End" })).toThrow("changes nothing")
  expect(jtag({ showName: false })).toThrow("changes nothing")
})

const other = <T,>(options: readonly T[], now: T) => options.find(option => option !== now)
const nested: Record<string,Record<string,(now: never) => unknown>> = {
  label: { text: () => "Q7",side: now => other(["top","bottom"],now),angle: now => (now+90)%360,size: now => now*1.3,gap: now => now+.7,offset: now => now+.7 },
  print: { angle: now => now === 0 ? 90 : 0,first: now => other(["8","7"],now),second: now => other(["8","7"],now),scale: now => now*.7,x: now => -now,y: now => -now,logo: () => undefined },
}
const changed: Record<string,(now: never) => unknown> = {
  model: now => other(["NodeMCU V3","D1 R2"],now),trace: now => other(["D1 mini","ESP-12E"],now),
  angle: now => (now+90)%360,mirror: now => !now,width: now => now*1.2,height: now => now*1.2,length: now => now*1.2,value: now => !now,
  pins: now => ({ 3: 6,4: 8,5: 6,6: 3,8: 4 } as Record<number,number>)[now] ?? now+4,color: now => other(["Ivory","Silver"],now),
  capColor: now => other(["Ink","Ivory"],now),pads: now => now === 2 ? 3 : 2,side: now => other(["Left","Right"],now),labelSide: now => other(["Left","Right"],now),
  showName: now => !now,parallelNames: now => !now,caption: () => "Q7",placement: now => other(["End","Bracket"],now),table: () => undefined,postLabels: now => (now as string[]).map(() => "Q7"),
  cable: now => now*1.2,socket: () => undefined,legend: () => "Q",channels: now => (now as string[][]).map(row => row.map(() => "Q7")),
  shaft: now => other(encoderShafts,now),detents: now => other(encoderDetents,now),
  core: now => other(["Round","None"],now),postLabelSize: now => now*.7,nameSize: now => now*.8,
  plastic: now => other(Object.keys(gasSensorPlastics),now),
}
const structural = new Set(["ref","kind","x","y","bind","push","links","posts","numbers","pattern","package","layout","form"])

function deadFields(layout: BoardLayout, placed: Placement) {
  const part = placed
  const turned = placed.kind === "PushEncoder" ? { [placed.bind]: { turns: 1,pressed: false } } : placed.kind === "ZeroOhmLink" ? { [placed.bind]: { on: true } } : {}
  const only = (p: Placement) => draw({ ...layout,parts: [p],soon: [],print: [],daughter: undefined },60,false,0,turned)
  const before = only(part)
  const dead: string[] = []
  const attempt = (field: string,patch: object) => { if (only({ ...part,...patch } as Placement) === before) dead.push(part.ref+" "+field) }
  for (const [field,now] of Object.entries(part)) {
    if (structural.has(field) || field === "pins" && "layout" in part && ["DIP socket","SOT-223","DPAK"].includes(part.layout)) continue
    if (field in nested) for (const [key,value] of Object.entries(now as object)) attempt(field+"."+key,{ [field]: { ...now as object,[key]: nested[field][key](value as never) } })
    else attempt(field,{ [field]: part.kind === "SmdLed" && field === "color" ? other(["blue","red"],now) : changed[field](now as never) })
  }
  return dead
}

describe.each(everything)("%s", (_,layout) => {
  it("every field written for a part reaches its drawing", () => {
    expect(layout.parts.flatMap(part => deadFields(layout,part))).toEqual([])
  })
})

it.each(everything)("%s numbers exactly the pins of the headers that ask for it", (_,layout) => {
  const { pins,assembly } = sourceFor(layout.models[0])
  const asked = layout.parts.flatMap(p => p.kind === "PinHeader" && p.numbers ? [p.ref] : [])
  expect(Object.keys(assembly?.numbers ?? {})).toEqual(pins.filter(pin => asked.includes(pin.connector!)).map(pin => pin.id))
})
