import type { Tier } from "./detail.ts"
import { box, disc, measured, paint, type PartShape } from "./part-shape.ts"
import { caseSizes } from "./part-standard.ts"

const { width: flange } = caseSizes.SealedProbe["JSN-SR04T"]
const bodyRadius = 11
const faceRadius = 9.2
const cableWidth = 4
export const probeCableLimit = 2500

export function probeSize(cable: number) {
  return { width: flange, height: flange + measured("Visible cable", cable, 1, probeCableLimit) }
}

export function probeShapes(cable: number, tier: Tier): PartShape[] {
  const { height } = probeSize(cable)
  const y = -cable / 2
  const shapes = [
    box("cable", 0, (y + height / 2) / 2, cableWidth, height / 2 - y, .3, paint.lead),
    disc("case", 0, y, flange / 2, paint.ink),
  ]
  if (tier !== "silhouette") shapes.push(disc("body", 0, y, bodyRadius, paint.metal))
  if (tier === "full") shapes.push(disc("face", 0, y, faceRadius, paint.soft, paint.lead))
  return shapes
}
