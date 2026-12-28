import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { addressableModules } from "@/schematic/components/addressable"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import type { BoardLayout, Placement } from "@/schematic/boards/layout"
import { faceOffset } from "@/schematic/boards/mirror"
import { orientPin } from "@/schematic/geometry"
import { turnedBy } from "@/schematic/oriented-box"
import type { ComponentDef } from "@/schematic/types"

type Led = Extract<Placement, { kind: "AddressableLed" }>

const layoutOf = (def: ComponentDef) => boardLayoutOf(def)!
const ledsOf = (layout: BoardLayout) => layout.parts.filter((p): p is Led => p.kind === "AddressableLed")
const pinOf = (layout: BoardLayout, id: string) => layout.parts.find(p => p.ref === id)!
const between = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const contact = (led: Led, x: number, y: number) => turnedBy(led.angle ?? 0, led)({ x, y })
const dataIn = (led: Led) => contact(led, 2.45, -1.65)
const dataOut = (led: Led) => contact(led, -2.45, 1.65)
const byId = (id: string) => addressableModules.find(def => def.id === id)!

/** Chips on each board, as its maker sells it. */
const CHIPS: Record<string, number> = { "led-stick-8": 8, "led-ring-12": 12, "led-ring-16": 16, "led-ring-24": 24, "led-matrix-8x8": 64 }

describe("addressable LED boards", () => {
  it("light every chip from its own place in the chain", () => {
    expect(addressableModules.map(({ id }) => id).sort()).toEqual(Object.keys(CHIPS).sort())
    for (const def of addressableModules) {
      const layout = layoutOf(def), order = Array.from({ length: CHIPS[def.id] }, (_, i) => i)
      expect.soft(ledsOf(layout).map(led => def.parts.findIndex(part => part.id === led.bind)), `${def.id}: chips on the board`).toEqual(order)
      expect.soft(def.parts.map(part => part.type === "pixel" && part.index), `${def.id}: words`).toEqual(order)
      const face = renderToStaticMarkup(createElement(BoardFace, { layout, source: def, rotation: 0, px: 12, focus: false, states: {} }))
      const drawn = [...face.matchAll(/data-ref="([^"]+)" data-part="AddressableLed"[^>]*>.*?aria-label="([^"]+)"/g)].map(([, ref, name]) => [ref, name])
      expect.soft(drawn, `${def.id}: drawn`).toEqual(ledsOf(layout).map((led, i) => [led.ref, `D${i + 1}`]))
    }
  })

  it("keep every pin on whole cells in all eight orientations", () => {
    const off: string[] = []
    for (const def of addressableModules) {
      for (const rotation of [0, 90, 180, 270] as const) for (const mirror of [false, true]) for (const pin of def.pins) {
        const { x, y } = orientPin(pin, def, { rotation, mirror })
        if (![x, y].every(Number.isInteger)) off.push(`${def.id} ${pin.id} at ${rotation} ${mirror}`)
      }
      expect.soft(faceOffset(layoutOf(def), true).x, def.id).toBeCloseTo(faceOffset(layoutOf(def)).x, 6)
    }
    expect(off).toEqual([])
  })
})

describe("the chain runs as on the real board", () => {
  it.each(["led-stick-8", "led-ring-12", "led-ring-16", "led-ring-24"])("%s starts beside DIN", id => {
    const layout = layoutOf(byId(id)), leds = ledsOf(layout), din = pinOf(layout, "DIN")
    const nearest = Math.min(...leds.map(led => between(led, din)))
    expect(between(leds[0], din)).toBeCloseTo(nearest, 3)
  })

  it.each([["led-ring-12", 1], ["led-ring-16", -1], ["led-ring-24", 1]] as const)("%s turns the way of its CAD file", (id, clockwise) => {
    const layout = layoutOf(byId(id)), leds = ledsOf(layout)
    const bearing = ({ x, y }: Led) => Math.atan2(y - layout.height / 2, x - layout.width / 2) * 180 / Math.PI
    leds.forEach((led, i) => {
      const step = (bearing(leds[(i + 1) % leds.length]) - bearing(led) + 540) % 360 - 180
      expect.soft(step, led.ref).toBeCloseTo(clockwise * 360 / leds.length, 2)
    })
  })

  it.each(["led-stick-8", "led-ring-12", "led-ring-24", "led-matrix-8x8"])("%s hands the data from DOUT to the DIN beside it", id => {
    const leds = ledsOf(layoutOf(byId(id)))
    const row = id === "led-matrix-8x8" ? 8 : leds.length
    const crossed = leds.filter((led, i) => (i + 1) % row && between(dataOut(led), dataIn(leds[i + 1])) >= between(dataIn(led), dataOut(leds[i + 1])))
    expect(crossed.map((led) => led.ref)).toEqual([])
  })

  it("the matrix runs row by row from the upper left", () => {
    const leds = ledsOf(layoutOf(byId("led-matrix-8x8")))
    leds.forEach((led, i) => expect.soft([led.x, led.y], led.ref).toEqual([4.445 + 8.89 * (i % 8), 4.445 + 8.89 * Math.floor(i / 8)].map(v => expect.closeTo(v, 3))))
  })
})
