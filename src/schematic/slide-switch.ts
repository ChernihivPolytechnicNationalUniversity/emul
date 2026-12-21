export const slidePackages = {
  S2: { width: 8.7, height: 3.9, pins: 6, angle: 270 },
  BOOT: { width: 8.8, height: 3.6, pins: 6, angle: 0 },
  SW1: { width: 13.3, height: 5, pins: 8, angle: 270 },
} as const

export type SlideCase = { width: number; height: number; pins: number }
export type SlideTier = "full" | "simple" | "silhouette"

export const slideTier = (cellPx: number): SlideTier => cellPx >= 10 ? "full" : cellPx >= 5 ? "simple" : "silhouette"

export function slideShapes({ width, height, pins }: SlideCase, active: boolean, tier: SlideTier) {
  if (![width, height].every(n => Number.isFinite(n) && n > 0) || (pins !== 6 && pins !== 8)) {
    throw new RangeError("A slide switch needs positive dimensions and six or eight terminals.")
  }
  const full = tier === "full"
  const tiny = tier === "silhouette"
  const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
  const shape = (role: string, x: number, y: number, w: number, h: number, r: number, fill: string, stroke = "none") => ({
    role, x: x * width, y: y * height, width: w * width, height: h * height,
    rx: r * Math.min(width, height), fill, stroke,
  })
  const shapes = []
  if (full) {
    const count = pins / 2
    for (const side of [-1, 1]) {
      for (let i = 0; i < count; i++) {
        const lead = shape("lead", (i - (count - 1) / 2) * .88 / count, side * .395, .32 / count, .21, .032, metal, "var(--border)")
        shapes.push({ ...lead, height: height - 2 * Math.abs(lead.y) })
      }
    }
  }
  shapes.push(shape("case", 0, 0, 1, full ? .71 : .92, .09,
    "color-mix(in oklch, var(--foreground) 6%, var(--secondary))", tiny ? "var(--border)" : "var(--muted-foreground)"))
  if (!tiny) shapes.push(shape("track", 0, 0, .84, .4, .065, metal, "var(--border)"))
  const x = active ? .252 : -.252
  shapes.push(shape("grip", x, 0, .313, .54, .044, "var(--foreground)"))
  if (full) for (const offset of [-.075, 0, .075]) shapes.push(shape("rib", x + offset, 0, .014, .27, .009, "var(--secondary)"))
  return shapes
}
