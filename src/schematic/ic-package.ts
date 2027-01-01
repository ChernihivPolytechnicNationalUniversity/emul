import type { boardLogos } from "./boards/board-logos.ts"
import { leadedTier, type Tier } from "./detail.ts"
import { facingRows, type LeadRow } from "./lead-rows.ts"
import { turnedBy } from "./oriented-box.ts"
import { printLines, printScale, rotatedSize, type CasePrint } from "./part-label.ts"
import { standardCase } from "./part-standard.ts"

export const icLayouts = ["Two sides", "Four sides", "Leadless", "Leadless two sides", "Bumps", "Shield can", "DIP socket", "SOT-223", "DPAK"] as const
export const icColors = ["Ink", "Silver", "Ivory"] as const
export const icLogos = ["espressif", "raspberryPi", "bouffaloLab"] as const satisfies readonly (keyof typeof boardLogos)[]
export type IcPrint = CasePrint & { logo?: typeof icLogos[number] }

export type IcPackageSpec = {
  layout: typeof icLayouts[number]
  width: number
  height: number
  pins: number
  color?: typeof icColors[number]
}

export const icPackageExamples = {
  "Black Pill U1": { layout: "Leadless", width: 7, height: 7, pins: 48 },
  "Core746I U1": { layout: "Four sides", width: 26, height: 26, pins: 176 },
  "Netduino U5": { layout: "Two sides", width: 10.2, height: 7.8, pins: 28 },
  "Nucleo U6": { layout: "Leadless two sides", width: 3, height: 3, pins: 6 },
  "Discovery U8": { layout: "Bumps", width: 1.44, height: 1.94, pins: 11, color: "Silver" },
  "Pico 2 W U4": { layout: "Shield can", width: 12.16, height: 10.37, pins: 63, color: "Silver" },
  "Uno ZU4": { layout: "DIP socket", width: 34.67, height: 7.24, pins: 28 },
  "Uno U1": { layout: "SOT-223", width: 6.5, height: 7, pins: 3 },
  "Netduino U1": { layout: "DPAK", width: 6.54, height: 9.91, pins: 3 },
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
  return layout === "DIP socket" ? { width: width + .76, height: height + 2.92 } : { width, height }
}

const maxLeadsPerEdge = 16
const leadlessReach = .87

const hidden = (layout: IcPackageSpec["layout"]) => layout === "Bumps" || layout === "Shield can"

export function icDrawnLeads({ layout, pins }: IcPackageSpec) {
  if (hidden(layout)) return 0
  return layout === "Four sides" ? Math.min(pins, 4 * maxLeadsPerEdge) : pins
}

const standardPitch = (part: IcPackageSpec) => standardCase("IcPackage", part)?.entry.pitch

export function icBanks(part: IcPackageSpec): LeadRow[] {
  const { layout, width, height, pins } = part
  const length = Math.min(width, height)
  const standard = standardPitch(part)
  if (layout === "Two sides" || layout === "Leadless two sides") return facingRows(pins, height, width - .14 * length, standard)
  const leads = icDrawnLeads(part)
  return Array.from({ length: Math.min(4, leads) }, (_, index) => {
    const count = Math.floor(leads / 4) + Number(index < leads % 4)
    const lateral = index % 2 === 1
    const across = lateral ? height : width
    const spread = across - .38 * length
    const span = layout === "Leadless" ? Math.max(spread, Math.min(across * leadlessReach, count * .5)) : spread
    const pitch = standard ? standard * (pins / 4 - 1) / (leads / 4 - 1) : span / count
    return { count, angle: index * 90, pitch, grid: pitch, edge: (lateral ? width : height) / 2 }
  })
}

export function icBumps(part: IcPackageSpec) {
  const { width, height, pins } = part
  const columns = Math.min(pins, Math.max(1, Math.round(Math.sqrt(pins * width / height))))
  const rows = Math.ceil(pins / columns)
  const pitch = standardPitch(part) ?? Math.min(width / columns, height / rows)
  const at = (place: number) => ({ x: (place % columns - (columns - 1) / 2) * pitch, y: (Math.floor(place / columns) - (rows - 1) / 2) * pitch })
  const places = Array.from({ length: columns * rows }, (_, place) => at(place))
  return { pitch, bumps: places.slice(places.length - pins) }
}

const tabbed = (layout: IcPackageSpec["layout"]) => layout === "DPAK" || layout === "SOT-223"

export function icPackagePitch(part: IcPackageSpec) {
  if (part.layout === "DIP socket") return Math.min(2.54, part.width / 13.4)
  if (tabbed(part.layout)) return .353 * part.width
  if (part.layout === "Bumps") return icBumps(part).pitch
  if (part.layout === "Shield can") return Math.min(part.width, part.height) / 4
  return Math.min(...icBanks(part).map(row => row.grid))
}

