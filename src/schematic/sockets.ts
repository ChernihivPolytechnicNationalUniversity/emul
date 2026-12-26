import type { ComponentDef, PinDef, Point, Side } from "./types"

export const OUTWARD: Record<Side, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }

const cellKey = (x: number, y: number) => `${x},${y}`

export function pinAhead(def: ComponentDef): (pin: PinDef) => PinDef | undefined {
  const at = new Map(def.pins.map((p) => [cellKey(p.x, p.y), p]))
  return (p) => at.get(cellKey(p.x + OUTWARD[p.side].x, p.y + OUTWARD[p.side].y))
}

const socketsByDef = new WeakMap<ComponentDef, ReadonlySet<string>>()

export function socketsOf(def: ComponentDef): ReadonlySet<string> {
  const known = socketsByDef.get(def)
  if (known) return known
  const sockets = new Set<string>()
  if (def.pinsAreSockets) for (const p of def.pins) sockets.add(p.id)
  else {
    const ahead = pinAhead(def)
    for (const inner of def.pins) {
      const outer = inner.connector === undefined ? undefined : ahead(inner)
      if (!outer || outer.connector !== inner.connector || outer.side !== inner.side) continue
      sockets.add(inner.id)
      sockets.add(outer.id)
    }
  }
  socketsByDef.set(def, sockets)
  return sockets
}
