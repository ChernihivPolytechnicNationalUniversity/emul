import { rotatedSize, type PartLabelSpec } from "./part-label.ts"
import { MM_PER_CELL } from "./usb-connectors.ts"

const small = { full: 14, simple: 6 }
const standard = { full: 10, simple: 4 }
const contacts = { full: 10, simple: 5 }
const profiles = {
  ChipResistor: small,
  ChipCapacitor: small,
  PolarisedCapacitor: standard,
  TantalumCapacitor: standard,
  ElectrolyticCan: standard,
  ResistorArray: contacts,
  FerriteBead: small,
  Inductor: standard,
  Transformer: contacts,
  Fuse: standard,
  EsdSuppressor: small,
  Varistor: small,
  Accelerometer: contacts,
  ChipDiode: standard,
  Transistor: contacts,
  Crystal: standard,
}

const forms = ["Metal", "Ceramic", "SMD metal", "Cylindrical"] as const
const finishes = ["Auto", "Ink", "Silver", "Ivory"] as const
const tiers = ["full", "simple", "silhouette"] as const

export type CrystalForm = typeof forms[number]
export type MountedColor = typeof finishes[number]
export type MountedTier = typeof tiers[number]
export type MountedName = keyof typeof profiles
export type MountedMark = {
  first: string
  second: string
  scale: number
  angle: number
  x?: number
  y?: number
}

export type MountedProps = {
  width: number
  height: number
  angle: number
  mirror: boolean
  color: MountedColor
  tier: MountedTier
  name: string
  mark?: MountedMark
  label?: PartLabelSpec
}

export function mountedTier(name: MountedName, cellPx: number): MountedTier {
  const { full, simple } = profiles[name]
  const px = cellPx + Number.EPSILON * cellPx
  return px >= full ? "full" : px >= simple ? "simple" : "silhouette"
}

export function transformerLeads(width: number, height: number, cellPx: number) {
  const pxPerMm = cellPx / MM_PER_CELL
  return height > 0 && pxPerMm >= 16 && pxPerMm * width * .7 / 8 >= 5
}

type DrawingInput = Omit<MountedProps, "height"> & {
  height?: number
  pins?: number
  resolveLeads?: boolean
  form?: CrystalForm
}

const inRange = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max
const validAngle = (angle: number) => inRange(angle, -360, 360)

export function mountedSize(kind: MountedName, input: DrawingInput) {
  const { width, color, tier, angle, mirror, label, mark, form, resolveLeads } = input
  const round = kind === "ElectrolyticCan"
  const height = round ? width : input.height
  const transformer = kind === "Transformer"
  const fixedPins = transformer ? 16 : kind === "Accelerometer" ? 14 : undefined
  const pins = input.pins === undefined ? fixedPins : input.pins
  const validPins = fixedPins ? pins === fixedPins : kind === "Transistor" ? pins === 3 || pins === 6 :
    kind === "ResistorArray" ? pins === 4 || pins === 8 : pins === undefined
  const validForm = kind === "Crystal" ? form !== undefined && forms.includes(form) : form === undefined
  if (!validForm || !validPins || (resolveLeads !== undefined && (!transformer || typeof resolveLeads !== "boolean")) ||
    (round && input.height !== undefined) || !inRange(width, .3, 60) || height === undefined || !inRange(height, .3, 60) ||
    !finishes.includes(color) || !tiers.includes(tier) || !validAngle(angle) || typeof mirror !== "boolean") {
    throw new RangeError("Invalid mounted package, dimensions, finish, orientation, detail or pin count")
  }
  if (mark && (!validAngle(mark.angle) || !inRange(mark.scale, 25, 100) ||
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

export function mountedPrint(kind: MountedName, width: number, height: number, mirror: boolean, mark: MountedMark) {
  const lines = [mark.first, mark.second].map(text => text?.slice(0, 28).trim()).filter(Boolean)
  if (!lines.length) return null
  const area = printArea(kind)
  const span = width * area.width, depth = height * area.height
  const bounds = rotatedSize(Math.max(1, ...lines.map(text => text.length * .64)), lines.length > 1 ? 2.14 : 1, mark.angle)
  const size = Math.min(height * .55, span / bounds.width, depth / bounds.height) * mark.scale / 100
  const x = width * area.offset + (span - bounds.width * size) * (mark.x ?? 0) / 200
  const y = (depth - bounds.height * size) * (mark.y ?? 0) / 200
  return { x: mirror ? -x : x, y, lines, angle: mark.angle, size }
}
