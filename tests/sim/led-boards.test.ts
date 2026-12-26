import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import type { LiveFeed } from "@/components/field/live-feed"
import { addressableModules } from "@/schematic/components/addressable"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import type { BoardLayout, Placement } from "@/schematic/boards/layout"
import { faceOffset } from "@/schematic/boards/mirror"
import { orientPin, type Orientation } from "@/schematic/geometry"
import { turnedBy } from "@/schematic/oriented-box"
import type { ComponentDef } from "@/schematic/types"
import released from "../data/released-modules.json"

type Led = Extract<Placement, { kind: "AddressableLed" }>
type Drawn = { name: string; index: number; feed?: LiveFeed }

const { drawn } = vi.hoisted(() => ({ drawn: [] as Drawn[] }))
vi.mock("@/components/field/AddressableLed", () => ({ AddressableLed: (props: Drawn) => { drawn.push(props); return null } }))

const layoutOf = (def: ComponentDef) => boardLayoutOf(def)!
const ledsOf = (layout: BoardLayout) => layout.parts.filter((p): p is Led => p.kind === "AddressableLed")
const pinOf = (layout: BoardLayout, id: string) => layout.parts.find(p => p.ref === id)!
const between = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const contact = (led: Led, x: number, y: number) => turnedBy(led.angle ?? 0, led)({ x, y })
const dataIn = (led: Led) => contact(led, 2.45, -1.65)
const dataOut = (led: Led) => contact(led, -2.45, 1.65)
const byId = (id: string) => addressableModules.find(def => def.id === id)!

describe.each(addressableModules.map(def => [def.id, def] as const))("%s", (id, def) => {
  const layout = layoutOf(def)
  const leds = ledsOf(layout)

  it("shows the released chips under their released numbers, each with the colour of its own chip", () => {
    const before = (released as Record<string, { parts?: string[] }>)[id].parts!
    expect(leds.map(led => led.bind)).toEqual(before)
    expect(def.parts.map(part => [part.id, part.type === "pixel" && part.index])).toEqual(before.map((name, i) => [name, i]))
    const feed: LiveFeed = { watch: () => () => {}, subscribe: () => () => {} }
    drawn.length = 0
    renderToStaticMarkup(createElement(BoardFace, { layout, source: def, rotation: 0, px: 12, focus: false, states: {}, lamps: feed }))
    expect(drawn.map(({ name, index }) => [name, index])).toEqual(before.map((_, i) => ["D" + (i + 1), i]))
    expect(drawn.every(led => led.feed === feed)).toBe(true)
  })

  it("keeps every pin on whole cells in all eight orientations", () => {
    for (const rotation of [0, 90, 180, 270] as const) for (const mirror of [false, true]) {
      const orientation: Orientation = { rotation, mirror }
      for (const pin of def.pins) {
        const { x, y } = orientPin(pin, def, orientation)
        expect.soft([x, y].every(Number.isInteger), `${pin.id} at ${rotation} ${mirror}`).toBe(true)
      }
    }
    expect(faceOffset(layout, true).x).toBeCloseTo(faceOffset(layout).x, 6)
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
    leds.forEach((led, i) => {
      if ((i + 1) % row) expect.soft(between(dataOut(led), dataIn(leds[i + 1])), led.ref).toBeLessThan(between(dataIn(led), dataOut(leds[i + 1])))
    })
  })

  it("the matrix runs row by row from the upper left", () => {
    const leds = ledsOf(layoutOf(byId("led-matrix-8x8")))
    leds.forEach((led, i) => expect.soft([led.x, led.y], led.ref).toEqual([4.445 + 8.89 * (i % 8), 4.445 + 8.89 * Math.floor(i / 8)].map(v => expect.closeTo(v, 3))))
  })
})
