import type { Tier } from "./detail.ts"

export const transducerSizes = { "Ø 10": 9.7, "Ø 13": 12.7, "Ø 16": 16.2, "Ø 18": 18.2, "Ø 24": 24 } as const
export type TransducerSize = keyof typeof transducerSizes

export const MESH_PITCH = .705
export const MESH_WIRE = .102

const drawnRadius = 8
export const MESH_REACH = 6.45 / drawnRadius

const rings = [
  { role: "case", reach: 8, fill: "var(--muted)", band: .1 },
  { role: "rim", reach: 6.9, fill: "var(--card)", band: .12 },
  { role: "opening", reach: 6.5, fill: "none", band: 0 },
  { role: "cone", reach: 4.6, fill: "var(--muted)", band: .1 },
  { role: "disc", reach: 3.3, fill: "var(--card)", band: .12 },
  { role: "centre", reach: 2.8, fill: "none", band: 0 },
] as const

const shown = { silhouette: ["case"], simple: ["case", "rim", "cone", "disc"], full: rings.map(ring => ring.role) } satisfies Record<Tier, readonly string[]>

export function meshLines(radius: number) {
  const count = Math.floor(radius / MESH_PITCH)
  return Array.from({ length: 2 * count + 1 }, (_, i) => (i - count) * MESH_PITCH)
    .filter(offset => Math.abs(offset) < radius)
    .flatMap(offset => {
      const half = Math.sqrt(radius ** 2 - offset ** 2)
      const along = [-half, half].map(t => [(t - offset) * Math.SQRT1_2, (t + offset) * Math.SQRT1_2])
      return [[...along[0], ...along[1]], [-along[0][0], along[0][1], -along[1][0], along[1][1]]]
    })
}

export function transducerShapes(size: TransducerSize, tier: Tier) {
  if (!Object.hasOwn(transducerSizes, size)) throw new RangeError("Unknown transducer size " + size)
  const radius = transducerSizes[size] / 2
  return rings.filter(({ role }) => (shown[tier] as readonly string[]).includes(role))
    .map(({ role, reach, fill, band }) => ({ role, r: radius * reach / drawnRadius, fill, band }))
}