export function icPackageTier(part: IcPackageSpec, pxPerMm: number): Tier {
  return leadedTier(Math.min(part.width, part.height) * pxPerMm, icPackagePitch(part) * pxPerMm)
}

export function icIndex(part: IcPackageSpec) {
  const { width, height, layout, pins } = part
  const size = Math.min(width, height)
  if (layout === "DIP socket") return { x: -width / 2 + Math.min(1.75, width * .15), y: 0, r: Math.min(.58, size * .1) }
  if (tabbed(layout) || layout === "Shield can" || layout === "Two sides" && pins === 3) return
  if (layout === "Bumps") return { x: -width / 2 + size / 6, y: -height / 2 + size * .4 / 3, r: size * .11 / 1.44 }
  return { x: (layout === "Four sides" || layout === "Leadless" ? -.29 : .29) * width, y: -.29 * height, r: .033 * size }
}

function clearOfIndex(part: IcPackageSpec, mirror: boolean, text: { width: number; height: number; x: number; y: number; angle: number }) {
  const dot = icIndex(part)
  if (!dot) return 1
  const { x, y, r } = dot
  const turn = text.angle * Math.PI / 180
  const dx = (mirror ? -x : x) - text.x, dy = y - text.y
  const along = Math.abs(dx * Math.cos(turn) + dy * Math.sin(turn)), across = Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn))
  const reach = r * 1.6
  return Math.min(1, Math.max(0, along - reach, 0) / (text.width / 2) > Math.max(0, across - reach) / (text.height / 2)
    ? (along - reach) / (text.width / 2) : (across - reach) / (text.height / 2))
}

function logoClearance(part: IcPackageSpec, mirror: boolean, angle: number, x: number, y: number, rows: { y: number; width: number; height: number }[]) {
  const dot = icIndex(part)
  if (!dot) return 1
  const local = turnedBy(-angle)
  const pin = local({ x: mirror ? -dot.x : dot.x, y: dot.y })
  const centre = local({ x, y })
  const limit = (at: number, offset: number, span: number) => {
    const edge = span / 2 + Math.sign(at) * offset
    return edge <= 0 ? 1 : Math.max(0, Math.abs(at) - dot.r * 1.6) / edge
  }
  return Math.min(1, ...rows.map(row => Math.max(limit(pin.x, centre.x, row.width), limit(pin.y, centre.y + row.y, row.height))))
}

export function icPackagePrint(part: IcPackageSpec, mark: IcPrint, mirror = false) {
  const lines = printLines(mark)
  const { angle = 0, scale = printScale } = mark
  if (!lines.length) return null
  const dip = part.layout === "DIP socket"
  const tab = tabbed(part.layout)
  const leadlessLogo = mark.logo && part.layout === "Leadless"
  const span = part.width * (dip ? .57 : tab ? .65 : leadlessLogo ? .8 : .62)
  const depth = part.height * (dip ? .64 : tab ? .4 : leadlessLogo ? .8 : .6)
  const logoSide = mark.logo ? 3.28 : 0
  const linePitch = mark.logo ? .86 : 1.14
  const textHeight = .75 + (lines.length - 1) * linePitch
  const printHeight = mark.logo ? logoSide + .18 + textHeight : lines.length === 2 ? 2.14 : 1
  const box = rotatedSize(Math.max(logoSide, ...lines.map(t => t.length * .64)), printHeight, angle)
  const fitted = Math.min(dip ? 1.32 : part.height * .55, span / box.width, depth / box.height) * scale / 100
  const place = (size: number) => ({
    x: (span - box.width * size) * (mark.x ?? 0) / 200, y: (depth - box.height * size) * (mark.y ?? 0) / 200,
  })
  if (mark.logo) {
    const { x, y } = place(fitted)
    const logoY = (logoSide - printHeight) / 2
    const lineY = lines.map((_, i) => (printHeight - .75) / 2 - (lines.length - 1 - i) * linePitch)
    const shrink = logoClearance(part, mirror, angle, x, y, [
      { y: logoY * fitted, width: logoSide * fitted, height: logoSide * fitted },
      ...lines.map((line, i) => ({ y: lineY[i] * fitted, width: line.length * .6 * fitted, height: .75 * fitted })),
    ])
    const size = fitted * shrink
    const logo = { name: mark.logo, y: logoY * size, height: logoSide * size }
    return { lines, size, width: box.width * size, height: box.height * size, x: x * shrink, y: y * shrink, angle, logo, lineY: lineY.map(y => y * size) }
  }
  const ink = { width: Math.max(...lines.map(t => t.length * .6)) * fitted, height: (lines.length === 2 ? 1.89 : .75) * fitted }
  const size = fitted * clearOfIndex(part, mirror, { ...ink, ...place(fitted), angle })
  const width = box.width * size, height = box.height * size
  const lineY = lines.map((_, i) => (i - (lines.length - 1) / 2) * size * linePitch)
  return { lines, size, width, height, ...place(size), angle, lineY }
}
