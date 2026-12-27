import { partKey, type ComponentDef, type PartDef, type PartState, type Point, type Side } from "./types"
import { MM_PER_CELL, USB_TURN } from "./usb-connectors"

// Contact numbers are one-based. Six-position telephone connectors populate
// the centre pair first, then the two outer pairs (see docs/ethernet-connector.md).
const network = { standard: "RJ45", positions: 8, pins: [1, 2, 3, 4, 5, 6, 7, 8], plugWidth: 11.44 } as const
const telephone = { positions: 6, plugWidth: 9.65, width: 14.2, depth: 15, lights: false } as const
// Width runs along the board edge. The two RJ45 estimates follow docs/soon.md.
export const ethernetSockets = {
  Shielded: { ...network, width: 16.3, depth: 15.4, lights: true },
  Plastic: { ...network, width: 14.6, depth: 20.2, lights: false },
  RJ11: { ...telephone, standard: "RJ11", pins: [3, 4] },
  RJ14: { ...telephone, standard: "RJ14", pins: [2, 3, 4, 5] },
  RJ25: { ...telephone, standard: "RJ25", pins: [1, 2, 3, 4, 5, 6] },
} as const
export type EthernetSocket = keyof typeof ethernetSockets
export function contactLayout(connector: EthernetSocket) {
  const { positions, pins } = ethernetSockets[connector]
  return positions + "P" + pins.length + "C"
}
export const plugTravel = { free: -2.3, seated: 11.6 }
export const cableEnd = -34
export const previewCell = 42

export function ethernetFrame(connector: EthernetSocket, side: Side, zoom: number) {
  const { width, depth } = ethernetSockets[connector]
  const cell = previewCell * zoom / 100
  const scale = cell / MM_PER_CELL
  const vertical = side === "top" || side === "bottom"
  const inset = Math.max(1, 2 / scale)
  const length = depth - cableEnd
  const w = (vertical ? width : length) + 2 * inset
  const h = (vertical ? length : width) + 2 * inset
  const origin = side === "left" || side === "top" ? -cableEnd : depth
  return {
    cell,
    svg: { width: w * scale, height: h * scale, viewBox: "0 0 " + w + " " + h },
    x: vertical ? w / 2 : origin + inset,
    y: vertical ? origin + inset : h / 2,
  }
}

export type EthernetPart = Extract<PartDef, { type: "ethernet" }>
/** The socket and the room its cable takes in front of the mouth, in cells. */
export function ethernetFootprint(part: EthernetPart): Point[] {
  const { width, depth } = ethernetSockets[part.connector]
  const turn = USB_TURN[part.side] * Math.PI / 180
  const [cos, sin] = [Math.round(Math.cos(turn)), Math.round(Math.sin(turn))]
  return [cableEnd, depth].flatMap(x => [-width / 2, width / 2].map(y => ({
    x: part.x + (x * cos - y * sin) / MM_PER_CELL,
    y: part.y + (x * sin + y * cos) / MM_PER_CELL,
  })))
}

/** The parts as the field draws them: a socket is plugged when the network has a cable to its board. */
export function withCables(parts: Record<string, PartState>, objects: readonly { id: string; def: string }[], cabled: readonly string[], defOf: (id: string) => ComponentDef | undefined): Record<string, PartState> {
  if (!cabled.length) return parts
  const plugged = new Set(cabled)
  const sockets = objects.flatMap(o => {
    const socket = plugged.has(o.id) ? defOf(o.def)?.ethernet : undefined
    return socket ? [[partKey(o.id, socket.part), { on: true }] as const] : []
  })
  return sockets.length ? { ...parts, ...Object.fromEntries(sockets) } : parts
}
