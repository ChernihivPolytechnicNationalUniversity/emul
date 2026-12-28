import { dcGeometry } from "@/schematic/dc-jack"
import { ethernetSockets } from "@/schematic/ethernet-connector"
import type { PartDef } from "@/schematic/types"
import { MM_PER_CELL as pitch, USB_TURN, usbGeometry } from "@/schematic/usb-connectors"

type Port = Extract<PartDef, { type: "usb" | "dc" | "ethernet" }>

export function portSize(port: Port): { w: number; d: number; mouth: number } {
  if (port.type === "usb") return usbGeometry(port)
  if (port.type === "dc") return dcGeometry(port)
  const { width, depth } = ethernetSockets[port.connector]
  return { w: width, d: depth, mouth: 0 }
}

export function centeredSocket(source: { parts: readonly { id: string; type: string }[] }, id: string): Port {
  const found = source.parts.find(d => d.id === id)
  if (found?.type !== "usb" && found?.type !== "dc" && found?.type !== "ethernet") throw Error("Invalid port " + id)
  const port = { ...found, x: 0, y: 0 } as Port
  const { d, mouth } = portSize(port)
  const turn = USB_TURN[port.side] * Math.PI / 180
  const offset = (mouth - d/2)/pitch
  return { ...port, x: Math.round(Math.cos(turn))*offset, y: Math.round(Math.sin(turn))*offset }
}
