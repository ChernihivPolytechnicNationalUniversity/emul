import type { Tier } from "./detail.ts"

export const transducerSizes = { "Ø 10": 9.7, "Ø 13": 12.7, "Ø 16": 16.2, "Ø 18": 18.2, "Ø 24": 24 } as const
export type TransducerSize = keyof typeof transducerSizes

export const MESH_PITCH = .75

const rimReach = 7.2 / 7.9
const openingReach = 5.9 / 7.9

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
  const metal = "color-mix(in oklch, var(--foreground) 14%, var(--secondary))"
  const can = { role: "case", r: radius, fill: tier === "silhouette" ? metal : "var(--secondary)", stroke: "var(--muted-foreground)" }
  if (tier === "silhouette") return [can]
  return [
    can,
    { role: "rim", r: radius * rimReach, fill: metal, stroke: "var(--card)" },
    { role: "opening", r: radius * openingReach, fill: "color-mix(in oklch, var(--foreground) 81%, var(--background))", stroke: "var(--muted-foreground)" },
  ]
}
