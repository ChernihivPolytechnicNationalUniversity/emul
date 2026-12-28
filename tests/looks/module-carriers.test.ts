import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { isCarrier, partBoxes, standsOn } from "@/schematic/boards/focus"
import { readLayout, type BoardLayout, type Placement } from "@/schematic/boards/layout"
import { sourceFor } from "@/schematic/boards/model"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { workingProfile } from "@/schematic/boards/profile"
import { boardFaults } from "@/schematic/boards/standard"
import { boxCorners, outsideBy, type OrientedBox } from "@/schematic/oriented-box"
import { outlinePoints } from "@/schematic/outline-points"
import { paint } from "@/schematic/part-shape"
import { probeBoxes, probeShapes, probeSize } from "@/schematic/sealed-probe"
import { walk } from "../lib/markup-frame"

const analyser = moduleLayouts["logic-analyser-8ch"] as BoardLayout
const keypad = moduleLayouts["keypad-4x4"] as BoardLayout
const sonar = moduleLayouts["jsn-sr04t"] as BoardLayout
const carried = [["logic-analyser-8ch",analyser],["keypad-4x4",keypad]] as const
const carrierOf = (layout: BoardLayout) => layout.parts.find(isCarrier)!
const moved = (layout: BoardLayout, ref: string, patch: object): BoardLayout =>
  ({ ...layout,parts: layout.parts.map(p => p.ref === ref ? { ...p,...patch } as Placement : p) })
const faults = (id: string, layout: BoardLayout) => boardFaults(layout,sourceFor(id)).map(({ rule,ref,detail }) => `${rule} ${ref} ${detail}`)
const draw = (id: string, layout: BoardLayout, rotation: 0 | 90 | 180 | 270 = 0, mirror = false) =>
  renderToStaticMarkup(createElement(BoardFace,{ layout,source: sourceFor(id),rotation,mirror,px: 60,focus: false,states: {} }))

describe.each(carried)("%s is a part that carries the others", (id,layout) => {
  const carrier = carrierOf(layout)

  it("holds every other part and has no faults", () => {
    expect(layout.parts.filter(p => p !== carrier && !standsOn(carrier,p)).map(p => p.ref)).toEqual([])
    expect(faults(id,layout)).toEqual([])
  })

  it("has the outline of its own drawing", () => {
    const contour = outlinePoints(workingProfile(layout).outline)
    const boxes = partBoxes(carrier)
    for (const corner of boxes.flatMap(boxCorners)) expect.soft(outsideBy(corner,contour)).toBeLessThan(1)
    const past = (box: OrientedBox) => ({ x: Math.abs(box.x),y: box.y })
    for (const point of contour) expect.soft(boxes.some(box => outsideBy(point,boxCorners(box)) < 1.3),JSON.stringify([point,boxes.map(past)])).toBe(true)
  })
})

describe("what stands on a carrier", () => {
  it("must still keep clear of its neighbours", () => {
    expect(faults("keypad-4x4",moved(keypad,"K11",{ x: 20 }))).toEqual([expect.stringMatching(/^overlap K11 K12 by/)])
    expect(faults("logic-analyser-8ch",moved(analyser,"PWR",{ x: 51.6,y: 13.7 })).join()).toMatch(/overlap/)
  })

  it("is no longer carried beside the sheet or the case", () => {
    const [sheet,shell] = [carrierOf(keypad),carrierOf(analyser)]
    expect(standsOn(sheet,{ ...keypad.parts[1],x: 5,y: 85 })).toBe(false)
    expect(standsOn(shell,{ ...analyser.parts[1],x: 52,y: 1 })).toBe(false)
  })

  it("may not hide the print of the case", () => {
    const atLeft = moved(analyser,"CASE",{ print: { first: "Logic Analyzer",second: "8CH 24MHz",x: -100 } })
    expect(faults("logic-analyser-8ch",atLeft)).toEqual([expect.stringMatching(/^covered text Logic USB by/),expect.stringMatching(/^covered text Analyzer USB by/)])
    expect(faults("logic-analyser-8ch",moved(analyser,"PWR",{ x: 37,y: 8.6 }))).toEqual([expect.stringMatching(/^covered text CH0 PWR by/)])
  })
})

