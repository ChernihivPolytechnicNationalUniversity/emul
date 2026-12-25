import type { Tier } from "@/schematic/detail"
import { angleControl, detailControl, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"

export type SampleControls = LabelControls & { angle: number; caption: string; zoom: number; tier: "auto" | Tier }

export const sampleDefaults = { ...labelDefaults, angle: 0, tier: "auto" } as const

export function sampleControls(turns: string, zoom: { min: number; max: number }) {
  return {
    angle: { name: "Angle (°)", control: angleControl, description: turns },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", control: { type: "range", ...zoom, step: 1 }, description: "Scale the part and its label together." },
    tier: detailControl,
  } as const
}

export const examples = { controls: { disable: true } }
export const millimetres = (min: number, max: number) => ({ type: "number", min, max, step: .1 }) as const
