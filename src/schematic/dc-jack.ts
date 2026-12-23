import type { DcConnectorKind, ModelElement, NodeRef, PartDef, PartState, Point, PropField, Side } from "./types"

export type DcPart = Extract<PartDef, { type: "dc" }>

export type DcKind = { name: string; od: number; id: number; length: number; socket: { w: number; d: number }; scale: number }

export const DC_KINDS: Record<DcConnectorKind, DcKind> = {
  dc5521: { name: "5.5 × 2.1 mm", od: 5.5, id: 2.1, length: 9.5, socket: { w: 9.0, d: 14.2 }, scale: 1 },
  dc5525: { name: "5.5 × 2.5 mm", od: 5.5, id: 2.5, length: 9.5, socket: { w: 9.0, d: 14.2 }, scale: 1 },
  dc35135: { name: "3.5 × 1.35 mm", od: 3.5, id: 1.35, length: 9.5, socket: { w: 6.35, d: 10.2 }, scale: 0.76 },
}

export const DC_BOOT = { length: 20.28, half: 4.55 }
export const DC_CABLE_MM = 3
export const DC_UNPLUGGED_GAP_MM = 1.5
export const DC_SEAT_MM = 0.6
const MM_PER_CELL = 2.54

export type DcGeometry = { kind: DcKind; w: number; d: number; mouth: number; reach: number; half: number }

export function dcGeometry(part: DcPart): DcGeometry {
  const kind = DC_KINDS[part.connector]
  const w = part.socket?.w ?? kind.socket.w
  const d = part.socket?.d ?? kind.socket.d
  const mouth = part.mouth ?? 0
  return { kind, w, d, mouth, reach: kind.length + (DC_BOOT.length + DC_CABLE_MM) * kind.scale, half: Math.max(DC_BOOT.half * kind.scale, w / 2) }
}

export const DC_TURN: Record<Side, number> = { left: 0, right: 180, top: 90, bottom: -90 }

export function dcToCells(part: DcPart, local: Point): Point {
  const x = local.x / MM_PER_CELL
  const y = local.y / MM_PER_CELL
  switch (part.side) {
    case "left":
      return { x: part.x + x, y: part.y + y }
    case "right":
      return { x: part.x - x, y: part.y - y }
    case "top":
      return { x: part.x - y, y: part.y + x }
    case "bottom":
      return { x: part.x + y, y: part.y - x }
  }
}

export function dcFootprint(part: DcPart): Point[] {
  const { d, mouth, reach, half } = dcGeometry(part)
  const back = -mouth + d
  const front = -mouth - reach - DC_UNPLUGGED_GAP_MM
  return [
    { x: front, y: -half },
    { x: back, y: -half },
    { x: back, y: half },
    { x: front, y: half },
  ].map((p) => dcToCells(part, p))
}

export function dcSocketOutline(part: DcPart): Point[] {
  const { w, d, mouth } = dcGeometry(part)
  return [
    { x: -mouth, y: -w / 2 },
    { x: -mouth + d, y: -w / 2 },
    { x: -mouth + d, y: w / 2 },
    { x: -mouth, y: w / 2 },
  ].map((p) => dcToCells(part, p))
}

export type DcSupplySpec = {
  id?: string
  label?: string
  side: Side
  connector: DcConnectorKind
  mouth?: number
  socket?: { w: number; d: number }
  centre: NodeRef
  sleeve: NodeRef
  volts: string
  initial?: PartState
}

type Supply = { model: ModelElement[]; defaults: Record<string, string>; fields: PropField[] }

export type DcSupply = Supply & { part: Omit<DcPart, "x" | "y"> }

export type DcJackSpec = DcSupplySpec & Point

export type DcJack = Supply & { part: DcPart }

export function dcSupply({ id = "DC", label = "DC jack", centre, sleeve, volts, initial = { on: false }, ...socket }: DcSupplySpec): DcSupply {
  const key = `${id.toLowerCase()}Volts`
  const node = `$${id.toLowerCase()}adapter`
  return {
    part: { type: "dc", id, label, initial, ...socket },
    model: [
      { kind: "V", plus: node, minus: sleeve, value: `{${key}}`, label: `${label} adapter` },
      { kind: "SW", a: node, b: centre, part: id, closed: "on", label: `${label} plug` },
    ],
    defaults: { [key]: volts },
    fields: [{ key, label: `${label} adapter`, type: "quantity", unit: "V" }],
  }
}

export function dcJack({ x, y, ...spec }: DcJackSpec): DcJack {
  const { part, ...supply } = dcSupply(spec)
  return { ...supply, part: { ...part, x, y } }
}
