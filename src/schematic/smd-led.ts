import { LED_COLORS } from "./led-colors.ts"
import { rotatedSize } from "./part-label.ts"
import { caseSizes } from "./part-standard.ts"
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
  widthMm?: number
  angle?: number
}

const bodies = Object.values(caseSizes.SmdLed)

export function ledBody(lengthMm: number, drawnMm = lengthMm) {
  const { width, height } = bodies.reduce((near, body) => Math.abs(body.height - lengthMm) < Math.abs(near.height - lengthMm) ? body : near)
  return { width: width * (drawnMm / height), height: drawnMm }
}

export function smdLed({ color, label, lengthMm = caseSizes.SmdLed["0805"].height, widthMm = ledBody(lengthMm).width, angle = 0, ...part }: SmdLedSpec): SmdLedPart {
  if (![lengthMm, widthMm].every(size => Number.isFinite(size) && size > 0)) throw new RangeError("LED sizes must be positive and finite")
  const turn = Number.isFinite(angle) ? angle % 360 : 0
  return {
    ...part, type: "led", style: "package", label: label ?? part.id, color: smdLedColors[color],
    smd: { lengthMm, widthMm, angle: turn < 0 ? turn + 360 : turn },
  }
}

export function isSmdLed(part: PartDef): part is SmdLedPart {
  return part.type === "led" && part.style === "package" && part.smd !== undefined
}

export function smdLedBox({ x, y, smd }: SmdLedPart) {
  const { width: w, height: h } = rotatedSize(smd.widthMm / MM_PER_CELL, smd.lengthMm / MM_PER_CELL, smd.angle)
  return { x: x - w / 2, y: y - h / 2, w, h }
}
