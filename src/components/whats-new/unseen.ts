import type { Feature } from "./features"

export const SEEN_KEY = "emul.whatsNew.seen"
export const FRESH_DAYS = 60
export const MAX_SHOWN = 3

const DAY = 86_400_000
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

export const newest = (features: readonly Feature[]) => features.reduce<string | null>((max, f) => (max === null || f.date > max ? f.date : max), null)

export const latest = (features: readonly Feature[], today: Date) =>
  features
    .filter((f) => f.date <= iso(today))
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_SHOWN)

export function unseen(features: readonly Feature[], seen: string | null, today: Date, returning = false): Feature[] {
  if (seen === null && !returning) return []
  const cutoff = iso(new Date(today.getTime() - FRESH_DAYS * DAY))
  return latest(features.filter((f) => (seen === null || f.date > seen) && f.date >= cutoff), today)
}
