import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BoardFace } from "@/components/field/board/BoardFace"
import { boardNames, veilsOverNames, veilStops } from "@/components/field/board/board-names"
import { bareLayouts } from "@/schematic/boards/bare-layouts"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import type { BoardLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { faceOffset } from "@/schematic/boards/mirror"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { framePoint, objectPins, type Orientation, type Point, type Rect } from "@/schematic/geometry"
import type { HeaderRotation } from "@/schematic/pin-header"
import { allDefs, getDef } from "@/schematic/registry"
import type { ComponentDef, PlacedObject } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { at, multiply, transformOf, type Matrix } from "../lib/markup-frame"

const GRID = 24
const ADVANCE = 0.6
const orientations: Orientation[] = [0, 90, 180, 270].flatMap((rotation) => [false, true].map((mirror) => ({ rotation, mirror }) as Orientation))
const boards = Object.entries<BoardLayout>({ ...layouts, ...moduleLayouts, ...bareLayouts })

type Seen = { text: string; centre: Point; cell?: string; withSecond?: (text: string, size: number, down: number) => Seen }

function drawnContactNames(def: ComponentDef, { rotation, mirror }: Orientation): Seen[] {
  const layout = boardLayoutOf(def)!
  const face = renderToStaticMarkup(createElement(BoardFace, { layout, source: def, rotation: rotation as HeaderRotation, mirror, focus: false, px: 40, states: {} }))
  const offset = faceOffset(layout, mirror)
  const middle = framePoint(def, { rotation, mirror }, { x: def.width / 2, y: def.height / 2 })
  const place = transformOf(`translate(${middle.x} ${middle.y}) rotate(${rotation}) translate(${-def.width / 2} ${-def.height / 2}) scale(${1 / MM_PER_CELL}) translate(${offset.x} ${offset.y})`)
  const seen: Seen[] = []
  const stack: { frame: Matrix; names: boolean; cell?: string }[] = [{ frame: place, names: false }]
  for (const [, closing, tag, body, empty, words] of face.matchAll(/<(\/?)([\w-]+)((?:[^>"]|"[^"]*")*?)(\/?)>([^<]*)/g)) {
    if (closing) {
      stack.pop()
      continue
    }
    const a: Record<string, string> = Object.fromEntries([...body.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
    const outer = stack.at(-1)!
    let frame = multiply(outer.frame, transformOf(a.transform))
    const names = outer.names || a["data-part"] === "Pin" || a["data-feature"] === "channel" || ["data-pin", "data-key", "data-cell", "data-post-label", "data-contacts"].some((key) => key in a)
    const cell = "data-cell" in a || "data-branches" in a ? `${seen.length}` : outer.cell
    const halfway = (text: string, size: number, anchor: string) => (text.length * ADVANCE * size * (anchor === "start" ? 1 : anchor === "end" ? -1 : 0)) / 2
    if (tag === "text" && names && words.trim()) {
      const text = words.trim().replaceAll("&amp;", "&")
      const [x, y, size, anchor] = [Number(a.x ?? 0), Number(a.y ?? 0), Number(a["font-size"]), a["text-anchor"]]
      const shift = halfway(text, size, anchor)
      seen.push({ text, centre: at(frame, x + shift, y), cell, withSecond: (second, small, down) => {
        const wide = [shift, halfway(second, small, anchor)].reduce((one, two) => (Math.abs(two) > Math.abs(one) ? two : one))
        return { text: `${text} ${second}`, centre: at(frame, x + wide, y + down / 2) }
      } })
    }
    if (tag === "tspan" && names && words.trim()) seen[seen.length - 1] = seen.at(-1)!.withSecond!(words.trim(), Number(a["font-size"]), Number(a.dy))
    if (tag === "svg" && a.viewBox) {
      const [left, top, w] = a.viewBox.split(" ").map(Number)
      const scale = Number(a.width) / w
      frame = multiply(frame, [scale, 0, 0, scale, Number(a.x ?? 0) - left * scale, Number(a.y ?? 0) - top * scale])
    }
    if (!empty) stack.push({ frame, names, cell })
  }
  const cells = [...new Set(seen.flatMap(({ cell }) => (cell ? [cell] : [])))]
  const joined = cells.map((mine) => seen.filter(({ cell }) => cell === mine)).map((lines) => ({ text: lines.map(({ text }) => text).join(" "), centre: centreOf(lines.map(({ centre }) => centre)) }))
  return [...seen.filter(({ cell }) => !cell), ...joined]
}

const centreOf = (points: readonly Point[]): Point => ({ x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length })

describe("the names a wire gives way to are where the board draws them", () => {
  it("covers every board and module drawn from a layout", () => {
    const drawn = allDefs().filter((def) => boardLayoutOf(def)).map((def) => def.id)
    expect(drawn.length).toBeGreaterThan(15)
    expect(boards.flatMap(([, { models }]) => models).sort()).toEqual(drawn.sort())
  })

  it.each(boards)("%s, at every turn and mirrored", (_, { models }) => {
    for (const def of models.map((id) => getDef(id)!)) for (const orientation of orientations) {
      const drawn = drawnContactNames(def, orientation)
      const left = boardNames(def, orientation).flatMap((group) => group.names).map(({ text, box }) => ({ text, centre: middleOf(box) }))
      const missed = drawn.filter(({ text, centre }) => {
        const i = left.findIndex((name) => name.text === text && Math.hypot(name.centre.x - centre.x, name.centre.y - centre.y) < 0.07)
        if (i >= 0) left.splice(i, 1)
        return i < 0
      })
      const where = `${def.id} ${orientation.rotation}${orientation.mirror ? " mirrored" : ""}`
      expect.soft(missed, `${where}: drawn, but no wire gives way`).toEqual([])
      expect.soft(left, `${where}: a wire gives way to a name that is not drawn`).toEqual([])
    }
  })
})

const middleOf = (box: Rect): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
const board = (over: Partial<PlacedObject> = {}): PlacedObject => ({ id: "B", def: "olimex-stm32-h405", x: 0, y: 0, props: {}, ...over })
const route = (...pts: Point[]) => ({ id: "w", pts }) as never

function wireThrough(object: PlacedObject, text: string) {
  const def = getDef(object.def)!
  const orientation = { rotation: object.rotation ?? 0, mirror: !!object.mirror } as Orientation
  const { x, y } = middleOf(boardNames(def, orientation).flatMap((group) => group.names).find((name) => name.text === text)!.box)
  const centre = { x: object.x + x * GRID, y: object.y + y * GRID }
  return { centre, level: route({ x: centre.x - 900, y: centre.y }, { x: centre.x + 900, y: centre.y }), upright: route({ x: centre.x, y: centre.y - 900 }, { x: centre.x, y: centre.y + 900 }) }
}

describe("a wire crossing a board's names", () => {
  it("gives way to the name at every turn and mirrored, fading along its own run", () => {
    for (const { rotation, mirror } of orientations) {
      const object = board({ rotation, mirror })
      const { centre, level, upright } = wireThrough(object, "PA9")
      for (const [wire, axis] of [[level, "x"], [upright, "y"]] as const) {
        const where = `along ${axis} at ${rotation}${mirror ? " mirrored" : ""}`
        const over = veilsOverNames([object], [wire], GRID).get("w")!.filter(({ box }) => centre.x > box.x && centre.x < box.x + box.w && centre.y > box.y && centre.y < box.y + box.h)
        expect(over, where).toHaveLength(1)
        expect.soft(over[0].axis, where).toBe(axis)
        const [start, solid, last, end] = veilStops(over[0])
        expect.soft([start[1], end[1]], where).toEqual([1, 1])
        expect.soft(solid[1], where).toBeLessThanOrEqual(0.2)
        expect.soft(solid[0], where).toBeGreaterThan(0)
        expect.soft(last[0], where).toBeGreaterThan(solid[0])
      }
    }
  })

  it("stays whole where it misses every name, and over a part without a layout", () => {
    const far = route({ x: -9000, y: -9000 }, { x: -8000, y: -9000 })
    expect(veilsOverNames([board()], [far], GRID).size).toBe(0)
    const chip: PlacedObject = { id: "U", def: "hc595", x: 0, y: 0, props: {} }
    const pin = objectPins(chip, GRID)[0].point
    expect(veilsOverNames([chip], [route({ x: pin.x - 200, y: pin.y }, { x: pin.x + 200, y: pin.y })], GRID).size).toBe(0)
  })

  it("stays whole over a name another part already covers", () => {
    const object = board()
    const { centre, level } = wireThrough(object, "PA9")
    const cover: PlacedObject = { id: "C", def: "hc595", x: centre.x - 2 * GRID, y: centre.y - 2 * GRID, props: {} }
    const over = (objects: PlacedObject[]) => (veilsOverNames(objects, [level], GRID).get("w") ?? []).filter(({ box }) => centre.x > box.x && centre.x < box.x + box.w).length
    expect([over([object]), over([object, cover])]).toEqual([1, 0])
  })
})
