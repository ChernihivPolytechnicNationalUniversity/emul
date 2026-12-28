import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, describe, expect, it } from "vitest"
import { ComponentView } from "@/components/field/ComponentView"
import { BoardFace } from "@/components/field/board/BoardFace"
import { fieldDetail } from "@/components/field/detail"
import { byModel, layouts } from "@/schematic/boards/layouts"
import { textReadable } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { getDef, loadAllDefs } from "@/schematic/registry"
import type { PlacedObject } from "@/schematic/types"
import { SimStore } from "@/sim/sim-store"

type Matrix = readonly [number,number,number,number,number,number]
type Drawn = { key: string; x: number; y: number; size: number }

const identity: Matrix = [1,0,0,1,0,0]
const times = ([a,b,c,d,e,f]: Matrix,[g,h,i,j,k,l]: Matrix): Matrix =>
  [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f]

function matrixOf(transform = ""): Matrix {
  let matrix = identity
  for (const [,name,list] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a,b,c,d,e,f] = list.split(/[\s,]+/).filter(Boolean).map(Number)
    if (name === "translate") matrix = times(matrix,[1,0,0,1,a,b ?? 0])
    else if (name === "scale") matrix = times(matrix,[a,0,0,b ?? a,0,0])
    else if (name === "matrix") matrix = times(matrix,[a,b,c,d,e,f])
    else if (name === "rotate") {
      const turn = a*Math.PI/180, cos = Math.cos(turn), sin = Math.sin(turn)
      matrix = times(times(times(matrix,[1,0,0,1,b ?? 0,c ?? 0]),[cos,sin,-sin,cos,0,0]),[1,0,0,1,-(b ?? 0),-(c ?? 0)])
    } else throw Error("Unread transform "+name)
  }
  return matrix
}

const attribute = (tag: string,name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
const places = ["data-ref","data-part","data-reserved","data-mate","data-pin","data-cell","data-post-label"]

function viewScale(tag: string): Matrix {
  const [,,width] = attribute(tag,"viewBox")?.split(" ").map(Number) ?? []
  const drawn = Number(attribute(tag,"width"))
  return width && drawn ? [drawn/width,0,0,drawn/width,0,0] : identity
}

function textsOf(markup: string): Drawn[] {
  const stack: { matrix: Matrix; place: string; size: number }[] = [{ matrix: identity,place: "",size: 0 }]
  const texts: Drawn[] = []
  const seen = new Map<string,number>()
  for (const [tag,closing,name,,follows] of markup.matchAll(/<(\/?)([a-zA-Z]+)((?:[^>"]|"[^"]*")*)>([^<]*)/g)) {
    if (closing) {
      stack.pop()
      continue
    }
    const above = stack.at(-1)!
    const at = {
      matrix: times(times(above.matrix,matrixOf(attribute(tag,"transform"))),viewScale(tag)),
      place: places.reduce((path,key) => path+(attribute(tag,key) ? "/"+attribute(tag,key) : ""),above.place),
      size: Number(attribute(tag,"font-size") ?? above.size),
    }
    if (!/\/>/.test(tag)) stack.push(at)
    if ((name !== "text" && name !== "tspan") || !follows || attribute(tag,"data-field")) continue
    const [a,b,c,d,e,f] = at.matrix
    const x = Number(attribute(tag,"x") ?? 0), y = Number(attribute(tag,"y") ?? 0)
    const said = at.place+" "+follows
    const count = seen.get(said) ?? 0
    seen.set(said,count+1)
    texts.push({ key: said+" #"+count,x: a*x+c*y+e,y: b*x+d*y+f,size: at.size*Math.sqrt(Math.abs(a*d-b*c)) })
  }
  return texts
}

const sim = new SimStore()
const ignore = () => {}

function fieldMarkup(object: PlacedObject,scale: number) {
  const detail = fieldDetail(GRID,scale,1)
  return renderToStaticMarkup(createElement(ComponentView,{
    object,grid: GRID,detail,sheeted: false,selected: false,parts: {},sim,onPartChange: ignore,
    onBodyPointerDown: ignore,onBodyPointerMove: ignore,onBodyPointerUp: ignore,onBodyContextMenu: ignore,
  }))
}

const zooms = Array.from({ length: 12 },(_,i) => .2*(8/.2)**(i/11))

const coarse = zooms.filter((_,i) => i % 3 === 0)

describe("board zoom", () => {
  beforeAll(loadAllDefs)

  describe.each(Object.values(layouts).map(({ models }) => models[0]))("%s on the field", id => {
    const drawn = new Map<string,Drawn[]>()
    const textsAt = (zoom: number,rotation: 0 | 90 = 0,mirror = false) => {
      const view = [zoom,rotation,mirror].join()
      const texts = drawn.get(view) ?? textsOf(fieldMarkup({ id: "U1",def: id,x: 0,y: 0,rotation,mirror },zoom))
      drawn.set(view,texts)
      return texts
    }

    it("keeps the size and place of every text at every zoom, turned and mirrored too", () => {
      for (const [rotation,mirror,at] of [[0,false,zooms],[90,false,coarse],[0,true,coarse]] as const) {
        const first = new Map<string,Drawn>()
        const faults = new Set<string>()
        for (const zoom of at) for (const text of textsAt(zoom,rotation,mirror)) {
          const known = first.get(text.key)
          if (!known) first.set(text.key,text)
          else if (Math.hypot(text.x-known.x,text.y-known.y) > .01) faults.add(text.key+" moves")
          else if (Math.abs(text.size/known.size-1) > .001) faults.add(text.key+" changes size")
        }
        expect(first.size, `${rotation} ${mirror}`).toBeGreaterThan(getDef(id)!.pins.length/2)
        expect([...faults],`turned ${rotation}${mirror ? ", mirrored" : ""}`).toEqual([])
      }
    })

    it("prints a link's zero only once it can be read", () => {
      const unreadable = zooms.flatMap(zoom => textsAt(zoom)
        .filter(text => /\/ZeroOhm.* 0 #/.test(text.key) && !textReadable(text.size*zoom*1.0001)).map(text => text.key+" at "+zoom.toFixed(2)))
      expect(unreadable).toEqual([])
    })
  })

  describe.each(Object.values(layouts).map(({ models }) => models[0]))("%s names prepared before they are shown", id => {
    const face = (px: number,namesDrawn: boolean,namesReachable = false) =>
      renderToStaticMarkup(createElement(BoardFace,{ early: true,namesDrawn,namesReachable,focus: true,layout: byModel.get(id)!,source: getDef(id)!,rotation: 0,px,states: {},change: ignore }))
    const hidden = /<g aria-hidden="true" opacity="0" class="\[interactivity:inert\]">/g
    const banks = byModel.get(id)!.parts.filter(p => p.kind === "PinHeader").length

    it("keeps them hidden below the threshold and shows the same drawing above it", () => {
      expect(face(2,false).match(hidden)).toBeNull()
      expect(face(2,true).match(hidden) ?? []).toHaveLength(banks)
      expect(face(30,true).match(hidden)).toBeNull()
      expect(face(30,true)).toBe(face(30,false))
    })

    it("keeps them out of clicks and text search until their turn comes, and never once reachable", () => {
      const inert = /\[interactivity:inert\]/g
      expect(face(2,true).match(inert) ?? []).toHaveLength(banks)
      expect(face(2,true,true).match(inert) ?? []).toHaveLength(banks)
      expect(face(30,true).match(inert) ?? []).toHaveLength(banks)
      expect(face(30,true,true).match(inert)).toBeNull()
    })
  })
})
