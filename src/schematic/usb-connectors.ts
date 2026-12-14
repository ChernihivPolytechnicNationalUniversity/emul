import type { BodyShape, PartDef, PinDef, Point, Side, UsbConnectorKind } from "./types"

type UsbPart = Extract<PartDef, { type: "usb" }>

export type CablePlug = { blade: number; length: number; stop: number; grip: { w: number; l: number }; cord: number }
export type CableSocket = { stop: number; collar: { w: number; l: number }; grip: { w: number; l: number }; cord: number }

export type UsbKind = {
  name: string
  socket: { w: number; d: number }
  ticks: number
  plug?: CablePlug
  sleeve?: CableSocket
}

export const USB_KINDS: Record<UsbConnectorKind, UsbKind> = {
  "usb-c": { name: "USB-C", socket: { w: 8.94, d: 7.35 }, ticks: 12, plug: { blade: 8.25, length: 6.65, stop: 4.8, grip: { w: 10.8, l: 12.6 }, cord: 3.2 } },
  "usb-b": { name: "USB-B", socket: { w: 12.04, d: 16.5 }, ticks: 0, plug: { blade: 8.0, length: 11.75, stop: 8.88, grip: { w: 10.1, l: 16.0 }, cord: 4.57 } },
  "mini-b": { name: "Mini-B", socket: { w: 7.7, d: 9.2 }, ticks: 5, plug: { blade: 6.8, length: 6.8, stop: 5.5, grip: { w: 9.2, l: 10.7 }, cord: 3.0 } },
  "micro-b": { name: "Micro-B", socket: { w: 7.4, d: 5.55 }, ticks: 5, plug: { blade: 6.85, length: 5.4, stop: 4.1, grip: { w: 8.2, l: 9.6 }, cord: 3.0 } },
  "micro-ab": { name: "Micro-AB", socket: { w: 7.4, d: 5.5 }, ticks: 5, plug: { blade: 6.85, length: 5.4, stop: 4.1, grip: { w: 8.2, l: 9.6 }, cord: 3.0 } },
  "usb-a-plug": { name: "USB-A", socket: { w: 12.0, d: 17.0 }, ticks: 0, sleeve: { stop: 8.88, collar: { w: 13.1, l: 1.2 }, grip: { w: 14.0, l: 16.3 }, cord: 4.57 } },
}

export const USB_UNPLUGGED_GAP_MM = 1.5
export const USB_CABLE_MM = 3
export const USB_NECK_MM = 3.66
export const USB_LABEL_CELLS = 0.3
export const MM_PER_CELL = 2.54

export type UsbGeometry = {
  kind: UsbKind
  w: number
  d: number
  mouth: number
  seated: number
  reach: number
  cableHalf: number
}

export function usbGeometry(part: UsbPart): UsbGeometry {
  const kind = USB_KINDS[part.connector]
  const w = kind.socket.w
  const d = kind.sleeve ? (part.reach ?? kind.socket.d) : kind.socket.d
  const mouth = part.mouth ?? 0
  if (kind.sleeve) {
    const s = kind.sleeve
    const seated = s.stop - mouth
    return { kind, w, d, mouth, seated, reach: s.collar.l + s.grip.l + USB_NECK_MM + USB_CABLE_MM - s.stop, cableHalf: Math.max(s.grip.w, w) / 2 }
  }
  const p = kind.plug!
  const seated = p.stop - mouth
  return { kind, w, d, mouth, seated, reach: p.length + p.grip.l + USB_NECK_MM + USB_CABLE_MM - p.stop, cableHalf: Math.max(p.grip.w, w) / 2 }
}

export const USB_TURN: Record<Side, number> = { left: 0, right: 180, top: 90, bottom: -90 }

