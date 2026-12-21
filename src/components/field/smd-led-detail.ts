import type { CSSProperties } from "react"
import { smdLedColors } from "@/schematic/smd-led"
import { glowOf } from "./led-glow"

export const smdLedTiers = [
  { name: "full", fromCellPx: 12, budget: 20 },
  { name: "simple", fromCellPx: 5, budget: 6 },
  { name: "silhouette", fromCellPx: 0, budget: 2 },
] as const

export type SmdLedTier = (typeof smdLedTiers)[number]["name"]

export function smdLedTier(cellPx: number, previous?: SmdLedTier): SmdLedTier {
  const last = smdLedTiers.findIndex((tier) => tier.name === previous)
  for (const [index, tier] of smdLedTiers.entries()) {
    const percent = last < 0 ? 100 : index < last ? 110 : 90
    if (cellPx >= tier.fromCellPx * percent / 100) return tier.name
  }
  return "silhouette"
}

export function ledAppearance(brightness: number) {
  const level = Number.isFinite(brightness) ? Math.min(1, Math.max(0, brightness)) : 0
  return { level, glow: glowOf(level) }
}

export function lensStyle(color: string, glow: number) {
  return {
    className: "smd-led",
    "data-pale": color === smdLedColors.white || color === smdLedColors["warm-white"] ? "" : undefined,
    style: { "--led-color": color, "--led-glow": glow } as CSSProperties,
  }
}
