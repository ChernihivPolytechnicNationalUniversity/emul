import { describe, expect, it } from "vitest"
import { fitAssembly } from "@/schematic/boards/fit"
import { partBoxes } from "@/schematic/boards/focus"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardSources, moduleSources } from "@/schematic/boards/model"
import { rotatedSize } from "@/schematic/part-label"

const [W, H] = [900, 560]
const turns = [0, 90, 180, 270] as const

describe("the first view of an assembly holds all of it", () => {
  it.each([...boardSources, ...moduleSources].map((source) => [source.id, source] as const))("%s, at every turn", (_, source) => {
    const layout = boardLayoutOf(source)!
    for (const turn of turns) {
      const view = fitAssembly(layout, source, W, H, turn)
      const [cos, sin] = [Math.round(Math.cos((turn * Math.PI) / 180)), Math.round(Math.sin((turn * Math.PI) / 180))]
      const outside = layout.parts.flatMap((part) => partBoxes(part, source).flatMap((box) => {
        const { width, height } = rotatedSize(box.width, box.height, box.angle)
        return [-1, 1].flatMap((i) => [-1, 1].map((j) => {
          const [dx, dy] = [box.x + (i * width) / 2 - layout.width / 2, box.y + (j * height) / 2 - layout.height / 2]
          return { ref: part.ref, x: view.x + (layout.width / 2 + dx * cos - dy * sin) * view.scale, y: view.y + (layout.height / 2 + dx * sin + dy * cos) * view.scale }
        }))
      })).filter(({ x, y }) => x < 0 || y < 0 || x > W || y > H)
      expect.soft([...new Set(outside.map(({ ref }) => ref))], `${turn} degrees`).toEqual([])
    }
  })
})
