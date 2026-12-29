import type { LibraryHit } from "emul-shared/libraries"

export const HITS = 30
export type Listed = LibraryHit & { architectures: string[]; headers: string[] }

const runsOn = (l: Listed, architecture: string) => !l.architectures.length || l.architectures.includes("*") || l.architectures.includes(architecture)

function rank(l: Listed, q: string): number {
  const name = l.name.toLowerCase()
  if (name === q || l.headers.some((h) => h.toLowerCase().replace(/\.(h|hpp)$/, "") === q)) return 0
  if (name.startsWith(q)) return 1
  if (name.includes(q)) return 2
  if (l.headers.some((h) => h.toLowerCase().includes(q))) return 3
  return l.about.toLowerCase().includes(q) ? 4 : 5
}

export function searchArduino(all: readonly Listed[], query: string, architecture: string): LibraryHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const q = words.join(" ")
  return all
    .filter((l) => runsOn(l, architecture))
    .map((l) => ({ l, at: Math.min(rank(l, q), words.length > 1 && words.every((w) => rank(l, w) < 5) ? 4 : 5) }))
    .filter(({ at }) => at < 5)
    .sort((a, b) => a.at - b.at || a.l.name.length - b.l.name.length || a.l.name.localeCompare(b.l.name, "en"))
    .slice(0, HITS)
    .map(({ l: { name, version, about, page } }) => ({ name, version, about, page }))
}
