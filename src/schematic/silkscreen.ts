import type { PinDef } from "./types"

export type SilkText = {
  text: string
  x: number
  y: number
  size: number
  inverse?: boolean
  anchor?: "start" | "middle" | "end"
}

type Print = {
  x: number
  y: number
  angle?: number
  scale?: number
  path?: string
  texts?: readonly SilkText[]
}

export type SilkMark = Print & (
  | { role: "line"; path: string }
  | { role: "logo"; height: number; simplified?: string; origin?: [number, number] } & (
    | { path: string; image?: never }
    | { image: { href: string; width: number } }
  )
  | { role: "legend"; texts: readonly SilkText[] }
  | { role: "contact"; pins: readonly string[]; texts: readonly SilkText[] }
)

export function contactPrint(pins: readonly Pick<PinDef, "id" | "kind" | "label">[], x: number, y: number, size: number, plateWidth?: number, angle = 0): SilkMark {
  const ids = pins.map(pin => pin.id)
  const first = pins[0]
  if (!first?.label?.trim() || new Set(ids).size !== pins.length ||
    pins.some(p => !p.id || p.kind !== first.kind || p.label !== first.label)) throw new Error("Expected distinct contacts with the same kind and printed name")
  if (!Number.isFinite(size) || size <= 0 || (plateWidth !== undefined && (!Number.isFinite(plateWidth) || plateWidth <= 0))) {
    throw new RangeError("Invalid contact print dimensions")
  }
  const height = size * 1.5
  return {
    role: "contact", pins: ids, x, y, angle,
    path: plateWidth === undefined ? undefined : `M${-plateWidth / 2} ${-height / 2}h${plateWidth}v${height}h${-plateWidth}Z`,
    texts: [{ text: first.label, x: 0, y: 0, size, inverse: plateWidth !== undefined }],
  }
}

export function printTransform({ x, y, angle = 0, scale = 1 }: SilkMark) {
  if (![x, y, angle, scale].every(Number.isFinite) || scale <= 0) throw new RangeError("Invalid silkscreen placement")
  return `translate(${x} ${y}) rotate(${angle}) scale(${scale})`
}

export function printTier(mark: SilkMark, pxPerMm: number) {
  const px = pxPerMm * (mark.scale ?? 1)
  if (mark.role === "logo") {
    if (mark.height * px < 12) return "hidden"
    if (mark.simplified && mark.height * px < 32) return "simple"
  }
  return mark.texts?.some(t => t.size * px < 7) ? "hidden" : "full"
}
