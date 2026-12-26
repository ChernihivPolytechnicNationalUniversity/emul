import { GRID } from "@/schematic/geometry"
import type { Point } from "@/schematic/types"
import { releasedCode } from "../tests/lib/released/code"

type Run = { ids: string[]; x: number; y: number; dx: number; dy: number }

const TOWARDS: Record<string, string> = { "1 0": "right", "-1 0": "left", "0 1": "down", "0 -1": "up" }
const OUTLINE_INSET = 0.1
const inSeatCells = (at: number) => Math.round(at * 10_000) / 10_000

function runsOf(pins: readonly { id: string; x: number; y: number }[]): Run[] {
  const runs: Run[] = []
  for (const { id, x, y } of pins) {
    const last = runs.at(-1)
    const [dx, dy] = last ? [x - last.x - last.dx * (last.ids.length - 1), y - last.y - last.dy * (last.ids.length - 1)] : [0, 0]
    if (last && `${dx} ${dy}` in TOWARDS && (last.ids.length === 1 || (dx === last.dx && dy === last.dy))) {
      Object.assign(last, { dx, dy })
      last.ids.push(id)
    } else runs.push({ ids: [id], x, y, dx: 0, dy: 0 })
  }
  return runs
}

const released = await releasedCode()
const asked = process.argv.slice(2)
if (!asked.length) throw new Error("name the parts: pnpm former-part keypad-4x4")
for (const id of asked) {
  const def = released.getDef(id)
  if (!def) throw new Error(`the newest release has no part ${id}`)
  const outlines = released.bodiesOf([{ id, def: id, x: 0, y: 0 }]).flatMap((body) => body.contour)
  const boxed = (corners: readonly Point[]) => corners.length === 4 && corners.every((p, i) => p.x === corners[(i + 1) % 4].x || p.y === corners[(i + 1) % 4].y)
  const boxes = () =>
    outlines.map((corners) => {
      const [xs, ys] = [corners.map((p) => p.x / GRID), corners.map((p) => p.y / GRID)]
      const [x, y] = [Math.min(...xs), Math.min(...ys)]
      return [x - OUTLINE_INSET, y - OUTLINE_INSET, Math.max(...xs) - x + 2 * OUTLINE_INSET, Math.max(...ys) - y + 2 * OUTLINE_INSET].map(inSeatCells)
    })
  const silhouette = outlines.every(boxed) ? boxes() : outlines.flat().map((p) => `${inSeatCells(p.x / GRID)},${inSeatCells(p.y / GRID)}`).join(" ")
  const pads = runsOf(def.pins).map(({ ids, x, y, dx, dy }) => [ids.join(" "), x, y, ...(ids.length > 1 ? [TOWARDS[`${dx} ${dy}`]] : [])])
  const parts = Object.fromEntries(def.parts.map((part) => [part.id, [...[part.x, part.y].map(inSeatCells), ...(part.type === "switch" ? [part.span, part.vertical ?? false] : [])]]))
  console.log(`  ${JSON.stringify(id)}: ${JSON.stringify({ size: [def.width, def.height], silhouette, pads, parts })},`)
}
