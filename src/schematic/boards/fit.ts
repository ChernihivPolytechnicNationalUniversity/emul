import { dcFootprint } from "@/schematic/dc-jack"
import { ethernetFootprint } from "@/schematic/ethernet-connector"
import { framePoint, GRID, type Orientation } from "@/schematic/geometry"
import type { OrientedBox } from "@/schematic/oriented-box"
import { rotatedSize } from "@/schematic/part-label"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { ComponentDef } from "@/schematic/types"
import { MM_PER_CELL as pitch, usbFootprint, usbGeometry, usbToCells, USB_UNPLUGGED_GAP_MM } from "@/schematic/usb-connectors"
import { partBoxes } from "./focus"
import { frameOrigin, populatedLayout, type BoardLayout } from "./layout"
import { centeredSocket } from "./ports"
import { ribbonBounds } from "./ribbon-shape"

function cornersOf(box: OrientedBox) {
  const { width, height } = rotatedSize(box.width,box.height,box.angle)
  return [{ x: box.x-width/2, y: box.y-height/2 }, { x: box.x+width/2, y: box.y+height/2 }]
}

function assemblyBounds(layout: BoardLayout, source: ComponentDef) {
  const points = populatedLayout(layout,source.id).parts.flatMap(p => {
    if (p.kind === "TemporaryRibbon") return [{ x: p.x,y: p.y+ribbonBounds.bottom }]
    if (p.kind !== "UsbConnector" && p.kind !== "DcConnector" && p.kind !== "EthernetConnector") return partBoxes(p,source).flatMap(cornersOf)
    const port = centeredSocket(source,p.bind)
    const footprint = port.type === "usb" ? usbFootprint(port) : port.type === "dc" ? dcFootprint(port) : ethernetFootprint(port)
    if (port.type === "usb") {
      const { kind, mouth, reach } = usbGeometry(port)
      const stop = kind.plug?.stop ?? kind.sleeve!.stop
      footprint.push(usbToCells(port,{ x: -mouth-reach-stop-USB_UNPLUGGED_GAP_MM, y: 0 }))
    }
    return footprint.map(point => ({ x: p.x + point.x*pitch, y: p.y + point.y*pitch }))
  })
  const left = Math.min(0,...points.map(p => p.x)), top = Math.min(0,...points.map(p => p.y))
  const right = Math.max(layout.width,...points.map(p => p.x)), bottom = Math.max(layout.height,...points.map(p => p.y))
  return { left,top,right,bottom }
}

export function assemblyRect(layout: BoardLayout, source: ComponentDef, orientation: Orientation, grid: number) {
  const { left,top,right,bottom } = assemblyBounds(layout,source)
  const origin = frameOrigin(layout)
  const corner = (x: number,y: number) => framePoint(source,orientation,{ x: (x-origin.x)/pitch, y: (y-origin.y)/pitch })
  const a = corner(left,top), b = corner(right,bottom)
  return { x: Math.min(a.x,b.x)*grid, y: Math.min(a.y,b.y)*grid, w: Math.abs(a.x-b.x)*grid, h: Math.abs(a.y-b.y)*grid }
}

export function fitAssembly(layout: BoardLayout, source: ComponentDef, w: number, h: number, rotation: HeaderRotation = 0) {
  const box = assemblyRect(layout,source,{ rotation,mirror: false },GRID)
  const margin = 3 * GRID / pitch
  const scale = Math.min(w / (box.w + 2*margin), h / (box.h + 2*margin), 2)
  return { x: w/2 - (box.x + box.w/2)*scale, y: h/2 - (box.y + box.h/2)*scale, scale }
}
