import { LED_COLORS } from "./led-colors.ts"
import type { PartDef } from "./types"
import { MM_PER_CELL } from "./usb-connectors.ts"

export const smdLedColors = {
  red: LED_COLORS.red.css,
  orange: "#f97316",
  amber: "#ffb000",
  yellow: LED_COLORS.yellow.css,
  "yellow-green": "#a3cc28",
  green: LED_COLORS.green.css,
  cyan: "#06c1c7",
  blue: LED_COLORS.blue.css,
  violet: "#8b5cf6",
  "warm-white": "#ffe1b5",
  white: LED_COLORS.white.css,
} as const

export type SmdLedColor = keyof typeof smdLedColors
type LedPart = Extract<PartDef, { type: "led" }>
export type SmdLedPart = LedPart & { style: "package"; smd: NonNullable<LedPart["smd"]> }
export type SmdLedSpec = Pick<LedPart, "id" | "x" | "y" | "printed" | "pin" | "mcu"> & {
  color: SmdLedColor
  label?: string
  lengthMm?: number
  angle?: number
}

export function smdLed({ color, label, lengthMm = 0.7 * MM_PER_CELL, angle = 0, ...part }: SmdLedSpec): SmdLedPart {
  if (!Number.isFinite(lengthMm) || lengthMm <= 0) throw new RangeError("LED length must be positive and finite")
  const turn = Number.isFinite(angle) ? angle % 360 : 0
  return {
    ...part, type: "led", style: "package", label: label ?? part.id, color: smdLedColors[color],
    smd: { lengthMm, angle: turn < 0 ? turn + 360 : turn },
  }
}

export function isSmdLed(part: PartDef): part is SmdLedPart {
  return part.type === "led" && part.style === "package" && part.smd !== undefined
}

export const LED_WIDTH_RATIO = 26 / 41

export function smdLedBox({ x, y, smd }: SmdLedPart) {
  const angle = smd.angle * Math.PI / 180
  const length = smd.lengthMm / MM_PER_CELL
  const along = Math.abs(Math.cos(angle)) * length
  const across = Math.abs(Math.sin(angle)) * length
  const w = along * LED_WIDTH_RATIO + across
  const h = across * LED_WIDTH_RATIO + along
  return { x: x - w / 2, y: y - h / 2, w, h }
}
