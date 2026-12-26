import { DIR, intersects, type PlacedPin, type Point, type Rect } from "@/schematic/geometry"
import { IC_STYLE } from "@/schematic/ic-symbol"
import { entersBox, samePoint } from "@/schematic/wires/segment"
import type { ComponentDef } from "@/schematic/types"
import type { WiresAtPins } from "./pin-label"

export const DEFAULT_PIN_NUMBERS = false

const besideStub = 0.31
const pastHeader = 0.54

export const numberGap = (def: ComponentDef | undefined) => def?.assembly ? pastHeader : besideStub

export const packageNumbers = (def: ComponentDef | undefined) => def?.ic?.numbers ?? def?.assembly?.numbers

/** The same world-space placement is used by SVG (also over cached name sheets) and PNG. */
export function packageNumber(
  value: string, pin: PlacedPin, at: Point, grid: number, boost: number, advance: number,
  wires: WiresAtPins, fields: readonly { box: Rect }[], preview?: readonly Point[], gap = besideStub,
) {
  const size = IC_STYLE.number * Math.min(boost, 1.25) * grid
  const w = value.length * advance * size
  const h = size * 1.2
  const dir = DIR[pin.side]
  const side = !!dir.x
  const reach = gap * grid + (side ? w : h) / 2
  const offset = (side ? h : w) / 2 + 0.13 * grid
  const committed = wires.get(at.x + "," + at.y) ?? []
  const drawing = preview?.length && (samePoint(at, preview[0]) || samePoint(at, preview[preview.length - 1]))
  const paths = drawing ? [...committed, preview] : committed
  for (const shift of [0, offset, -offset]) {
    // Reserve the outgoing axis on pointer-down, before the first segment exists.
    if (!shift && drawing && preview.length === 1) continue
    const x = at.x + dir.x * reach + (side ? 0 : shift)
    const y = at.y + dir.y * reach - (side ? shift : 0)
    const pad = grid * 0.065
    const box = { x: x - w / 2 - pad, y: y - h / 2 - pad, w: w + pad * 2, h: h + pad * 2 }
    if (fields.some(field => intersects(field.box, box))) continue
    if (paths.some(points => points.some((b, i) => i > 0 && entersBox({ a: points[i - 1], b }, box)))) continue
    return { x, y, size, value }
  }
  // Dense wiring can block all three positions. Never obscure a connection.
  return undefined
}
