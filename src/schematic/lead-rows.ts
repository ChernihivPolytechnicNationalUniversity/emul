export type LeadRow = { count: number; angle: number; pitch: number; grid: number; edge: number }

export const leadShare = .58

export function facingRows(pins: number, depth: number, span: number, standardPitch?: number): LeadRow[] {
  const counts = [Math.ceil(pins / 2), Math.floor(pins / 2)]
  const slots = pins === 3 ? 3 : counts[0]
  const grid = standardPitch ?? span / slots
  return counts.filter(Boolean).map((count, side) => ({
    count, angle: side * 180, pitch: slots === 3 && count === 2 ? 2 * grid : grid, grid, edge: depth / 2,
  }))
}

export function rowSpan({ count, pitch, grid }: LeadRow) {
  return (count - 1) * pitch + leadShare * grid
}

export function leadStarts(row: LeadRow) {
  return Array.from({ length: row.count }, (_, i) => i * row.pitch - rowSpan(row) / 2)
}
