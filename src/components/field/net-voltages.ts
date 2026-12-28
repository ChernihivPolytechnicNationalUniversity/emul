import type { Run } from "@/schematic/circuit"
import { objectRect, type Point, type Rect } from "@/schematic/geometry"
import type { NetMap } from "@/schematic/nets"
import { designatorRects } from "@/schematic/placement"
import { BoxIndex } from "@/schematic/spatial"
import type { PlacedObject } from "@/schematic/types"
import { entersBox } from "@/schematic/wires/segment"
import type { OperatingPoint } from "@/sim/dc"

export type NetVoltage = { net: string; volts: number }

/** The nets with wires and what each is at, but not ground: that it is at 0 V goes without saying. */
export function netVoltages(nets: NetMap, { reads, ground }: Pick<OperatingPoint, "reads" | "ground">): NetVoltage[] {
  const grounded = new Set(ground)
  return nets.nets.flatMap((net) => {
    if (!nets.wiresOf(net).length) return []
    const pins = nets.pinsOf(net)
    if (pins.some((key) => grounded.has(key))) return []
    const solved = pins.find((key) => reads.pinVoltage[key] !== undefined)
    return solved === undefined ? [] : [{ net, volts: reads.pinVoltage[solved] }]
  })
}

/** Cells: a label's letters, the room round them, and how far it stands off its wire. */
export const LABEL = { size: 0.6, pad: 0.14, gap: 0.12 }
/** What a letter of the monospaced font advances, in its size. */
export const ADVANCE = 0.6
/** Letters a label keeps room for, so that it stays where it is while its value changes: "-12.35 V". */
const LETTERS = 8
/** Of a net's stretches of wire, the longest this many are tried. */
const STRETCHES = 8
/** Where along a stretch, its middle first. */
const ALONG = [0.5, 0.3, 0.7, 0.15, 0.85]
/** What it costs a label to lie over something, and to stand anywhere but at the first place tried. */
const COST = { label: 10, part: 6, name: 4, wire: 3, later: 0.03 }

/** Where a label stands: the middle of its height, and across, its side by the wire or its middle. */
export type LabelPlace = Point & { align: "start" | "middle" | "end" }

type Stretch = { a: Point; b: Point }

const boxOf = ({ a, b }: Stretch): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })
const overlap = (p: Rect, q: Rect) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h
const lengthOf = ({ a, b }: Stretch) => Math.hypot(b.x - a.x, b.y - a.y)

/** The boxes `w` by `h` beside a stretch: above a level one first, to the right of an upright one. */
function* beside(s: Stretch, w: number, h: number, gap: number): Generator<{ box: Rect; align: LabelPlace["align"] }> {
  const length = lengthOf(s)
  if (!length) return
  let n = { x: (s.b.y - s.a.y) / length, y: (s.a.x - s.b.x) / length }
  if (n.y > 0 || (n.y === 0 && n.x < 0)) n = { x: -n.x, y: -n.y }
  const off = (Math.abs(n.x) * w + Math.abs(n.y) * h) / 2 + gap
  for (const t of ALONG)
    for (const side of [1, -1]) {
      const x = s.a.x + (s.b.x - s.a.x) * t + side * n.x * off
      const y = s.a.y + (s.b.y - s.a.y) * t + side * n.y * off
      yield { box: { x: x - w / 2, y: y - h / 2, w, h }, align: n.y !== 0 ? "middle" : side > 0 ? "start" : "end" }
    }
}

/**
 * Where each net's label goes: beside the longest stretch of its wire, or where else along it the
 * label lies over the least of the parts, their names, the wires and the labels before it.
 */
export function placeLabels(labelled: readonly string[], { nets, runById }: { nets: NetMap; runById: ReadonlyMap<string, Run> }, objects: readonly PlacedObject[], grid: number, textScale = 1): Map<string, LabelPlace> {
  const size = LABEL.size * textScale * grid
  const w = LETTERS * ADVANCE * size + 2 * LABEL.pad * grid
  const h = size * 1.2 + 2 * LABEL.pad * grid
  const stretchesOf = (net: string) =>
    nets.wiresOf(net).flatMap((id): Stretch[] => {
      const points = runById.get(id)?.points ?? []
      return points.slice(1).map((b, i) => ({ a: points[i], b }))
    })
  const bucket = 8 * grid
  const rects = (list: Rect[]) => new BoxIndex(list, (r) => r, bucket)
  const parts = rects(objects.map((o) => objectRect(o, grid)))
  const names = rects(objects.flatMap((o) => designatorRects(o, grid)))
  const wires = new BoxIndex(nets.nets.flatMap(stretchesOf), boxOf, bucket)
  const placed: Rect[] = []
  const under = <T>(index: BoxIndex<T>, box: Rect, meets: (item: T) => boolean) => {
    let n = 0
    index.some(box, (item) => {
      if (meets(item)) n++
      return false
    })
    return n
  }

  const out = new Map<string, LabelPlace>()
  for (const net of labelled) {
    let best: { box: Rect; align: LabelPlace["align"]; cost: number } | null = null
    let tried = 0
    const longest = stretchesOf(net).sort((p, q) => lengthOf(q) - lengthOf(p)).slice(0, STRETCHES)
    for (const { box, align } of longest.flatMap((s) => [...beside(s, w, h, LABEL.gap * grid)])) {
      const over =
        COST.label * placed.filter((p) => overlap(p, box)).length +
        COST.part * under(parts, box, (r) => overlap(r, box)) +
        COST.name * under(names, box, (r) => overlap(r, box)) +
        COST.wire * under(wires, box, (s) => entersBox(s, box))
      const cost = over + COST.later * tried++
      if (!best || cost < best.cost) best = { box, align, cost }
      if (!over) break
    }
    if (!best) continue
    const { box, align } = best
    placed.push(box)
    out.set(net, { x: align === "start" ? box.x : align === "end" ? box.x + w : box.x + w / 2, y: box.y + h / 2, align })
  }
  return out
}
