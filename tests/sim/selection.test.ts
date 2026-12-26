import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { fieldDetail } from "@/components/field/detail"
import { PinLayer } from "@/components/field/PinLayer"
import { hollowMarkerHidden, pinMarker } from "@/components/field/pin-marker"
import { selectionOutline } from "@/components/field/selection-geometry"
import { bareLayouts } from "@/schematic/boards/bare-layouts"
import { GRID, trimRouteEnds } from "@/schematic/geometry"
import { getDef, allDefs } from "@/schematic/registry"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import { moduleModels } from "../storybook/assemblies"

const def = (id: string) => getDef(id)!
const subpaths = (d: string) => d.split(/(?=M)/).filter((s) => s.trim())

describe("the selection follows the symbol", () => {
  it("a board is outlined by its housing alone, not by its headers and silkscreen", () => {
    const outline = selectionOutline(def("open746i-c"))
    expect(subpaths(outline.strokes)).toHaveLength(1)
    expect(outline.hollow).toBe("")
  })

  it("a resistor's leads and body are traced and its hollow body is filled evenly with the plate", () => {
    const outline = selectionOutline(def("resistor"))
    expect(subpaths(outline.strokes)).toHaveLength(3)
    expect(subpaths(outline.hollow)).toHaveLength(1)
    expect(outline.hollow).toMatch(/Z\s*$/)
  })

  it("a crystal's plates, leads and quartz are traced and its designator and value are not", () => {
    const outline = selectionOutline(def("crystal"))
    expect(subpaths(outline.strokes)).toHaveLength(5)
    expect(subpaths(outline.hollow)).toHaveLength(1)
  })

  it("a filled body is not filled again, so the plate adds nothing over what the part fills", () => {
    const led = selectionOutline(def("led"))
    const filled = def("led").body.filter((s) => s.type !== "text" && s.type !== "soon" && s.fill && s.fill !== "none" && s.fill !== "grip").length
    expect(filled).toBeGreaterThan(0)
    expect(subpaths(led.hollow).length).toBeLessThan(subpaths(led.strokes).length)
  })

  it("a junction, whose body is only a grip, is outlined by its node", () => {
    const outline = selectionOutline(def("junction"))
    expect(subpaths(outline.strokes)).toHaveLength(1)
  })
})

describe("a wire's casing stops short of its ends", () => {
  const route = [
    { x: 0, y: 0 },
    { x: 24, y: 0 },
    { x: 24, y: 48 },
  ]

  it("both ends move in along their own segment and the corners stay", () => {
    expect(trimRouteEnds(route, 6)).toEqual([
      { x: 6, y: 0 },
      { x: 24, y: 0 },
      { x: 24, y: 42 },
    ])
  })

  it("a segment shorter than twice the trim is cut at its middle, never past it", () => {
    const short = trimRouteEnds([{ x: 0, y: 0 }, { x: 8, y: 0 }], 6)
    expect(short).toEqual([{ x: 4, y: 0 }, { x: 4, y: 0 }])
  })

  it("nothing to trim leaves the route as it is", () => {
    expect(trimRouteEnds(route, 0)).toEqual(route)
  })
})

