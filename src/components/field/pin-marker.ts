import { cn } from "@/lib/utils"
import { switchContacts } from "@/schematic/printed-text"
import type { ComponentDef, PinKind } from "@/schematic/types"

export const SWITCH_CONTACT_CELLS = 0.12
export const PIN_REACH_CELLS = 0.45
export const SWITCH_CONTACT_REACH_CELLS = 0.3
export const WIRE_NODE_REACH_CELLS = 0.22
const SAME_POINT_CELLS = 1e-3

const onSwitchContacts = new WeakMap<ComponentDef, ReadonlySet<string>>()

export function pinsOnSwitchContacts(def: ComponentDef): ReadonlySet<string> {
  const cached = onSwitchContacts.get(def)
  if (cached) return cached
  const contacts = def.parts.flatMap((part) => (part.type === "switch" ? switchContacts(part).slice(0, part.throws ? 3 : 2) : []))
  const found = new Set(def.pins.filter((pin) => contacts.some((c) => Math.hypot(c.x - pin.x, c.y - pin.y) < SAME_POINT_CELLS)).map((pin) => pin.id))
  onSwitchContacts.set(def, found)
  return found
}

const PIN_FILL: Record<PinKind, string> = {
  power: "fill-(--pin-power)",
  gnd: "fill-(--pin-ground)",
  analog: "fill-(--pin-analog)",
  digital: "fill-background",
  node: "fill-background",
  nc: "fill-background",
}

export const PIN_MARK = { ...PIN_FILL, digital: "fill-foreground/70", node: "fill-foreground/70", nc: "fill-(--pin-nc)" }
export const PIN_MARK_CELLS = 0.16
export const NC_STROKE_PX = 1.5

export function ncCross(x: number, y: number, grid: number) {
  const d = grid * 0.1
  return `M${x-d} ${y-d}L${x+d} ${y+d}M${x-d} ${y+d}L${x+d} ${y-d}`
}

export const SOON_STROKE_PX = 1.25

export function soonHands(x: number, y: number, grid: number) {
  return `M${x} ${y - grid * 0.12}V${y}L${x + grid * 0.09} ${y + grid * 0.05}`
}

const hasPhysicalContacts = (def: ComponentDef | undefined) => !!(def?.pinsAreSockets || def?.ic || def?.assembly)

export const isWireNode = (def: ComponentDef | undefined, kind: PinKind) => kind === "node" && def?.id === "junction"

export const hollowMarkerHidden = (def: ComponentDef | undefined, kind: PinKind, connected: boolean, contact: boolean) =>
  (connected || contact) && kind !== "nc" && kind !== "node" && !hasPhysicalContacts(def)

export type PinMarker = { radiusCells: number; fill?: string; stroke?: string; className: string; strokeWidth: number }

export function pinMarker(def: ComponentDef | undefined, kind: PinKind, live: boolean, touching: boolean, color: string | undefined): PinMarker | null {
  if (hollowMarkerHidden(def, kind, live, touching)) return null
  const contact = touching && hasPhysicalContacts(def)
  const solid = (contact || isWireNode(def, kind)) && kind !== "nc"
  const filled = !!color && solid
  return {
    radiusCells: contact ? 0.26 : kind === "nc" ? 0.24 : 0.2,
    fill: filled ? color : undefined,
    stroke: color,
    className: cn(
      "transition-[r] group-hover/pin:stroke-primary",
      !color && "stroke-foreground/60",
      !color && (live || touching) && !contact && "stroke-primary",
      !filled && (solid ? "fill-foreground" : PIN_FILL[kind]),
    ),
    strokeWidth: live || touching ? 2 : 1,
  }
}
