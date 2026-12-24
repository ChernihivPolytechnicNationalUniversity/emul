import type { Tier } from "./detail.ts"
import { box, measured, paint, type PartShape } from "./part-shape.ts"
import { MM_PER_CELL } from "./usb-connectors.ts"

const conductors = 40
const perRow = conductors / 2
const cable = { width: 20.5, pitch: .5, conductor: .3, tape: 8 }
const plate = { width: perRow * MM_PER_CELL, height: 5.6 * MM_PER_CELL }

export function ffcSize(length: number) {
  return { width: plate.width, height: plate.height + measured("Cable length", length, 1, 500) }
}

const plateY = (length: number) => (plate.height - ffcSize(length).height) / 2

export function ffcBoxes(length: number) {
  const { height } = ffcSize(length)
  return {
    plate: { x: 0, y: plateY(length), width: plate.width, height: plate.height },
    cable: { x: 0, y: (height - length) / 2, width: cable.width, height: length },
  }
}

export function ffcContacts(length: number) {
  return Array.from({ length: conductors }, (_, i) => ({
    x: (i % perRow - (perRow - 1) / 2) * MM_PER_CELL,
    y: plateY(length) + (i < perRow ? -.5 : .5) * MM_PER_CELL,
  }))
}

export function ffcShapes(length: number, tier: Tier): PartShape[] {
  const bottom = ffcSize(length).height / 2
  const y = bottom - length / 2
  const shapes = [
    box("plate", 0, plateY(length), plate.width, plate.height, 1, paint.soft, paint.edge),
    box("case", 0, y, cable.width, length, 0, paint.soft, paint.edge),
  ]
  if (tier === "full") shapes.push(...Array.from({ length: conductors }, (_, i) =>
    box("conductor", (i - (conductors - 1) / 2) * cable.pitch, y, cable.conductor, length, 0, paint.lead)))
  if (tier !== "silhouette") {
    const tape = Math.min(cable.tape, length / 2)
    shapes.push(box("tape", 0, bottom - tape / 2, cable.width, tape, 0, paint.metal, paint.edge))
  }
  return shapes
}
