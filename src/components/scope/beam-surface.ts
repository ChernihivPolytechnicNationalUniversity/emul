export type Optics = {
  paper: boolean
  sigma: number
  dot: number
  intensity: number
  near: number
  far: number
  grain: number
  shimmer: number
  noiseOffset: number
  amber: number
}

export type BeamSurface = {
  begin(w: number, h: number, scale: number, lens: Optics): boolean
  segment(x: number, y: number, u: number, v: number, dose: number, aged: number, dot: boolean): void
  expose(rgb: number, ctx: CanvasRenderingContext2D): void
  finish(ctx: CanvasRenderingContext2D): void
  dispose(): void
}

/** Both backends draw positive energy. On paper its complement multiplies
 * the white canvas, so even a saturated spot stays distinct from the grid. */
export function composite(ctx: CanvasRenderingContext2D, image: HTMLCanvasElement, paper: boolean, w: number, h: number) {
  ctx.save()
  ctx.globalCompositeOperation = paper ? "multiply" : "screen"
  ctx.drawImage(image, 0, 0, w, h)
  ctx.restore()
}
