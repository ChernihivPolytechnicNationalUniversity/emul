import { tierAt, openingRule } from "./detail.ts"
export const openingKinds = [
  "Mount", "Unplated bore", "Plated bore", "Square land", "Via", "Slot", "Plated slot", "Window",
  "Keyhole", "D cutout", "Hex cutout", "Curved slot", "Tapered route", "Overlapping drills",
  "Countersink", "Counterbore", "Blind via", "Tented via", "Edge slot", "Castellation", "Breakaway",
] as const

export type OpeningKind = typeof openingKinds[number]
export type PcbOpening = {
  kind: OpeningKind
  x: number
  y: number
  size: number
  length: number
  angle: number
  path: string
  scale: number
}
export type PcbProfile = {
  width: number
  height: number
  outline: string
  openings: readonly PcbOpening[]
}

function dimensions(...values: number[]) {
  if (values.some(v => !Number.isFinite(v) || v <= 0)) throw new RangeError("PCB dimensions must be positive and finite")
}

export function roundedBox(w: number, h: number, radius = 0, x = 0, y = 0) {
  dimensions(w, h)
  const r = Math.max(0, Math.min(w / 2, h / 2, radius))
  if (!r) return `M${x} ${y}h${w}v${h}h${-w}Z`
  const arc = `a${r} ${r} 0 0 1`
  const dx = w - 2 * r
  const dy = h - 2 * r
  return `M${x+r} ${y}h${dx}${arc} ${r} ${r}v${dy}${arc} ${-r} ${r}h${-dx}${arc} ${-r} ${-r}v${-dy}${arc} ${r} ${-r}Z`
}

const routes: Partial<Record<OpeningKind, string>> = {
  Keyhole: "M-.37 .16A.92 .92 0 1 1 .37 .16V1.23A.37 .37 0 0 1 -.37 1.23Z",
  "D cutout": "M.62 -.785A1 1 0 1 0 .62 .785Z",
  "Hex cutout": "M-1.2 0L-.6 -1H.6L1.2 0L.6 1H-.6Z",
  "Curved slot": "M-1.6 .35A1.87 1.87 0 0 1 1.6 .35A.35 .35 0 0 1 1 .71A1.17 1.17 0 0 0 -1 .71A.35 .35 0 0 1 -1.6 .35Z",
  "Tapered route": "M-1.2 -.7L1.2 -.3A.3 .3 0 0 1 1.2 .3L-1.2 .7A.7 .7 0 0 1 -1.2 -.7Z",
  "Overlapping drills": "M-.3 -.4A.5 .5 0 0 1 .3 -.4A.5 .5 0 1 1 .3 .4A.5 .5 0 0 1 -.3 .4A.5 .5 0 1 1 -.3 -.4Z",
}

type CutOptions = Partial<Pick<PcbOpening, "length" | "angle" | "path">>

export function cut(kind: OpeningKind, x: number, y: number, size: number, options: CutOptions = {}): PcbOpening {
  const angle = options.angle ?? 0
  if (![x, y, angle].every(Number.isFinite)) throw new RangeError("Invalid PCB opening placement")
  const slot = kind === "Slot" || kind === "Plated slot" || kind === "Edge slot"
  const window = kind === "Window"
  const length = options.length ?? (slot ? 3 * size : window ? 2.5 * size : size)
  dimensions(size, length)
  if (length < size) throw new RangeError("Opening length must cover the tool diameter")
  const route = routes[kind]
  const height = window ? size * 1.65 : size
  const path = options.path ?? route ?? roundedBox(length, height, window ? size * .24 : size / 2, -length / 2, -height / 2)
  return { kind, x, y, size, length, angle, path, scale: route && !options.path ? size : 1 }
}

export function pcb(width: number, height: number, openings: readonly PcbOpening[] = [], outline = roundedBox(width, height)): PcbProfile {
  dimensions(width, height)
  return { width, height, outline, openings }
}

const copperRing = .3

export const platedRing = (size: number) => Math.min(copperRing, size / 2)

export function through(hole: PcbOpening) {
  return hole.kind !== "Blind via" && hole.kind !== "Tented via"
}

export function openingTier(hole: PcbOpening, pxPerMm: number) {
  return tierAt(openingRule, hole.size * pxPerMm)
}