export function usbToCells(part: UsbPart, local: Point): Point {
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

export function usbLabelAt(part: UsbPart, length: number, height: number): { at: Point; inside: boolean } {
  const { kind, w, d, mouth, cableHalf } = usbGeometry(part)
  const across = part.side === "top" || part.side === "bottom"
  const from = kind.sleeve ? kind.sleeve.stop - mouth : -mouth + 0.69
  const room = across ? w - 1.8 : -mouth + d - from - 0.7
  const inside = length + 0.64 <= room && height + 0.64 <= (across ? -mouth + d - from : w)
  const windows = -mouth + d * 0.62 - 0.3
  const centre = across && !kind.sleeve && windows - from >= height + 0.3 ? (from + windows) / 2 : (from - mouth + d) / 2
  if (inside) return { at: usbToCells(part, { x: centre, y: 0 }), inside }
  const grip = kind.plug ? kind.plug.length - kind.plug.stop + kind.plug.grip.l / 2 : kind.sleeve!.collar.l + kind.sleeve!.grip.l / 2 - kind.sleeve!.stop
  const aside = cableHalf + (across ? length : height) / 2 + 0.5
  return { at: usbToCells(part, { x: -mouth - grip, y: aside }), inside }
}

export function usbFootprint(part: UsbPart): Point[] {
  const { w, d, mouth, reach, cableHalf } = usbGeometry(part)
  const back = -mouth + d
  const front = -mouth - reach - USB_UNPLUGGED_GAP_MM
  return [
    { x: front, y: -cableHalf },
    { x: back, y: -cableHalf },
    { x: back, y: cableHalf },
    { x: front, y: cableHalf },
    { x: back, y: -w / 2 },
    { x: back, y: w / 2 },
  ].map((p) => usbToCells(part, p))
}

type SerialPin = Point & { labelAt: Side }

export function usbSerialPins(part: UsbPart, edge: number): { tx: SerialPin; rx: SerialPin } {
  const off = Math.ceil(usbGeometry(part).w / 2 / MM_PER_CELL + 0.3)
  const inward = part.side === "left" || part.side === "top" ? 1 : -1
  const line = inward > 0 ? Math.ceil(edge - 1e-6) : Math.floor(edge + 1e-6)
  if (part.side === "left" || part.side === "right") return { tx: { x: line, y: part.y - off, labelAt: "top" }, rx: { x: line, y: part.y + off, labelAt: "bottom" } }
  return { tx: { x: part.x - off, y: line, labelAt: "left" }, rx: { x: part.x + off, y: line, labelAt: "right" } }
}

type SerialMeta = Omit<PinDef, "id" | "label" | "x" | "y" | "side" | "labelAt" | "printed">

export type UsbPortSpec = UsbPart & { serial?: { edge: number; tx: SerialMeta; rx: SerialMeta } }

const SERIAL_LABEL_CELLS = 0.4
const SERIAL_LABEL_GAP_CELLS = 0.55

export function usbPort({ serial, ...part }: UsbPortSpec): { part: UsbPart; pins: PinDef[]; body: BodyShape[] } {
  if (!serial) return { part, pins: [], body: [] }
  const at = usbSerialPins(part, serial.edge)
  const pins: PinDef[] = (["tx", "rx"] as const).map((k) => ({ ...serial[k], id: `VCP-${k.toUpperCase()}`, label: k.toUpperCase(), x: at[k].x, y: at[k].y, side: part.side, labelAt: at[k].labelAt, printed: true }))
  const body: BodyShape[] = (["tx", "rx"] as const).map((k) => {
    const { x, y, labelAt } = at[k]
    const dx = labelAt === "left" ? -SERIAL_LABEL_GAP_CELLS : labelAt === "right" ? SERIAL_LABEL_GAP_CELLS : 0
    const dy = labelAt === "top" ? -SERIAL_LABEL_GAP_CELLS - 0.15 : labelAt === "bottom" ? SERIAL_LABEL_GAP_CELLS + 0.15 : 0
    return { type: "text", x: x + dx, y: y + dy, text: k.toUpperCase(), size: SERIAL_LABEL_CELLS, mono: true, printed: true, ...(labelAt === "left" ? { anchor: "end" as const } : labelAt === "right" ? { anchor: "start" as const } : {}) }
  })
  return { part, pins, body }
}
