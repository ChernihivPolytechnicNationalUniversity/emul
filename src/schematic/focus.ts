import { coarser, type Tier } from "./detail.ts"

export const focusRoles = ["live", "main", "anchor", "package", "landmark", "minor"] as const
export type FocusRole = typeof focusRoles[number]
export type FocusBox = { x: number; y: number; width: number; height: number; round?: true }
export type FocusItem = { ref: string; role: FocusRole; box: FocusBox }
type Emphasis = { opacity: number; cap: Tier }

type Reveal = { ref: string; role: FocusRole; span: number; start: number; detail: number; full: number }

const windowPx = 48
const edgeBudget = .085
export const FOCUS_FULL_PX = 25
const fade = Math.SQRT2
const latestDetail = FOCUS_FULL_PX/fade
const latestStart = latestDetail/fade

function density(center: FocusBox, boxes: readonly FocusBox[], px: number) {
  const radius = windowPx / (2 * px)
  const overlap = (distance: number, size: number) =>
    Math.max(0, Math.min(size, 2 * radius, radius + size / 2 - Math.abs(distance))) / size
  let edges = 0
  for (const box of boxes) {
    if (box.width * box.height < center.width * center.height) continue
    const fraction = overlap(box.x - center.x, box.width) * overlap(box.y - center.y, box.height)
    edges += 2 * (box.width + box.height) * px * fraction
  }
  return 1.6 * edges / (windowPx * windowPx)
}

function clearance(box: FocusBox, reserved: readonly FocusBox[]) {
  let gap = Infinity
  for (const other of reserved) {
    const x = Math.abs(other.x - box.x) - (box.width + other.width) / 2
    const y = Math.abs(other.y - box.y) - (box.height + other.height) / 2
    gap = Math.min(gap, other.round ? Math.hypot(Math.max(0, x + other.width / 2), Math.max(0, y + other.height / 2)) - other.width / 2 : Math.max(x, y))
  }
  return gap > 0 ? 3 / gap : Infinity
}

const held = (role: FocusRole) => role === "live" || role === "main"

export function focusSchedule(items: readonly FocusItem[], occupied: readonly FocusBox[] = []): Reveal[] {
  const reserved = [...occupied, ...items.filter(item => held(item.role)).map(item => item.box)]
  const background = items.filter(item => !held(item.role))
  const boxes = background.map(item => item.box)
  return background.map(({ ref, role, box }) => {
    const span = Math.min(box.width, box.height)
    if (role === "anchor") {
      const full = Math.min(FOCUS_FULL_PX, 24 / span)
      return { ref, role, span, start: 0, detail: full / 6, full }
    }
    const size = (role === "package" ? 2 : 6) / span
    const crowded = size * Math.max(1, Math.sqrt(density(box, boxes, size) / edgeBudget))
    const clear = Math.max(clearance(box, reserved), role === "landmark" ? Math.min(crowded, 12 / span) : crowded)
    const start = role === "package" ? Math.min(size, latestStart) : Math.min(clear, latestStart)
    const detail = Math.max(start * fade, Math.min(10 / span, latestDetail))
    const full = Math.min(FOCUS_FULL_PX, Math.max(detail * fade, 15 / span))
    return { ref, role, span, start, detail, full }
  })
}

function ramp(value: number, start: number, end: number) {
  return Math.max(0, Math.min(1, Math.log(value / start) / Math.log(end / start)))
}

export function focusEmphasis({ role, span, start, detail, full }: Reveal, px: number): Emphasis {
  const settled = ramp(px, detail, full)
  if (role === "anchor") return { opacity: .65 + .35 * settled, cap: "full" }
  const size = span * px
  const landmark = role === "landmark" || role === "package"
  const contrast = .46 + (landmark ? .19 * ramp(size, 10, 10 * fade) : 0)
  const shown = ramp(px, start, start * fade)
  return {
    opacity: shown * (contrast + (1 - contrast) * settled),
    cap: size < 4 ? "silhouette" : px < full ? "simple" : "full",
  }
}

export function focusedTier(natural: Tier, emphasis?: Emphasis): Tier {
  return emphasis ? coarser(natural, emphasis.cap) : natural
}

export function neighbourFade(distancePx: number) {
  return .76 + .24 * Math.exp(-.5 * (distancePx / 64) ** 2)
}

const growth = 1.5

export function beaconLength(length: number, px: number, room: number, readablePx = 16) {
  const limit = Math.max(length, Math.min(length * growth, room))
  return Math.min(limit, Math.max(length, readablePx / px))
}
