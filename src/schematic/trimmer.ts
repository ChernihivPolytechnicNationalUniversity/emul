import type { Tier } from "./detail.ts"
import { box, disc, measured, paint, type PartShape } from "./part-shape.ts"
import { caseSizes } from "./part-standard.ts"

export type TrimmerPackage = keyof typeof caseSizes.Trimmer

function open(name: TrimmerPackage, rotor: number, travel: number) {
  const { width, height } = caseSizes.Trimmer[name]
  return { width, height, rotor, travel }
}

export const trimmerPackages = {
  TC33X: open("TC33X", 2.7, 270),
  PVZ3A: open("PVZ3A", 3, 230),
}

const slot = { length: 2.1, width: .5 }

function packageOf(name: TrimmerPackage) {
  if (!Object.hasOwn(trimmerPackages, name)) throw new RangeError("Unknown trimmer package")
  return trimmerPackages[name]
}

export function trimmerAngle(name: TrimmerPackage, value: number) {
  return (measured("Trimmer position", value, 0, 100) / 100 - .5) * packageOf(name).travel
}

export function trimmerValue(name: TrimmerPackage, value: number, turned: number) {
  return Math.min(100, Math.max(0, value + turned / packageOf(name).travel * 100))
}

export function trimmerShapes(name: TrimmerPackage, tier: Tier): { body: PartShape[]; rotor: PartShape[] } {
  const { width, height, rotor: diameter } = packageOf(name)
  const radius = diameter / 2
  const body = [box("case", 0, 0, width, height, .25, tier === "silhouette" ? paint.lead : paint.soft, paint.edge)]
  const rotor = [disc("rotor", 0, 0, radius, paint.metal, tier === "silhouette" ? undefined : paint.lead)]
  if (tier === "full") {
    const pad = .55, y = (height - pad) / 2
    body.push(box("lead", 0, -y, 1.5, pad, .08, paint.lead),
      ...[-1, 1].map(side => box("lead", side * (width - .65) / 2, y, .65, pad, .08, paint.lead)))
  }
  if (tier !== "silhouette") rotor.push(
    box("slot", 0, 0, slot.length, slot.width, .06, paint.ink),
    box("slot", 0, 0, slot.width, slot.length, .06, paint.ink),
    box("index", 0, -(radius + slot.length / 2) / 2, slot.width, radius - slot.length / 2, 0, paint.ink))
  if (tier === "full") rotor.push(disc("hub", 0, 0, .16, paint.metal))
  return { body, rotor }
}
