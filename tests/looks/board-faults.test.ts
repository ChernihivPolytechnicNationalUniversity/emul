import { pendingHeaderFaults } from "../lib/pending-header-faults"
import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { sourceFor, type BoardLayout } from "@/schematic/boards/model"
import { boardFaults, readingFaults, seenTexts } from "@/schematic/boards/standard"
import { assemblyHeader, tableNames } from "@/schematic/boards/headers"
import { boardMarks, type BoardPrint } from "@/schematic/boards/printing"
import { namesOf } from "../lib/drawn-names"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { inkInside, penetration } from "@/schematic/oriented-box"
import { outlinePieces } from "@/schematic/outline-points"

const nucleo = layouts["nucleo-f429zi"]
const bracket = { kind: "BoardBracket",text: "I2S_B",x: 65.9,y: 46.99,length: 7.77,size: 1.35,stroke: .15,arm: .3,gap: .2,angle: 90 } satisfies BoardPrint
const turned = [0,90,180,270].flatMap(turn => [false,true].map(mirror => [turn,mirror] as const)).slice(1)

describe.each(Object.entries<BoardLayout>({ ...layouts,...moduleLayouts }))("%s", (name,layout) => {
  it("has only the documented faults, turned and mirrored too", () => {
    const known = pendingHeaderFaults(name)
    for (const id of layout.models) expect.soft(boardFaults(layout,sourceFor(id)),id).toEqual(known)
    const source = sourceFor(layout.models[0])
    expect.soft(boardFaults(layout,source,{ turn: 180,mirror: true }),"turned over").toEqual(known)
    // A turned print keeps the area it covers (marking.test.ts), so only the reading direction can change with the view.
    for (const [turn,mirror] of turned) expect.soft(readingFaults(seenTexts(layout,source,{ turn,mirror })),`at ${turn}${mirror ? " mirrored" : ""}`).toEqual([])
  })
})

describe("printed pin names", () => {
  function strikes(layout: BoardLayout, id: string) {
    const marks = boardMarks(layout.print)
    return [...namesOf(id)].flatMap(([pin,names]) => {
      const at = sourceFor(id).pins.find(p => p.id === pin)!
      return names.flatMap(({ text,from,to }) => {
        const name = { x: (from+to)/2*MM_PER_CELL,y: at.y*MM_PER_CELL,width: (to-from)*MM_PER_CELL+.2,height: 1.3,angle: 0 }
        return marks.flatMap((mark,i) => {
          const turn = (mark.angle ?? 0)*Math.PI/180, scale = mark.scale ?? 1
          const place = (x: number,y: number) => ({ x: mark.x+(x*Math.cos(turn)-y*Math.sin(turn))*scale,y: mark.y+(x*Math.sin(turn)+y*Math.cos(turn))*scale })
          const ink = mark.path && mark.role !== "contact" ? inkInside(outlinePieces(mark.path).map(piece => piece.map(p => place(p.x,p.y))),name) : 0
          const words = mark.role === "contact" ? [] : (mark.texts ?? []).map(t => penetration({ ...place(t.x+({ start: .5,middle: 0,end: -.5 }[t.anchor ?? "middle"])*t.text.length*.6*t.size,t.y),width: t.text.length*.6*t.size*scale,height: .75*t.size*scale,angle: mark.angle ?? 0 },name))
          return Math.max(ink,...words) > 0 ? [`${text} under print ${i}`] : []
        })
      })
    })
  }

  const models = Object.values<BoardLayout>(layouts).flatMap(layout => layout.models.map(id => [id,layout] as const))

  it("has the names of a table where the header draws them", () => {
    for (const [id,layout] of models) {
      const source = sourceFor(id)
      const upright = layout.parts.filter(part => part.kind === "PinHeader").filter(part => assemblyHeader(source,part).orientation === "Vertical")
      for (const part of upright) for (const { pin,text,box } of tableNames(source,part)) {
        const drawn = namesOf(id).get(pin)?.find(name => name.text === text)
        expect.soft(drawn && (drawn.from+drawn.to)/2*MM_PER_CELL,id+" "+part.ref+" "+text).toBeCloseTo(box.x,2)
        expect.soft(drawn && (drawn.to-drawn.from)*MM_PER_CELL,id+" "+part.ref+" "+text+" width").toBeCloseTo(box.width,2)
      }
    }
  })

  it("prints nothing over the names of the pins", () => {
    for (const [id,layout] of models) expect.soft(strikes(layout,id),id).toEqual([])
  })

  it("notices a bracket drawn through pin names", () => {
    expect(strikes({ ...nucleo,print: [{ ...bracket,text: "COMP",x: 8.7,y: 82.55,length: 2.69 }] },"nucleo-f429zi")).toEqual(["D72 under print 0","D71 under print 0"])
  })
})
