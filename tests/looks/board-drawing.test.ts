import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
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
import { allDefs } from "@/schematic/registry"
import { onField, partOnField } from "../lib/on-field"

const rotations = [0,90,180,270] as const
function draw(layout: BoardLayout, px: number, focus = true, rotation: typeof rotations[number] = 0, states = {}) {
  return renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(layout.models[0]),rotation,px,focus,states }))
}

const everything = Object.entries({ ...layouts,...moduleLayouts })

describe("board drawing", () => {
  it.each(everything)("%s draws at every turn and tier without an invalid number", (_,layout) => {
    for (const rotation of rotations) for (const px of rotation ? [2,30] : [.6,2,4,9.45,30]) {
      const image = draw(layout,px,true,rotation)
      expect.soft(image.length,rotation+"° "+px).toBeGreaterThan(1000)
      expect.soft(image,rotation+"° "+px).not.toMatch(/NaN|Infinity|undefined/)
    }
  })

  const uno = layouts["arduino-uno"]
  const patched = (kind: Placement["kind"], patch: object): BoardLayout =>
    ({ ...uno,parts: uno.parts.map(p => p.kind === kind ? { ...p,...patch } as Placement : p) })

  it("every label keeps its given angle on the upright board and never reads upside down on a turned one", () => {
    for (const side of ["top","right","bottom","left"]) for (const angle of [0,90,270]) for (const rotation of rotations) {
      const layout = patched("ChipCapacitor",{ label: { text: "C1",side,angle } })
      expect(() => readBoard(layout), `${side} ${angle} ${rotation}`).not.toThrow()
      const label = placementLabel(layout.parts.find(p => p.kind === "ChipCapacitor")!,rotation)!
      expect(label.angle, `${side} ${angle} ${rotation}`).toBeLessThan(360)
      const seen = (label.angle+rotation)%360
      const readable = rotation ? seen < 90 || seen >= 270 : seen === angle
      expect(readable,`${side} ${angle} at ${rotation} shows ${seen}`).toBe(true)
      expect(() => draw(layout,30,true,rotation), `${side} ${angle} ${rotation}`).not.toThrow()
    }
  })

  const nucleo = layouts["nucleo-f429zi"]
  it("a zero marking the renderer cannot draw is refused with the layout", () => {
    for (const [print,fault] of [
      [{},"needs a scale"],[{ scale: 5 },"Invalid case print"],[{ angle: 0 },"Unexpected assembly fields"],
      [{ angle: 0,scale: 90 },"Unexpected assembly fields"],[{ scale: 90,first: "0" },"Unexpected assembly fields"],
    ] as const) {
      const parts = nucleo.parts.map(p => p.kind === "ZeroOhmLink" ? { ...p,print } as Placement : p)
      expect.soft(parts,JSON.stringify(print)).not.toEqual(nucleo.parts)
      expect.soft(() => readBoard({ ...nucleo,parts }),JSON.stringify(print)).toThrow(fault)
    }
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
    const module = { ...layouts["open746i-c"],parts: layouts["open746i-c"].parts.filter(p => p.ref.startsWith("core:")) }
    const opacity = (px: number) => Number(draw(module,px).match(/data-daughter.*?<\/g><g opacity="([\d.]+)"/s)![1])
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

  const ports = allDefs().map(def => [def.id,def.parts.filter(p => p.type === "usb" || p.type === "dc").map(p => p.id)] as const).filter(([,own]) => own.length)
  it.each(ports)("%s draws its USB and DC ports coarser as it is zoomed out", (id,own) => {
    for (const port of own) for (const moving of [false,true]) for (const [scale,tier] of [[1,"full"],[.25,"simple"],[.1,"silhouette"]] as const) {
      const live = moving ? new LiveView({ x: 0,y: 0,scale }) : undefined
      const image = partOnField(port,{ object: { id: "U1",def: id,x: 0,y: 0 },scale,live })
      expect.soft(image.match(/data-tier="(\w+)"/)?.[1],`${id} ${port} at ${scale}${moving ? " in a live view" : ""}`).toBe(tier)
    }
  })

  it("nothing drawn as a symbol holds a part that only a board can draw", () => {
    expect(allDefs().filter(def => !boardLayoutOf(def)).flatMap(def => def.parts.filter(p => !isSymbolPart(p)).map(p => def.id+" "+p.id))).toEqual([])
  })

  it("the ESP modules show their LEDs with the power off", () => {
    for (const [id,led] of [["esp-01","PWR"],["esp-01","LED"],["esp-01s","LED"],["esp-12e","LED"]])
      expect.soft(onField({ object: { id: "U1",def: id,x: 0,y: 0 },scale: 1 }),id+" "+led).toContain(`data-led="${led}"`)
  })

  it("a header side or table that would change nothing is refused", () => {
    const patch = (ref: string, change: object) => () => readBoard({ ...uno,parts: uno.parts.map(p => p.ref === ref ? { ...p,...change } as Placement : p) })
    expect(patch("AD",{ side: "Left" })).not.toThrow()
    expect(patch("IOH",{ table: false })).toThrow("Invalid placement IOH")
    const board = layouts["olimex-stm32-h405"]
    const jtag = (change: object) => () => readBoard({ ...board,parts: board.parts.map(p => p.ref === "JTAG" ? { ...p,...change } as Placement : p) })
    expect(jtag({ side: "Right" })).not.toThrow()
    expect(jtag({ placement: "End" })).toThrow("changes nothing")
    expect(jtag({ showName: false })).toThrow("changes nothing")
  })

  it("a board or module numbers exactly the pins of the headers that ask for it", () => {
    for (const [name,layout] of everything) {
      const { pins,assembly } = sourceFor(layout.models[0])
      const asked = layout.parts.flatMap(p => p.kind === "PinHeader" && p.numbers ? [p.ref] : [])
      expect.soft(Object.keys(assembly?.numbers ?? {}),name).toEqual(pins.filter(pin => asked.includes(pin.connector!)).map(pin => pin.id))
    }
  })
})
