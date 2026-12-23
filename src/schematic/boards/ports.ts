import { ribbonBounds } from "./ribbon-shape"
import { dcFootprint, dcGeometry } from "@/schematic/dc-jack"
import { orientOffset } from "@/schematic/geometry"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { ComponentDef, PartDef } from "@/schematic/types"
import { MM_PER_CELL as pitch, USB_TURN, usbFootprint, usbGeometry, usbToCells, USB_UNPLUGGED_GAP_MM } from "@/schematic/usb-connectors"
import { boardView, type BoardLayout } from "./layout"

type Port = Extract<PartDef, { type: "usb" | "dc" }>

export function centeredSocket(source: { parts: readonly { id: string; type: string }[] }, id: string): Port {
  const found = source.parts.find(d => d.id === id)
  if (found?.type !== "usb" && found?.type !== "dc") throw Error("Invalid port " + id)
  const port = { ...found, x: 0, y: 0 } as Port
  const { d, mouth } = port.type === "usb" ? usbGeometry(port) : dcGeometry(port)
  const turn = USB_TURN[port.side] * Math.PI / 180
  const offset = (mouth - d/2)/pitch
  return { ...port, x: Math.round(Math.cos(turn))*offset, y: Math.round(Math.sin(turn))*offset }
}

export function fitAssembly(layout: BoardLayout, source: ComponentDef, w: number, h: number, rotation: HeaderRotation = 0) {
  const points = layout.parts.flatMap(p => {
    if (p.kind === "TemporaryRibbon") return [{ x: p.x,y: p.y+ribbonBounds.bottom }]
    if (p.kind !== "UsbConnector" && p.kind !== "DcConnector") return []
    const port = centeredSocket(source,p.bind)
    const footprint = port.type === "usb" ? usbFootprint(port) : dcFootprint(port)
    if (port.type === "usb") {
      const { kind, mouth, reach } = usbGeometry(port)
      const stop = kind.plug?.stop ?? kind.sleeve!.stop
      footprint.push(usbToCells(port,{ x: -mouth-reach-stop-USB_UNPLUGGED_GAP_MM, y: 0 }))
    }
    return footprint.map(point => ({ x: p.x + point.x*pitch, y: p.y + point.y*pitch }))
  })
  const left = Math.min(0,...points.map(p => p.x)), top = Math.min(0,...points.map(p => p.y))
  const right = Math.max(layout.width,...points.map(p => p.x)), bottom = Math.max(layout.height,...points.map(p => p.y))
  const width = right-left, height = bottom-top
  const { scale } = boardView(rotation % 180 ? { width: height, height: width } : { width, height },w,h)
  const offset = orientOffset({ x: left+right-layout.width, y: top+bottom-layout.height },{ rotation, mirror: false })
  return { x: (w-(layout.width+offset.x)*scale)/2, y: (h-(layout.height+offset.y)*scale)/2, scale }
}
