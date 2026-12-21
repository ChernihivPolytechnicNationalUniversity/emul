import type { CrystalForm, MountedColor, MountedName, MountedTier } from "@/schematic/mounted-part"
import { labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"

export type MountedSettings = LabelControls & {
  width: number
  height?: number
  pins?: 3 | 4 | 6 | 8
  form?: CrystalForm
  color: MountedColor
  angle: number
  mirror: boolean
  showPrint: boolean
  first: string
  second: string
  printX: number
  printY: number
  printScale: number
  printAngle: number
  caption: string
  zoom: number
  tier: "auto" | MountedTier
}

export type MountedSample = Pick<MountedSettings, "width" | "caption" | "zoom" | "labelSize"> & Partial<Omit<MountedSettings, "printAngle">>

export function mountedDefaults(sample: MountedSample): MountedSettings {
  const { width, height, pins, form, color = "Auto", angle = 0, mirror = false, first = "", second = "" } = sample
  const printAngle = (360 - angle) % 360
  return {
    width, ...(height != null && { height }), ...(pins && { pins }), ...(form && { form }), color, angle, mirror,
    showPrint: !!(first || second), first, second, printX: 0, printY: 0, printScale: 100, printAngle,
    ...labelDefaults, showLabel: false, labelSize: sample.labelSize, caption: sample.caption, zoom: sample.zoom, tier: "auto",
  }
}

const dimension = { type: "number", min: .3, max: 60, step: .01 } as const
const rotation = { type: "range", min: -360, max: 360, step: 1 } as const
const shift = { type: "range", min: -100, max: 100, step: 1 } as const
const limits = {
  width: dimension, height: dimension, angle: rotation, printX: shift, printY: shift, printAngle: rotation,
  printScale: { type: "range", min: 25, max: 100, step: 1 },
  labelSize: labelPlacement.labelSize.control, gap: labelPlacement.gap.control,
  offset: labelPlacement.offset.control, labelAngle: labelPlacement.labelAngle.control,
  zoom: { type: "range", min: 10, max: 1600, step: 1 },
} as const

export function mountedSettings(args: MountedSettings, defaults: MountedSettings) {
  const data = { ...defaults, ...args }
  for (const key of ["first", "second", "caption"] as const) data[key] = String(data[key] ?? "")
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const initial = defaults[key]
    if (initial == null) continue
    const { min, max } = limits[key]
    const value = data[key]
    data[key] = value != null && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : initial
  }
  return data
}

const printing = { arg: "showPrint" }
const references = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => prefix + (i + 1))
const captionCodes = [
  "PWRLED.R1", "RET.C1", "ULPI.C1", "VBUSLED.R1", "AVCC.C1", "AVSS.C1", "BYPASS.R1", "PWR.C1", "PWR.C3", "XTAL.R1",
  ...references("USERLED.R", 4), ...references("MCU.C", 18), ...references("MCU.R", 6),
  ...references("USB.R", 3), ...references("VREF.C", 2), ...references("XTAL.C", 2),
]
const captions = Object.fromEntries(captionCodes.map(code => [code.replace(".", " dot "), code]))

export function mountedControls(name: MountedName) {
  const array = name === "ResistorArray"
  const can = name === "ElectrolyticCan"
  return {
    width: can
      ? { name: "Diameter (mm)", control: dimension, description: "Size the round can and its square base together." }
      : { name: "Width (mm)", control: dimension, description: "Set the complete width before rotation." },
    ...(!can && { height: { name: "Height (mm)", control: dimension, description: "Set the complete height before rotation." } }),
    ...((array || name === "Transistor") && { pins: {
      name: "Pins", options: array ? [4, 8] : [3, 6], control: "inline-radio" as const, description: "Choose the number of leads across both rows.",
    } }),
    ...(name === "Crystal" && { form: {
      name: "Housing", options: ["Metal", "Ceramic", "SMD metal", "Cylindrical"], control: "select" as const, description: "Match the seam and contacts to the package.",
    } }),
    color: { name: "Case colour", options: ["Auto", "Ink", "Silver", "Ivory"], control: "select", description: "Use the original finish or choose a neutral surface." },
    angle: { name: "Angle (°)", control: rotation, description: "Turn the case and its print together." },
    mirror: { name: "Mirror", control: "boolean", description: "Reflect the body before rotation. The letters stay readable." },
    showPrint: { name: "Show print", control: "boolean", description: "Hide both lines and keep their settings." },
    first: { name: "First line", control: "text", if: printing, mapping: { "8 dot 000": "8.000", "1 dot 0": "1.0" }, description: "Print up to 28 characters on the case." },
    second: { name: "Second line", control: "text", if: printing, description: "Fit another line of up to 28 characters below the first." },
    printX: { name: "Print X (%)", control: shift, if: printing, description: "Shift the print horizontally within the case." },
    printY: { name: "Print Y (%)", control: shift, if: printing, description: "Shift the print vertically within the case." },
    printScale: { name: "Print scale (%)", control: limits.printScale, if: printing, description: "Scale both lines inside the print area." },
    printAngle: { name: "Print angle (°)", control: rotation, if: printing, description: "Turn the marking relative to the case." },
    showLabel: labelToggle, ...labelPlacement, caption: { ...labelText, mapping: captions },
    zoom: { name: "Field zoom (%)", control: limits.zoom, description: "Scale the part and its board label together." },
    tier: { name: "Detail", control: "inline-radio", options: ["auto", "full", "simple", "silhouette"], description: "Follow field zoom or hold a level of detail." },
  } as const
}
