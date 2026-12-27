import { describe, expect, it } from "vitest"
import { fitAssembly } from "@/schematic/boards/fit"
import { partBoxes } from "@/schematic/boards/focus"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardSources, moduleSources } from "@/schematic/boards/model"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { rotatedSize } from "@/schematic/part-label"

const screens = [[900, 560], [320, 240], [1600, 800], [600, 900]]
const turns = [0, 90, 180, 270] as const

describe("the first view of an assembly holds all of it", () => {
  it.each([...boardSources, ...moduleSources].map((source) => [source.id, source] as const))("%s, at every turn", (_, source) => {
    const layout = boardLayoutOf(source)!
    const origin = layout.frame ?? { x: 0, y: 0 }
    for (const [w, h] of screens) for (const turn of turns) {
      const view = fitAssembly(layout, source, w, h, turn)
      expect(view.scale).toBeGreaterThan(0)
      const outside = layout.parts.flatMap((part) => partBoxes(part, source).flatMap((box) => {
        const { width, height } = rotatedSize(box.width, box.height, box.angle)
        return [-1, 1].flatMap((i) => [-1, 1].map((j) => {
          const x = (box.x + i * width / 2 - origin.x) / MM_PER_CELL
          const y = (box.y + j * height / 2 - origin.y) / MM_PER_CELL
          const [u, v] = turn === 0 ? [x, y] : turn === 90 ? [source.height - y, x] : turn === 180 ? [source.width - x, source.height - y] : [y, source.width - x]
          return { ref: part.ref, x: view.x + u * GRID * view.scale, y: view.y + v * GRID * view.scale }
        }))
      })).filter(({ x, y }) => !(x >= 0 && y >= 0 && x <= w && y <= h))
      expect.soft([...new Set(outside.map(({ ref }) => ref))], `${turn} degrees at ${w} × ${h}`).toEqual([])
    }
  })
})
