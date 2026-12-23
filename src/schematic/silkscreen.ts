import { tierAt, logoRule, textReadable } from "./detail.ts"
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
  mirror?: boolean
  path?: string
  texts?: readonly SilkText[]
}

export type SilkMark = Print & (
  | { role: "line"; path: string }
  | { role: "logo"; height: number; simplified?: string; origin?: [number, number] } & (
    | { path: string; image?: never }
    | { image: { href: string; width: number } }
  )
  | { role: "legend"; group?: boolean; texts: readonly SilkText[] }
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

const anchors = { start: "end", end: "start", middle: "middle" } as const

export function mirrorMarks(marks: readonly SilkMark[], width: number): SilkMark[] {
  return marks.map(mark => ({
    ...mark,x: width-mark.x,angle: -(mark.angle ?? 0),mirror: mark.role !== "logo",
    texts: mark.texts?.map(text => ({ ...text,x: -text.x,anchor: anchors[text.anchor ?? "middle"] })),
  }) as SilkMark)
}

export function printTransform({ x, y, angle = 0, scale = 1 }: SilkMark) {
  if (![x, y, angle, scale].every(Number.isFinite) || scale <= 0) throw new RangeError("Invalid silkscreen placement")
  return `translate(${x} ${y}) rotate(${angle}) scale(${scale})`
}

export function printTier(mark: SilkMark, pxPerMm: number): "hidden" | "simple" | "full" {
  const px = pxPerMm * (mark.scale ?? 1)
  if (mark.role === "logo") {
    const tier = tierAt(logoRule, mark.height * px)
    if (tier === "silhouette") return "hidden"
    if (tier === "simple" && mark.simplified) return "simple"
  }
  return mark.texts?.every(t => textReadable(t.size * px)) === false ? "hidden" : "full"
}
