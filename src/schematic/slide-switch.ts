import { type Tier } from "./detail.ts"

export const slideCases = {
  DPDT: { width: 9, height: 3.6, positions: 2 },
  DP3T: { width: 13, height: 3.6, positions: 3 },
} as const

export const slidePackages = { S2: slideCases.DPDT, BOOT: slideCases.DPDT, SW1: slideCases.DP3T } as const

export const slideStops = ["A", "B", "C"] as const

export type SlideCase = { width: number; height: number; positions: 2 | 3 }

const travelMm = 2
const gripShare = .313
const trackShare = .84
const terminals = {
  2: { length: slideCases.DPDT.width, at: [-2.5, 0, 2.5] },
  3: { length: slideCases.DP3T.width, at: [-4, -2, 2, 4] },
}

export const slidePins = (positions: SlideCase["positions"]) => 2 * terminals[positions].at.length

export function slideOffset({ width, positions }: SlideCase, value: number) {
  const room = (trackShare - gripShare) * width / (positions - 1)
  return (value - (positions - 1) / 2) * Math.min(travelMm, room)
}

const lastOf = ({ positions }: SlideCase) => positions - 1
const inRange = (part: SlideCase, position: number) => Math.min(lastOf(part), Math.max(0, position))

const minStepPx = 12

export function slideFollow(part: SlideCase, pxPerMm: number) {
  const step = slideOffset(part, 1) - slideOffset(part, 0)
  return Math.min(1, step * pxPerMm / minStepPx)
}

export const slideHeld = (part: SlideCase, x: number) =>
  Math.min(slideOffset(part, lastOf(part)), Math.max(slideOffset(part, 0), x))

export function slideNearest(part: SlideCase, x: number) {
  const step = slideOffset(part, 1) - slideOffset(part, 0)
  return inRange(part, Math.round((x - slideOffset(part, 0)) / step))
}

const contactOverlap = .125

export function slideContact(part: SlideCase, contact: number, x: number) {
  const step = slideOffset(part, 1) - slideOffset(part, 0)
  const away = (x - slideOffset(part, contact)) / step
  return Math.abs(away) > .5 + contactOverlap ? slideNearest(part, x) : contact
}

export const onGrip = (part: SlideCase, value: number, x: number, reach = 0) =>
  Math.abs(x - slideOffset(part, value)) <= Math.max(gripShare * part.width / 2, reach)

export const minTargetPx = 24

export type SlideHeading = 1 | -1

export function slidePress(part: SlideCase, value: number, x: number, { hitWidth, pxPerMm, heading }: { hitWidth: number; pxPerMm: number; heading: SlideHeading }) {
  if (part.positions === 2) return 1 - value
  const zone = hitWidth / part.positions
  if (zone * pxPerMm >= minTargetPx) return inRange(part, Math.floor(x / zone + part.positions / 2))
  if (!onGrip(part, value, x)) return inRange(part, value + Math.sign(x - slideOffset(part, value)))
  const next = value + heading
  return next < 0 || next > lastOf(part) ? value - heading : next
}

const arrows: Record<string, { x: number; y: number; step: number }> = {
  ArrowRight: { x: 1, y: 0, step: 1 }, ArrowLeft: { x: -1, y: 0, step: -1 },
  ArrowUp: { x: 0, y: -1, step: 1 }, ArrowDown: { x: 0, y: 1, step: -1 },
}
const acrossTheAxis = Math.sin(Math.PI / 8)

export function slideKey(key: string, value: number, positions: number, angle: number, mirror = false) {
  const last = positions - 1
  if (key === "Home") return 0
  if (key === "End") return last
  if (!Object.hasOwn(arrows, key)) return
  const { x, y, step } = arrows[key]
  const turn = angle * Math.PI / 180
  const along = (x * Math.cos(turn) + y * Math.sin(turn)) * (mirror ? -1 : 1)
  const next = value + (Math.abs(along) < acrossTheAxis ? step : Math.sign(along))
  return Math.min(last, Math.max(0, next))
}

export const slideVertical = (angle: number) => {
  const turn = angle * Math.PI / 180
  return Math.abs(Math.sin(turn)) > Math.abs(Math.cos(turn)) + 1e-9
}

export function slideShapes({ width, height, positions }: SlideCase, tier: Tier) {
  if (![width, height].every(n => Number.isFinite(n) && n > 0) || !Object.hasOwn(terminals, positions)) {
    throw new RangeError("A slide switch needs positive dimensions and two or three positions.")
  }
  const full = tier === "full"
  const tiny = tier === "silhouette"
  const metal = "color-mix(in oklch, var(--foreground) 10%, var(--secondary))"
  const shape = (role: string, x: number, y: number, w: number, h: number, r: number, fill: string, stroke = "none") => ({
    role, x: x * width, y: y * height, width: w * width, height: h * height,
    rx: r * Math.min(width, height), fill, stroke,
  })
  const body = []
  if (full) {
    const { length, at } = terminals[positions]
    for (const side of [-1, 1]) for (const mm of at) {
      const lead = shape("lead", mm / length, side * .395, .32 / at.length, .21, .032, metal, "var(--border)")
      body.push({ ...lead, height: height - 2 * Math.abs(lead.y) })
    }
  }
  body.push(shape("case", 0, 0, 1, full ? .71 : .92, .09,
    "color-mix(in oklch, var(--foreground) 6%, var(--secondary))", tiny ? "var(--border)" : "var(--muted-foreground)"))
  if (!tiny) body.push(shape("track", 0, 0, trackShare, .4, .065, metal, "var(--border)"))
  const grip = [shape("grip", 0, 0, gripShare, .54, .044, "var(--foreground)")]
  if (full) for (const offset of [-.075, 0, .075]) grip.push(shape("rib", offset, 0, .014, .27, .009, "var(--secondary)"))
  return { body, grip }
}
