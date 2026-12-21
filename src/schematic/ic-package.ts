import { rotatedSize } from "./part-label.ts"

export const icLayouts = ["Two sides", "Four sides", "Leadless", "DIP socket", "SOT-223", "DPAK"] as const
export const icColors = ["Ink", "Silver", "Ivory"] as const

export type IcPackageSpec = {
  layout: typeof icLayouts[number]
  width: number
  height: number
  pins: number
  color?: typeof icColors[number]
}

export type IcPackageTier = "full" | "simple" | "silhouette"

export type IcPrint = {
  first: string
  second: string
  scale: number
  angle: number
  x?: number
  y?: number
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
    const span = layout === "Leadless" && part.pins === 48
      ? Math.min(across * .87, count * .5)
      : across - (sides === 4 ? .38 : .14) * length
    return { count, angle: index * 360 / sides, pitch: span / count, edge: (lateral ? width : height) / 2 }
  })
}

export function icPackagePitch(part: IcPackageSpec) {
  if (part.layout === "DIP socket") return Math.min(2.54, part.width / 13.4)
  if (part.layout === "DPAK" || part.layout === "SOT-223") return .35 * part.width
  return Math.min(...icBanks(part).map(row => row.pitch))
}

export function icPackageTier(part: IcPackageSpec, pxPerMm: number): IcPackageTier {
  if (pxPerMm >= 2 / icPackagePitch(part)) return "full"
  return Math.min(part.width, part.height) * pxPerMm >= 5 ? "simple" : "silhouette"
}

export function icPackagePrint(part: IcPackageSpec, mark: IcPrint) {
  const lines = [mark.first, mark.second].map(text => text.trim()).filter(Boolean)
  if (!lines.length) return null
  const dip = part.layout === "DIP socket"
  const tab = part.layout === "SOT-223" || part.layout === "DPAK"
  const span = part.width * (dip ? .57 : tab ? .65 : .62)
  const depth = part.height * (dip ? .64 : tab ? .4 : .6)
  const box = rotatedSize(Math.max(...lines.map(t => t.length * .64)), lines.length === 2 ? 2.14 : 1, mark.angle)
  const size = Math.min(dip ? 1.32 : part.height * .55, span / box.width, depth / box.height) * mark.scale / 100
  const width = box.width * size, height = box.height * size
  const x = (span - width) * (mark.x ?? 0) / 200
  const y = (depth - height) * (mark.y ?? 0) / 200
  return { lines, size, width, height, x, y, angle: mark.angle }
}
