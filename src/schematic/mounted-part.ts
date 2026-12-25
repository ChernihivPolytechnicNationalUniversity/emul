import { type Tier, type CellDetailed, tiers } from "./detail.ts"
import { facingRows, type LeadRow } from "./lead-rows.ts"
import { printLines, printScale, rotatedSize, type CasePrint, type PartLabelSpec } from "./part-label.ts"
import { standardCase } from "./part-standard.ts"
import { MM_PER_CELL } from "./usb-connectors.ts"

export const mountedNames = ["ChipResistor", "ChipCapacitor", "PolarisedCapacitor", "TantalumCapacitor", "ElectrolyticCan", "ResistorArray",
  "FerriteBead", "Inductor", "Transformer", "Fuse", "EsdSuppressor", "Varistor", "Accelerometer", "ChipDiode", "Transistor", "Crystal"] as const satisfies readonly CellDetailed[]

export const crystalForms = ["Metal", "Metal with leads", "Ceramic", "SMD metal", "Cylindrical"] as const
export const inductorCores = ["Round", "None"] as const
const finishes = ["Auto", "Ink", "Silver", "Ivory"] as const

export type CrystalForm = typeof crystalForms[number]
export type InductorCore = typeof inductorCores[number]
export type MountedColor = typeof finishes[number]
export type MountedName = typeof mountedNames[number]
const alike: readonly MountedName[] = ["ChipResistor", "ChipCapacitor", "ResistorArray", "FerriteBead", "Inductor", "Fuse", "EsdSuppressor", "Varistor", "Transistor"]
export const hasDirection = (kind: MountedName) => !alike.includes(kind)
export const isMounted = (kind: string): kind is MountedName => (mountedNames as readonly string[]).includes(kind)
export type MountedProps = {
  width: number
  height: number
  angle: number
  mirror: boolean
  color: MountedColor
  tier: Tier
  name: string
  print?: CasePrint
  label?: PartLabelSpec
}

export function mountedRows(kind: MountedName, width: number, height: number, pins: number): LeadRow[] {
  const standard = standardCase(kind, { width, height, pins })?.entry.pitch
  if (kind !== "Accelerometer") return facingRows(pins, height, width - .14 * Math.min(width, height), standard)
  const pitch = standard ?? height / 7
  return [1, 6, 1, 6].map((count, side) => ({ count, angle: side * 90, pitch, grid: pitch, edge: (side % 2 ? width : height) / 2 }))
}

export function resonatorPitch(width: number, height: number) {
  return standardCase("Crystal", { width, height, form: "Ceramic" })?.entry.pitch ?? .3 * width
}

export function canDiameter(base: number) {
  return Math.max(.9 * base, base - (base > 12 ? 1 : .3))
}

const transformerPins = 16

export function transformerLeads(width: number, height: number, cellPx: number) {
  const pxPerMm = cellPx / MM_PER_CELL
  return pxPerMm >= 16 && pxPerMm * mountedRows("Transformer", width, height, transformerPins)[0].pitch >= 5
}

type DrawingInput = Omit<MountedProps, "height"> & {
  height?: number
  pins?: number
  resolveLeads?: boolean
  form?: CrystalForm
  core?: InductorCore
}

const inRange = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max
const validAngle = (angle: number) => inRange(angle, -360, 360)

export function mountedSize(kind: MountedName, input: DrawingInput) {
  const { width, color, tier, angle, mirror, label, print: mark, form, core, resolveLeads } = input
  const round = kind === "ElectrolyticCan"
  const height = round ? width : input.height
  const transformer = kind === "Transformer"
  const fixedPins = transformer ? transformerPins : kind === "Accelerometer" ? 14 : undefined
  const pins = input.pins === undefined ? fixedPins : input.pins
  const validPins = fixedPins ? pins === fixedPins : kind === "Transistor" ? pins === 3 || pins === 6 :
    kind === "ResistorArray" ? pins === 4 || pins === 8 : pins === undefined
  const validForm = kind === "Crystal" ? form !== undefined && crystalForms.includes(form) : form === undefined
  const validCore = core === undefined || kind === "Inductor" && inductorCores.includes(core)
  if (!validForm || !validCore || !validPins || (resolveLeads !== undefined && (!transformer || typeof resolveLeads !== "boolean")) ||
    (round && input.height !== undefined) || !inRange(width, .3, 60) || height === undefined || !inRange(height, .3, 60) ||
    !finishes.includes(color) || !tiers.includes(tier) || !validAngle(angle) || typeof mirror !== "boolean") {
    throw new RangeError("Invalid mounted package, dimensions, finish, orientation, detail, core or pin count")
  }
  if (mark && (!validAngle(mark.angle ?? 0) || !inRange(mark.scale ?? printScale, 25, 100) ||
    !inRange(mark.x ?? 0, -100, 100) || !inRange(mark.y ?? 0, -100, 100))) {
    throw new RangeError("Invalid case marking scale, angle or offset")
  }
  if (label && (!["top", "right", "bottom", "left"].includes(label.side) || !validAngle(label.angle) ||
    !inRange(label.size, .25, 5) || !inRange(label.gap, 0, 10) || !inRange(label.offset, -30, 30))) {
    throw new RangeError("Invalid mounted part label")
  }
  return { width, height, pins }
}

function printArea(kind: MountedName) {
  switch (kind) {
    case "ElectrolyticCan": return { offset: .062, width: .57, height: .56 }
    case "PolarisedCapacitor":
    case "TantalumCapacitor":
    case "ChipDiode": return { offset: .075, width: .45, height: .66 }
    case "Accelerometer":
    case "ResistorArray": return { offset: 0, width: .56, height: .5 }
    default: return { offset: 0, width: .62, height: .62 }
  }
}

export function mountedPrint(kind: MountedName, width: number, height: number, mirror: boolean, mark: CasePrint) {
  const lines = printLines(mark)
  const { angle = 0, scale = printScale } = mark
  if (!lines.length) return null
  const area = printArea(kind)
  const span = width * area.width, depth = height * area.height
  const bounds = rotatedSize(Math.max(1, ...lines.map(text => text.length * .64)), lines.length > 1 ? 2.14 : 1, angle)
  const size = Math.min(height * .55, span / bounds.width, depth / bounds.height) * scale / 100
  const x = width * area.offset + (span - bounds.width * size) * (mark.x ?? 0) / 200
  const y = (depth - bounds.height * size) * (mark.y ?? 0) / 200
  return { x: mirror ? -x : x, y, lines, angle, size }
}
