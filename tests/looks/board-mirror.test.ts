import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import { mirrorLayout, mirrorSource } from "@/schematic/boards/mirror"
import { sourceFor, type Placement } from "@/schematic/boards/model"
import { boardMarkup, expectBoardPositions } from "../lib/board-markup"
import { walk } from "../lib/markup-frame"

const rotations = [0,90,180,270] as const

describe.each(Object.entries(layouts))("%s", (_,{ models }) => {
  const def = sourceFor(models[0])

  it("puts every contact and part where the board has it, however it is turned and mirrored", () => {
    for (const rotation of rotations) for (const mirror of [false,true]) expectBoardPositions(def,{ rotation,mirror })
  })

  it("never prints mirror writing", () => {
    const { face } = boardMarkup(def,{ rotation: 0,mirror: true })
    let seen = 0
    walk(face,(tag,_,[a,b,c,d]) => {
      if (tag !== "text") return
      seen++
      expect.soft(a*d-b*c).toBeGreaterThan(0)
    })
    expect(seen).toBeGreaterThan(0)
  })
})

describe("a mirrored board", () => {
  it("moves a label above or below its part to the opposite offset, and one beside it to the other side", () => {
    const uno = layouts["arduino-uno"]
    const labelled = (side: "top" | "bottom" | "left" | "right"): Placement =>
      ({ ref: "C1",kind: "ChipCapacitor",x: 10,y: 20,width: 1.6,height: .8,label: { text: "C1",side,offset: 1.5 } })
    const seen = (["top","bottom","left","right"] as const).map(side => {
      const [part] = mirrorLayout({ ...uno,parts: [labelled(side)] },0).parts
      return "label" in part && [part.x,part.label?.side,part.label?.offset]
    })
    const x = uno.width-10
    expect(seen).toEqual([[x,"top",-1.5],[x,"bottom",-1.5],[x,"right",1.5],[x,"left",1.5]])
  })

  it("turns its USB, DC and Ethernet sockets to the other side", () => {
    const sockets = (def: ReturnType<typeof sourceFor>) => Object.fromEntries(def.parts.flatMap(p => p.type === "usb" || p.type === "dc" || p.type === "ethernet" ? [[p.type,p.side]] : []))
    const netduino = sourceFor("netduino-plus-2")
    expect(sockets(netduino)).toEqual({ usb: "left",dc: "left",ethernet: "left" })
    expect(sockets(mirrorSource(netduino))).toEqual({ usb: "right",dc: "right",ethernet: "right" })
  })
})
