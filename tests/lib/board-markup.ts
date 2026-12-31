import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect } from "vitest"
import { BoardView } from "@/components/field/BoardView"
import { fullDetail } from "@/components/field/detail"
import { populatedLayout } from "@/schematic/boards/layout"
import { boardLayoutOf } from "@/schematic/boards/seal"
import { coveredAsShipped } from "@/schematic/covered-posts"
import { GRID } from "@/schematic/grid"
import type { HeaderRotation } from "@/schematic/pin-header"
import { pinKey, type ComponentDef, type Point } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { at, walk } from "./markup-frame"

type View = { rotation: HeaderRotation; mirror: boolean }

export function boardMarkup(def: ComponentDef, { rotation,mirror }: View = { rotation: 0,mirror: false }) {
  const object = { id: "B",def: def.id,x: 0,y: 0,rotation,mirror }
  const wires = createElement("svg",{ "data-slot": "wires" })
  const image = renderToStaticMarkup(createElement(BoardView,{ object,def,grid: GRID,detail: fullDetail(GRID),parts: {} },wires))
  expect(image).not.toMatch(/NaN|Infinity|undefined/)
  const [component,pins] = image.split(renderToStaticMarkup(wires))
  expect(pins).toContain('data-slot="pins"')
  expect(pins).toContain('data-pins="B"')
  expect(component).not.toMatch(/data-marker|data-nc=|data-switch-contact/)
  const frame = component.match(/<svg data-slot="component"[^>]*>/)![0]
  const style = Object.fromEntries(frame.match(/style="([^"]+)"/)![1].split(";").map(property => property.split(":")))
  const face = component.slice(component.indexOf(frame)+frame.length,component.lastIndexOf("</svg>"))
  return { object,face,pins,style }
}

export function expectBoardPositions(def: ComponentDef, view: View) {
  const { object,face,pins,style } = boardMarkup(def,view)
  const layout = populatedLayout(boardLayoutOf(def)!,def.id)
  const { rotation,mirror } = view
  const where = `${def.id} at ${rotation}${mirror ? " mirrored" : ""}`
  const { width,height } = def
  const turned = rotation % 180 !== 0
  const left = turned ? (height-width)*GRID/2 : 0
  const top = turned ? (width-height)*GRID/2 : 0
  expect([style.left,style.top,style.width,style.height].map(parseFloat),where+": frame").toEqual([left,top,width*GRID,height*GRID])
  expect(style.transform,where).toBe(rotation ? `rotate(${rotation}deg)` : undefined)
  const parts = new Map<string,Point>()
  walk(face,(_,attributes,matrix) => {
    if (attributes["data-ref"]) parts.set(attributes["data-ref"],at(matrix,0,0))
  })
  expect(parts.size,where+": parts").toBe(layout.parts.length)
  for (const { ref,x,y } of layout.parts) {
    const p = parts.get(ref)!
    const across = (x-(layout.frame?.x ?? 0))/MM_PER_CELL
    expect.soft(p.x/GRID,`${where}: ${ref} x`).toBeCloseTo(mirror ? width-across : across,7)
    expect.soft(p.y/GRID,`${where}: ${ref} y`).toBeCloseTo((y-(layout.frame?.y ?? 0))/MM_PER_CELL,7)
  }

  const markers: { id: string; point: Point }[] = []
  let owner = ""
  walk(pins,(_,attributes,matrix) => {
    if (attributes["data-pin"]) owner = attributes["data-pin"]
    if ("data-marker" in attributes) markers.push({ id: owner,point: at(matrix,+attributes.cx,+attributes.cy) })
  })
  const covered = coveredAsShipped(object)
  const exposed = new Map(def.pins.filter(pin => !covered.has(pinKey(object.id,pin.id))).map(pin => [pin.id,pin]))
  expect(exposed.size,where).toBeGreaterThan(2)
  expect(markers.map(m => m.id).sort(),where+": contacts").toEqual([...exposed.keys()].sort())
  for (const { id,point } of markers) {
    const pin = exposed.get(id)!
    const x = mirror ? width-pin.x : pin.x, y = pin.y
    const [u,v] = rotation === 0 ? [x,y] : rotation === 90 ? [height-y,x] : rotation === 180 ? [width-x,height-y] : [y,width-x]
    expect.soft(point.x/GRID,`${where}: ${id} x`).toBeCloseTo(u,7)
    expect.soft(point.y/GRID,`${where}: ${id} y`).toBeCloseTo(v,7)
  }
}