describe("connected terminals on boards, packages and discrete parts", () => {
  it("a part's lead runs straight into its wire", () => {
    expect(hollowMarkerHidden(def("resistor"), "digital", true, false)).toBe(true)
  })

  it("a board's header pin stays a visible socket with a wire in it", () => {
    for (const id of ["open746i-c", "nucleo-f429zi", "lcd7-f", "lx-lcbst"]) expect(hollowMarkerHidden(def(id), "digital", true, false)).toBe(false)
  })

  it("a contact keeps its circle under a wire on every board, module, package and case with contacts beside it, and only a loose part's lead gives it up", () => {
    const bare = new Set(Object.values(bareLayouts).flatMap(({ models }) => models))
    const real = (d: ComponentDef) => !!(d.board || d.ic || moduleModels.has(d.id) || bare.has(d.id))
    const kinds = ["power", "gnd", "analog", "digital"] as const
    for (const d of allDefs()) for (const kind of kinds) for (const [live, touching] of [[true, false], [false, true], [true, true]] as const)
      expect.soft(pinMarker(d, kind, live, touching, undefined) !== null, `${d.id} ${kind} wired ${live} touching ${touching}`).toBe(real(d))
  })

  it("and the field draws that circle for every wired pin of every board and module, at every turn", () => {
    const nothing = () => {}
    const physical = allDefs().filter((d) => d.board || moduleModels.has(d.id))
    expect(physical.length).toBeGreaterThan(moduleModels.size)
    for (const d of physical) for (const rotation of [0, 90, 180, 270] as const) {
      const object = { id: "u", def: d.id, x: 0, y: 0, rotation, props: d.defaults ?? {} } as PlacedObject
      const drawn = renderToStaticMarkup(createElement(PinLayer, { objects: [object], grid: GRID, detail: fieldDetail(GRID, 1, 1), connected: () => true, contacts: new Map(), selected: new Set<string>(),
        onPinPointerDown: nothing, onPinPointerMove: nothing, onPinPointerUp: nothing }))
      const bare = drawn.split('data-pin="').slice(1).filter((pin) => !pin.includes("data-marker=")).map((pin) => pin.slice(0, pin.indexOf('"')))
      expect.soft(drawn.split('data-pin="').length - 1, `${d.id} draws its pins`).toBe(d.pins.length)
      expect.soft(bare, `${d.id} turned ${rotation}: contacts lost under their wires`).toEqual([])
    }
  })

  it("every IC pin looks exactly like the corresponding board pin, free, wired or touching", () => {
    const board = def("arduino-uno")
    for (const chip of allDefs().filter(d => d.ic)) {
      for (const kind of new Set(chip.pins.map(p => p.kind))) {
        for (const [live, touching, color] of [[false, false, undefined], [true, false, "var(--wire-black)"], [true, true, "var(--wire-red)"], [false, true, undefined]] as const) {
          expect(pinMarker(chip, kind, live, touching, color), chip.id).toEqual(pinMarker(board, kind, live, touching, color))
        }
      }
    }
  })

  it("an open discrete lead keeps its marker; a connected or butted one shows none, rail and ground included (the user, 2026-11-17; KiCad: «Unconnected pins have a circle, which also disappears when a connection is made»; ГОСТ 2.721 reserves the dot for a branch)", () => {
    const resistor = def("resistor")
    expect.soft(hollowMarkerHidden(resistor, "digital", false, false), "open").toBe(false)
    expect.soft(hollowMarkerHidden(resistor, "digital", false, true), "butted").toBe(true)
    expect.soft(pinMarker(resistor, "digital", false, true, "var(--wire-red)"), "butted, no dot").toBeNull()
    for (const kind of ["power", "gnd", "analog", "digital"] as const) {
      expect.soft(pinMarker(resistor, kind, false, false, undefined), `${kind}: open, marked`).not.toBeNull()
      expect.soft(pinMarker(resistor, kind, true, false, "var(--wire-red)"), `${kind}: wired, no mark`).toBeNull()
    }
    expect.soft(pinMarker(def("supply"), "power", true, false, "var(--wire-red)"), "a +12 V rail with a wire on its pin: no red disc").toBeNull()
    for (const kind of ["node", "nc"] as const) expect.soft(hollowMarkerHidden(resistor, kind, true, false), `${kind} keeps its own mark`).toBe(false)
  })

  it("a socket's contact is one filled dot, bigger than a pin's own marker, in the net's colour when it has one", () => {
    const socket = def("lcd7-f")
    const contact = pinMarker(socket, "digital", true, true, undefined)!
    const free = pinMarker(socket, "digital", false, false, undefined)!
    expect.soft(contact.radiusCells, "the dot is bigger").toBeGreaterThan(free.radiusCells)
    expect.soft(contact.className, "…and filled with ink").toContain("fill-foreground")
    expect.soft(free.className, "a free digital pin is hollow").toContain("fill-background")
    expect.soft(pinMarker(socket, "digital", true, true, "var(--wire-red)")!.fill, "a wired contact takes its net's colour").toBe("var(--wire-red)")
    expect.soft(pinMarker(def("resistor"), "digital", true, false, "var(--wire-red)"), "a wired lead of a part has no marker").toBeNull()
  })

  it("every board is a socket board", () => {
    const boards = allDefs().filter((d) => d.category === "boards")
    expect(boards.length).toBeGreaterThan(0)
    for (const board of boards) expect(board.pinsAreSockets).toBe(true)
  })
})
