import { GRID, objectPins } from "@/schematic/geometry"
import type { PlacedObject, Point, Schematic } from "@/schematic/types"
import { drawEndAt, drawnTo, isRefusal, pointerAt, previewOf, startDrawing, withCorner, withLineMode, type Drawing, type DrawEnd, type LineMode } from "@/schematic/wire-draw"
import { inNormalForm, pinsOf, wiringOf, type Wiring } from "@/schematic/wire-edits"
import { WireGraph } from "@/schematic/wires/graph"
import type { WireSegment } from "@/schematic/wires/segment"
import { geometryOf, referencePartition } from "./wire-reference"

export const at = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
export const cell = (p: Point) => [p.x / GRID, p.y / GRID] as const
export const cells = (ps: readonly Point[]) => ps.map((p) => cell(p).join(",")).join(" ")
export const part = (id: string, def: string, x: number, y: number, rotation = 0, mirror = false): PlacedObject => ({ id, def, x: x * GRID, y: y * GRID, props: { ref: id }, ...(rotation && { rotation }), ...(mirror && { mirror }) }) as PlacedObject
let n = 0
export const newId = () => `bench${++n}`
export const seg = (a: Point, b: Point): WireSegment => ({ id: newId(), a, b })
export const docOf = (objects: PlacedObject[], wires: WireSegment[] = []): Schematic => inNormalForm({ objects, wires, parts: {} })
export const wiringFor = (doc: Schematic) => wiringOf(new WireGraph(), doc)
export const pinAt = (o: PlacedObject, id: string) => objectPins(o, GRID).find((p) => p.pin.id === id || p.pin.label === id)!.point
export const partition = (doc: Schematic) => referencePartition(doc.wires, pinsOf(doc.objects)).filter((g) => g.length > 1)
export function begin(wiring: Wiring, from: DrawEnd | Point, mode: LineMode = "90"): Drawing {
  const s = startDrawing(wiring, "kind" in from ? from : drawEndAt(wiring, from))
  if (isRefusal(s)) throw Error(`start ${s.refused}`)
  return withLineMode(s, mode)
}
export type Drew = { refused?: string; points: readonly Point[]; routed: boolean; after?: Schematic; mismatch?: string; corner?: string }
export function drawVia(doc: Schematic, wiring: Wiring, from: DrawEnd | Point, corners: readonly Point[], to: DrawEnd | Point, mode: LineMode = "90"): Drew {
  let d = begin(wiring, from, mode)
  for (const c of corners) {
    const w = withCorner(doc, wiring, pointerAt(d, c), c)
    if (isRefusal(w)) return { corner: w.refused, refused: `corner:${w.refused}`, points: [], routed: false }
    d = w
  }
  const target = "kind" in to ? to : drawEndAt(wiring, to)
  const aimed = pointerAt(d, target.at)
  const p = previewOf(doc, wiring, aimed, target.kind === "field" ? undefined : target)
  const after = drawnTo(doc, wiring, aimed, target, newId)
  if (p.refused) return { refused: p.refused.refused, points: p.points, routed: p.routed, ...(!isRefusal(after) && { mismatch: "refused preview, laid" }) }
  if (isRefusal(after)) return { refused: `commit:${after.refused}`, points: p.points, routed: p.routed, mismatch: `clean preview, refused ${after.refused}` }
  if (!p.moved.length) {
    const expected = docOf([...doc.objects], [...doc.wires, ...p.points.slice(1).map((q, i) => seg(p.points[i], q))])
    const [x, y] = [geometryOf(expected.wires).join(" "), geometryOf(after.wires).join(" ")]
    if (x !== y && !aimed.back) return { points: p.points, routed: p.routed, after, mismatch: "laid differs from the preview" }
  }
  return { points: p.points, routed: p.routed, after }
}
export const geometry = (w: readonly WireSegment[]) => geometryOf(w).join(" ")
