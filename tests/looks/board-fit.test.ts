import { describe, expect, it } from "vitest"
import { fitAssembly } from "@/schematic/boards/fit"
import { partBoxes } from "@/schematic/boards/focus"
import type { BoardLayout } from "@/schematic/boards/layout"
import { layouts } from "@/schematic/boards/layouts"
import { boardSources, moduleSources, sourceFor } from "@/schematic/boards/model"
import { moduleLayouts } from "@/schematic/boards/module-layouts"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { rotatedSize } from "@/schematic/part-label"

const screens = [[900, 560], [320, 240], [1600, 800], [600, 900]]
const turns = [0, 90, 180, 270] as const

describe("the first view of an assembly holds all of it", () => {
  it.each(Object.entries<BoardLayout>({ ...layouts, ...moduleLayouts }))("%s, at every turn", (_, layout) => {
    const origin = layout.frame ?? { x: 0, y: 0 }
    for (const source of layout.models.map(sourceFor)) for (const [w, h] of screens) for (const turn of turns) {
      const where = `${source.id} at ${turn} degrees and ${w} × ${h}`
      const view = fitAssembly(layout, source, w, h, turn)
      expect.soft(view.scale, where).toBeGreaterThan(0)
      const outside = layout.parts.flatMap((part) => partBoxes(part, source).flatMap((box) => {
        const { width, height } = rotatedSize(box.width, box.height, box.angle)
        return [-1, 1].flatMap((i) => [-1, 1].map((j) => {
          const x = (box.x + i * width / 2 - origin.x) / MM_PER_CELL
          const y = (box.y + j * height / 2 - origin.y) / MM_PER_CELL
          const [u, v] = turn === 0 ? [x, y] : turn === 90 ? [source.height - y, x] : turn === 180 ? [source.width - x, source.height - y] : [y, source.width - x]
          return { ref: part.ref, x: view.x + u * GRID * view.scale, y: view.y + v * GRID * view.scale }
        }))
      })).filter(({ x, y }) => !(x >= 0 && y >= 0 && x <= w && y <= h))
      expect.soft([...new Set(outside.map(({ ref }) => ref))], where).toEqual([])
    }
  })

  it("covers every board and module", () => {
    const placed = Object.values<BoardLayout>({ ...layouts, ...moduleLayouts }).flatMap(({ models }) => models)
    expect(placed.sort()).toEqual([...boardSources, ...moduleSources].map(({ id }) => id).sort())
  })
})
