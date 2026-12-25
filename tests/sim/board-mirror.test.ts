import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { layouts } from "@/schematic/boards/layouts"
import { sourceFor, type BoardLayout } from "@/schematic/boards/model"
import { at, walk, type Matrix } from "./markup-frame"

const rotations = [0,90,180,270] as const
type Orientation = { rotation: typeof rotations[number]; mirror: boolean }

function draw(layout: BoardLayout, id: string, { rotation,mirror }: Orientation, px = 12) {
  return renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(id),rotation,mirror,px,focus: false,selected: false,
    pick: () => {},select: () => {},states: {} }))
}

function readFace(markup: string) {
  const pins = new Map<string,{ x: number; y: number }>()
  const parts = new Map<string,{ x: number; y: number }>()
  const texts: { text: string; frame: Matrix }[] = []
  let pin = ""
  walk(markup,(tag,attributes,frame) => {
    if (attributes["data-pin"]) pin = attributes["data-pin"]
    if ("data-marker" in attributes) pins.set(pin,at(frame,+attributes.cx,+attributes.cy))
    if (attributes["data-ref"]) parts.set(attributes["data-ref"],at(frame,0,0))
    if (tag === "text") texts.push({ text: "",frame })
  })
  return { pins,parts,texts }
}

const turned = ({ x,y }: { x: number; y: number }, { rotation,mirror }: Orientation, layout: BoardLayout) => {
  const [c,s] = [Math.round(Math.cos(rotation*Math.PI/180)),Math.round(Math.sin(rotation*Math.PI/180))]
  const dx = (mirror ? -1 : 1)*(x-layout.width/2), dy = y-layout.height/2
  return { x: c*dx-s*dy,y: s*dx+c*dy }
}

describe.each(Object.values(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const)))("%s", (id,layout) => {
  const rest = readFace(draw(layout,id,{ rotation: 0,mirror: false }))

  it.each(rotations.flatMap(rotation => [false,true].map(mirror => ({ rotation,mirror }))))("puts every contact and part where the turned board has it: %o", orientation => {
    const image = draw(layout,id,orientation)
    expect(image).not.toMatch(/NaN|undefined/)
    const face = readFace(image)
    expect([...face.pins.keys()].sort()).toEqual([...rest.pins.keys()].sort())
    for (const kind of ["pins","parts"] as const) for (const [name,p] of rest[kind]) {
      const got = turned(face[kind].get(name)!,{ rotation: orientation.rotation,mirror: false },layout)
      const want = turned(p,orientation,layout)
      expect.soft(Math.hypot(got.x-want.x,got.y-want.y),name).toBeLessThan(1e-6)
    }
  })

  it("never prints mirror writing", () => {
    for (const { frame: [a,b,c,d] } of readFace(draw(layout,id,{ rotation: 0,mirror: true })).texts) expect.soft(a*d-b*c).toBeGreaterThan(0)
  })
})
