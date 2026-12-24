import { type Tier } from "./detail.ts"
import { rotatedSize } from "./part-label.ts"
import { caseSizes } from "./part-standard.ts"

export type LinkSize = { width: number; height: number }
export type ZeroMark = { angle: number; scale: number }

type Paint = "ink" | "soft" | "edge" | "metal" | "lead" | "glint" | "shunt-body" | "paper" | "none"
type Feature = "frame" | "land" | "chip" | "termination" | "joint" | "contact" | "glint"
type Rect = { kind: "rect"; x: number; width: number; height: number; rx: number }
type Path = { kind: "path"; d: string }
type Dot = { kind: "circle"; x: number; r: number }
export type LinkShape = (Rect | Path | Dot) & { role: Feature; fill: Paint; stroke: Paint }

function dimensions({ width, height }: LinkSize) {
  if (![width, height].every(value => Number.isFinite(value) && value > 0)) throw new RangeError("Invalid link footprint")
  return { width, height }
}

function rect(role: Feature, x: number, width: number, height: number, rx: number, fill: Paint, stroke: Paint = "none"): LinkShape {
  return { kind: "rect", role, x, width, height, rx, fill, stroke }
}

function path(role: Feature, d: string, fill: Paint, stroke: Paint = "none"): LinkShape {
  return { kind: "path", role, d, fill, stroke }
}

function rounded(x: number, width: number, height: number, radius: number) {
  const a = width / 2, b = height / 2, r = Math.min(a, b, radius)
  return `M${x-a+r} ${-b}h${width-2*r}q${r} 0 ${r} ${r}v${height-2*r}q0 ${r} ${-r} ${r}h${2*r-width}q${-r} 0 ${-r} ${-r}v${2*r-height}q0 ${-r} ${r} ${-r}Z`
}

const selectorFootprint = { width: 4.15, height: 1.3 }
const landPitch = 1.46 / selectorFootprint.width
const chipCentre = (right: boolean) => (right ? .66 : -.66) / selectorFootprint.width
const { "0603": resistor } = caseSizes.ChipResistor
const selectorChip = { width: resistor.width / selectorFootprint.width, height: resistor.height / selectorFootprint.height, cap: .25 / selectorFootprint.width }

export function zeroPrint(footprint: LinkSize, right: boolean | undefined, mark: ZeroMark) {
  const { width, height } = dimensions(footprint)
  if (!Number.isFinite(mark.angle) || !(mark.scale >= 25 && mark.scale <= 100)) throw new RangeError("Invalid zero marking")
  const [span, depth] = right === undefined ? [.46, .53] : [.23, .49]
  const box = rotatedSize(1, 1, mark.angle)
  const size = Math.min(width * span / box.width, height * depth / box.height) * mark.scale / 100
  return { size, x: right === undefined ? 0 : chipCentre(right) * width, angle: mark.angle }
}

export function selectorShapes(footprint: LinkSize, right: boolean, tier: Tier): LinkShape[] {
  const { width: w, height: h } = dimensions(footprint)
  const u = Math.min(w, h)
  const offset = chipCentre(right)
  if (tier === "silhouette") {
    const step = w / 3
    return [path("chip", rounded((right ? .5 : -.5) * step, step * 1.86, h * .94, .12 * Math.min(h, step)), "ink")]
  }
  const full = tier === "full"
  const parts = [rect("frame", 0, w, h, .08 * u, full ? "soft" : "metal", "edge")]
  if (full) for (const x of [-landPitch, 0, landPitch]) parts.push(rect("land", x * w, .24 * w, .76 * h, .045 * u, "metal", "lead"))
  const { width, height, cap } = selectorChip
  parts.push(rect("chip", offset * w, width * w, height * h, .045 * u, "ink", "lead"))
  if (full) for (const side of [-1, 1]) {
    parts.push(rect("termination", (offset + side * (width - cap) / 2) * w, cap * w, (height + .02) * h, .018 * u, "metal", "edge"))
  }
  return parts
}

export function linkShapes(footprint: LinkSize, fitted: boolean, tier: Tier): LinkShape[] {
  const { width, height } = dimensions(footprint)
  const step = width / 2, u = Math.min(step, height)
  const lands = [-step * .55, step * .55]
  const pads = lands.map(x => rounded(x, step * .78, height * .92, u * .1)).join("")
  if (tier === "silhouette") {
    return [fitted ? path("chip", rounded(0, step * 1.86, height * .94, .12 * u), "ink") : path("land", pads, "ink")]
  }
  const full = tier === "full"
  const parts = [path("land", pads, "metal", full ? "lead" : "none")]
  if (fitted) {
    const chipWidth = width * .7, chipHeight = height * .66
    const capWidth = width * .1
    parts.push(rect("chip", 0, chipWidth, chipHeight, u * .04, "ink"))
    if (full) for (const side of [-1, 1]) {
      parts.push(rect("termination", side * (chipWidth - capWidth) / 2, capWidth, chipHeight, u * .03, "soft", "edge"))
    }
  } else if (full) {
    for (const x of lands) parts.push(rect("glint", x, .44 * step, height * .4, u * .03, "glint"))
  }
  return parts
}

export function bridgeShapes(footprint: LinkSize, pads: 2 | 3, active: boolean, tier: Tier): LinkShape[] {
  const { width, height } = dimensions(footprint)
  if (pads !== 2 && pads !== 3) throw new RangeError("Solder bridges have two or three pads")
  const step = width / pads, u = Math.min(step, height)
  const lands = pads === 3 ? [-step, 0, step] : [-step / 2, step / 2]
  const open = pads === 2 && !active
  const idle = (index: number) => pads === 3 && index === (active ? 0 : 2)
  const bare = lands.filter((_, index) => open || idle(index)).map(x => rounded(x, step * .55, height * .55, u * .11)).join("")
  const x = pads === 3 ? (active ? .5 : -.5) * step : 0
  const joint = rounded(x, step * 1.74, height * .7, u * .14)
  if (tier === "silhouette") return [open ? path("land", bare, "ink") : path("joint", joint, "ink")]
  const parts = [rect("frame", 0, width, height, u * .24, "soft", "edge")]
  if (bare) parts.push(path("land", bare, open ? "shunt-body" : "metal"))
  if (!open) parts.push(path("joint", joint, "shunt-body"))
  if (tier === "full") lands.forEach((x, index) => {
    parts.push({ kind: "circle", role: "contact", x, r: u * .113, fill: idle(index) ? "lead" : "paper", stroke: "none" })
  })
  return parts
}