describe("names on the carriers", () => {
  it("the analyser's case names every contact of the header in its place", () => {
    const { channels } = carrierOf(analyser) as Extract<Placement,{ kind: "InstrumentCase" }>
    const rows = [...new Set(sourceFor("logic-analyser-8ch").pins.map(pin => pin.y))].sort((a,b) => a-b)
    const named = rows.map(y => sourceFor("logic-analyser-8ch").pins.filter(pin => pin.y === y).sort((a,b) => a.x-b.x).map(pin => pin.label))
    expect(channels).toEqual(named)
  })

  it("every key prints the legend of the key it presses", () => {
    const labels = Object.fromEntries(sourceFor("keypad-4x4").parts.map(part => [part.id,part.label]))
    const keys = keypad.parts.filter(p => p.kind === "MembraneKey")
    expect(keys).toHaveLength(16)
    for (const key of keys) expect.soft(labels[key.bind], `${key.ref}`).toBe("Key "+key.legend)
  })
})

describe("words on a turned carrier", () => {
  const turns = [0,90,180,270] as const
  const words = (markup: string, wanted: RegExp) => {
    const seen: { angle: number; flipped: boolean }[] = []
    walk(markup,(tag,attributes,[a,b,c,d]) => {
      if (tag === "text" && wanted.test(attributes["data-feature"] ?? "")) seen.push({ angle: Math.round(Math.atan2(b,a)*180/Math.PI),flipped: a*d-b*c < 0 })
    })
    return seen
  }

  it("stay readable at every turn, mirrored too", () => {
    for (const turn of turns) for (const mirror of [false,true]) {
      const where = `at ${turn}${mirror ? " mirrored" : ""}`
      const onField = (seen: { angle: number; flipped: boolean }[]) => seen.map(({ angle,flipped }) => [((angle+turn) % 360+360) % 360,flipped])
      const legends = onField(words(draw("keypad-4x4",keypad,turn,mirror),/^print$/))
      expect.soft(legends,where).toEqual(Array(16).fill([0,false]))
      const names = onField(words(draw("logic-analyser-8ch",analyser,turn,mirror),/^(?:print|channel)$/))
      expect.soft(names,where).toHaveLength(13)
      for (const [angle,flipped] of names) {
        expect.soft([0,270],where).toContain(angle)
        expect.soft(flipped,where).toBe(false)
      }
    }
  })
})

describe("the socket of the sealed probe", () => {
  it("lies under the plug, wider than it, with a smaller probe on the same length of cable", () => {
    const [free,plugged] = [probeBoxes(17.3),probeBoxes(17.3,true)]
    expect(free).not.toHaveProperty("socket")
    const { socket,plug } = plugged
    expect([socket!.x,socket!.y]).toEqual([plug.x,plug.y])
    expect(socket!.width).toBeGreaterThan(plug.width)
    expect(free.flange.width).toBe(25)
    expect(plugged.flange.width).toBeLessThan(free.flange.width)
    expect(plugged.cable.height).toBe(free.cable.height)
    expect(socket!.y+socket!.height/2).toBeCloseTo(probeSize(17.3,true).height/2)
    const shapes = probeShapes(17.3,"full",true)
    expect(shapes[0].role).toBe("socket")
    expect(shapes.find(s => s.role === "case")).toMatchObject({ r: plugged.flange.width/2 })
    expect(shapes.find(s => s.role === "cable")?.fill).toBe(paint.rubber)
  })

  it("stands on the JSN-SR04T board between its two holes, with the flange beside the board", () => {
    const probe = sonar.parts.find(p => p.kind === "SealedProbe")!
    const [flange,,,socket] = partBoxes(probe)
    const holes = workingProfile(sonar).openings.filter(hole => hole.kind === "Plated bore")
    expect(holes).toHaveLength(2)
    expect((holes[0].x+holes[1].x)/2).toBeCloseTo(socket.x)
    for (const hole of holes) expect.soft(hole.y, `${hole.kind}`).toBeCloseTo(socket.y,0)
    expect(flange.y+flange.height/2,"past the edge of the board").toBeLessThan(0)
    expect(faults("jsn-sr04t",sonar)).toEqual([])
  })

  it("is refused as anything but present or absent", () => {
    const written = JSON.parse(JSON.stringify(moved(sonar,"PROBE",{ socket: "yes" })))
    expect(() => readLayout(written)).toThrow(/PROBE/)
  })
})
