import type { PartLabelSpec } from "@/schematic/part-label"

export type LabelControls = {
  showLabel: boolean
  labelSize: number
  side: PartLabelSpec["side"]
  gap: number
  offset: number
  labelAngle: number
}

export const angleControl = { type: "range", min: -180, max: 180, step: 1 } as const
export const halfDegrees = { ...angleControl, step: .5 } as const
export const quarterDegrees = { ...angleControl, step: .25 } as const
export const turnControl = {
  name: "Rotation (°)", options: [0, 90, 180, 270], control: "inline-radio",
} as const
export const detailControl = {
  name: "Detail", options: ["auto", "full", "simple", "silhouette"], control: "inline-radio",
  description: "Follow the field zoom or keep one drawing.",
} as const

export function signedAngle(degrees: number) {
  const turn = (degrees % 360 + 360) % 360
  return turn > 180 ? turn - 360 : turn
}

const number = (min: number, max: number, step: number) => ({ type: "number", min, max, step } as const)
const visible = { arg: "showLabel" }

export const labelDefaults: LabelControls = { showLabel: true, labelSize: 1.1, side: "bottom", gap: .45, offset: 0, labelAngle: 0 }
export const labelToggle = { name: "Show label", control: "boolean", description: "Hide the caption and keep its settings." } as const
export const labelText = { name: "Label", if: visible, control: "text", description: "Print a name beside the part at full detail." } as const
export const labelPlacement = {
  labelSize: { name: "Label size (mm)", if: visible, control: number(.25, 5, .05), description: "Set the height of the letters." },
  side: { name: "Label side", if: visible, control: "inline-radio", options: ["top", "right", "bottom", "left"], description: "Choose the edge nearest the caption." },
  gap: { name: "Gap (mm)", if: visible, control: number(0, 10, .05), description: "Leave space between the part and the caption." },
  offset: { name: "Along edge (mm)", if: visible, control: number(-30, 30, .05), description: "Slide the caption along the chosen edge." },
  labelAngle: { name: "Label angle (°)", if: visible, control: "inline-radio", options: [-90, 0, 90], description: "Rotate the caption independently of the part." },
} as const

export function externalLabel(text: string | undefined, fields: LabelControls): PartLabelSpec | undefined {
  if (!fields.showLabel || !text?.trim()) return
  return { text: text.trim(), size: fields.labelSize, side: fields.side, gap: fields.gap, offset: fields.offset, angle: fields.labelAngle }
}
