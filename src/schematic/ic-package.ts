import { leadedTier, type Tier } from "./detail.ts"
import { printLines, printScale, rotatedSize, type CasePrint } from "./part-label.ts"

export const icLayouts = ["Two sides", "Four sides", "Leadless", "DIP socket", "SOT-223", "DPAK"] as const
export const icColors = ["Ink", "Silver", "Ivory"] as const

export type IcPackageSpec = {
  layout: typeof icLayouts[number]
  width: number
  height: number
  pins: number
  color?: typeof icColors[number]
}

export const icPackageExamples = {
  "Black Pill U1": { layout: "Leadless", width: 7.6, height: 7.6, pins: 48 },
  "Core746I U1": { layout: "Four sides", width: 26.6, height: 26.6, pins: 176 },
  "Netduino U5": { layout: "Two sides", width: 10.2, height: 7.8, pins: 28 },
  "Uno ZU4": { layout: "DIP socket", width: 35.5, height: 6.4, pins: 28 },
  "Uno U1": { layout: "SOT-223", width: 6.5, height: 6.8, pins: 3 },
  "Netduino U1": { layout: "DPAK", width: 6.6, height: 9.6, pins: 3 },
} as const satisfies Record<string, IcPackageSpec>

export function icPinCount(layout: IcPackageSpec["layout"], pins: number) {
  if (layout === "DIP socket") return 28
  if (layout === "DPAK" || layout === "SOT-223") return 3
  return pins
}

export function icPackageSize({ layout, width, height, pins, color = "Ink" }: IcPackageSpec) {
  if (!icLayouts.includes(layout) || !icColors.includes(color) ||
    ![width, height].every(v => Number.isFinite(v) && v >= .3 && v <= 60) ||
    !Number.isInteger(pins) || pins < 2 || pins > 208 || pins !== icPinCount(layout, pins)) {
    throw new RangeError("Invalid IC package, dimensions, finish or pin count")
  }
  return layout === "DIP socket" ? { width: width + .5, height: (height * 10 + 27) / 10 } : { width, height }
}

const maxLeadsPerEdge = 16
export const leadlessReach = .87

export function icDrawnLeads({ layout, pins }: IcPackageSpec) {
  return layout === "Four sides" ? Math.min(pins, 4 * maxLeadsPerEdge) : pins
}

export function icBanks(part: IcPackageSpec) {
  const { layout, width, height } = part
  const leads = icDrawnLeads(part)
  const sides = layout === "Two sides" ? 2 : 4
  const length = Math.min(width, height)
  return Array.from({ length: Math.min(sides, leads) }, (_, index) => {
    const count = Math.floor(leads / sides) + Number(index < leads % sides)
    const lateral = sides === 4 && index % 2 === 1
    const across = lateral ? height : width
    const spread = across - (sides === 4 ? .38 : .14) * length
    const span = layout === "Leadless" ? Math.max(spread, Math.min(across * leadlessReach, count * .5)) : spread
    return { count, angle: index * 360 / sides, pitch: span / count, edge: (lateral ? width : height) / 2 }
  })
}

export function icPackagePitch(part: IcPackageSpec) {
  if (part.layout === "DIP socket") return Math.min(2.54, part.width / 13.4)
  if (part.layout === "DPAK" || part.layout === "SOT-223") return .35 * part.width
  return Math.min(...icBanks(part).map(row => row.pitch))
}

export function icPackageTier(part: IcPackageSpec, pxPerMm: number): Tier {
  return leadedTier(Math.min(part.width, part.height) * pxPerMm, icPackagePitch(part) * pxPerMm)
}

export function icIndex(part: IcPackageSpec) {
  const { width, height, layout } = part
  const size = Math.min(width, height)
  if (layout === "DIP socket") return { x: -width / 2 + Math.min(1.75, width * .15), y: 0, r: Math.min(.58, size * .1) }
  if (layout === "DPAK" || layout === "SOT-223") return { x: -.29 * width, y: .14 * height, r: .033 * size }
  return { x: (layout === "Two sides" ? .29 : -.29) * width, y: -.29 * height, r: .033 * size }
}

function clearOfIndex(part: IcPackageSpec, mirror: boolean, text: { width: number; height: number; x: number; y: number; angle: number }) {
  const { x, y, r } = icIndex(part)
  const turn = text.angle * Math.PI / 180
  const dx = (mirror ? -x : x) - text.x, dy = y - text.y
  const along = Math.abs(dx * Math.cos(turn) + dy * Math.sin(turn)), across = Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn))
  const reach = r * 1.6
  return Math.min(1, Math.max(0, along - reach, 0) / (text.width / 2) > Math.max(0, across - reach) / (text.height / 2)
    ? (along - reach) / (text.width / 2) : (across - reach) / (text.height / 2))
}

export function icPackagePrint(part: IcPackageSpec, mark: CasePrint, mirror = false) {
  const lines = printLines(mark)
  const { angle = 0, scale = printScale } = mark
  if (!lines.length) return null
  const dip = part.layout === "DIP socket"
  const tab = part.layout === "SOT-223" || part.layout === "DPAK"
  const span = part.width * (dip ? .57 : tab ? .65 : .62)
  const depth = part.height * (dip ? .64 : tab ? .4 : .6)
  const box = rotatedSize(Math.max(...lines.map(t => t.length * .64)), lines.length === 2 ? 2.14 : 1, angle)
  const fitted = Math.min(dip ? 1.32 : part.height * .55, span / box.width, depth / box.height) * scale / 100
  const place = (size: number) => ({
    x: (span - box.width * size) * (mark.x ?? 0) / 200, y: (depth - box.height * size) * (mark.y ?? 0) / 200,
  })
  const ink = { width: Math.max(...lines.map(t => t.length * .6)) * fitted, height: (lines.length === 2 ? 1.89 : .75) * fitted }
  const size = fitted * clearOfIndex(part, mirror, { ...ink, ...place(fitted), angle })
  const width = box.width * size, height = box.height * size
  return { lines, size, width, height, ...place(size), angle }
}
