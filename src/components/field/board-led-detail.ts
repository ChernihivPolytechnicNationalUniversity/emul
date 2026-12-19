import { glowOf } from "./led-glow"

export const boardLedTiers = [
  { name: "full", fromCellPx: 12, budget: 20 },
  { name: "simple", fromCellPx: 5, budget: 6 },
  { name: "silhouette", fromCellPx: 0, budget: 2 },
] as const

export type BoardLedTier = (typeof boardLedTiers)[number]["name"]

export function boardLedTier(cellPx: number, previous?: BoardLedTier): BoardLedTier {
  const last = boardLedTiers.findIndex((tier) => tier.name === previous)
  for (const [index, tier] of boardLedTiers.entries()) {
    const percent = last < 0 ? 100 : index < last ? 110 : 90
    if (cellPx >= tier.fromCellPx * percent / 100) return tier.name
  }
  return "silhouette"
}

export function ledAppearance(brightness: number) {
  const level = Number.isFinite(brightness) ? Math.min(1, Math.max(0, brightness)) : 0
  return { level, glow: glowOf(level) }
}
