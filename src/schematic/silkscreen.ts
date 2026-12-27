import { tierAt, logoRule, textReadable } from "./detail.ts"
import { turnedBy } from "./oriented-box.ts"
import { readingFlip } from "./part-label.ts"
import { PRINTED_ADVANCE_EM } from "./printed-text.ts"
import type { PinDef } from "./types"

type SilkText = {
  text: string
  x: number
  y: number
  size: number
  inverse?: boolean
  anchor?: "start" | "middle" | "end"
  turned?: boolean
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
  | { role: "logo"; height: number; directional?: true; simplified?: string; origin?: [number, number] } & (
    | { path: string; image?: never }
    | { image: { href: string; width: number } }
  )
  | { role: "legend"; group?: boolean; block?: string; texts: readonly SilkText[] }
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

export const CAP_HEIGHT_EM = .75
const anchors = { start: "end", end: "start", middle: "middle" } as const

export function mirrorMarks(marks: readonly SilkMark[], width: number): SilkMark[] {
  return marks.map(mark => ({
    ...mark,x: width-mark.x,angle: -(mark.angle ?? 0),mirror: mark.role !== "logo" || !!mark.directional,
    texts: mark.texts?.map(text => ({ ...text,x: -text.x,anchor: anchors[text.anchor ?? "middle"] })),
  }) as SilkMark)
}

export const spelled = /[\p{L}\p{N}]/u
const middle = (values: readonly number[]) => (Math.min(...values) + Math.max(...values)) / 2
const inOwnFrame = (mark: SilkMark) => turnedBy(-(mark.angle ?? 0))(mark)

function blockCentre(lines: readonly SilkMark[]) {
  const boxes = lines.flatMap(line => {
    const at = inOwnFrame(line)
    return (line.texts ?? []).map(({ text, x, y, size, anchor = "middle" }) => {
      const width = text.length * PRINTED_ADVANCE_EM * size
      const left = at.x + x - { start: 0, middle: width / 2, end: width }[anchor]
      return { across: [left, left + width], down: [at.y + y - CAP_HEIGHT_EM * size / 2, at.y + y + CAP_HEIGHT_EM * size / 2] }
    })
  })
  return { x: middle(boxes.flatMap(box => box.across)), y: middle(boxes.flatMap(box => box.down)) }
}

const turnedInPlace = (text: SilkText): SilkText => ({ ...text, anchor: anchors[text.anchor ?? "middle"], turned: true })

function turnedWithBlock(line: SilkMark, lines: readonly SilkMark[]) {
  const centre = blockCentre(lines), at = inOwnFrame(line)
  return (text: SilkText): SilkText => ({ ...text, x: 2 * (centre.x - at.x) - text.x, y: 2 * (centre.y - at.y) - text.y, turned: true })
}

export function uprightMarks(marks: readonly SilkMark[], turn = 0, mirror = false): readonly SilkMark[] {
  return marks.map(mark => {
    const angle = mark.angle ?? 0
    if (mark.role !== "contact" && mark.role !== "legend" || !readingFlip(turn + (mirror ? -angle : angle), { turn, mirror })) return mark
    const block = mark.role === "legend" ? mark.block : undefined
    const over = block === undefined ? turnedInPlace : turnedWithBlock(mark, marks.filter(line => line.role === "legend" && line.block === block))
    return { ...mark, texts: mark.texts.map(text => spelled.test(text.text) ? over(text) : text) }
  })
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
