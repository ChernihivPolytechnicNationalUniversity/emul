import type { SoonShape } from "@/schematic/soon"
import type { ComponentDef } from "@/schematic/types"
import type { BoardLayout, Placement } from "./layout"
import type { Reading } from "./controls"

const swapped = { left: "right", right: "left", top: "top", bottom: "bottom" } as const
const opposite = (angle: number | undefined) => angle ? 360-angle : angle
const symmetric = new Set<Placement["kind"]>(["RadioModule","PrintedAntenna","PinHeader","TemporaryRibbon","Pin","Joystick","PushButton","SmdLed","ZeroOhmLink","UsbConnector","DcConnector","EthernetConnector","UltrasonicTransducer","GasSensor","Trimmer","PushEncoder","DisplayPanel","FfcTail","SealedProbe","Membrane","MembraneKey"])

function mirrorLabel<T extends { side?: keyof typeof swapped; offset?: number; angle?: number }>(label: T): T {
  const side = label.side ?? "bottom"
  const turned = { ...label,side: swapped[side] }
  if (label.angle) turned.angle = opposite(label.angle)
  if (label.offset && (side === "top" || side === "bottom")) turned.offset = -label.offset
  return turned
}

function mirrorPart(p: Placement, width: number): Placement {
  const moved = { ...p,x: width-p.x,angle: opposite(p.angle) }
  if ("label" in moved && moved.label) moved.label = mirrorLabel(moved.label)
  if (moved.kind === "Pin" && moved.labelSide) moved.labelSide = moved.labelSide === "Left" ? "Right" : "Left"
  return symmetric.has(p.kind) ? moved : { ...moved,mirror: !("mirror" in p && p.mirror) } as Placement
}

export function mirrorLayout(layout: BoardLayout, daughterWidth: number): BoardLayout {
  const { width, daughter } = layout
  return {
    ...layout,
    frame: layout.frame && { ...layout.frame,x: width-layout.frame.x-layout.frame.width },
    mounts: layout.mounts?.map(([x,y]) => [width-x,y]),
    parts: layout.parts.map(p => mirrorPart(p,width)),
    soon: layout.soon.map(area => ({ ...area,x: width-area.x,angle: opposite(area.angle) })),
    daughter: daughter && { ...daughter,x: width-daughter.x-daughterWidth },
  }
}

export function faceOffset({ width,frame }: BoardLayout, mirror = false) {
  if (!frame) return { x: 0,y: 0 }
  return { x: mirror ? frame.x+frame.width-width : -frame.x,y: -frame.y }
}

export const mirrorShapes = (shapes: readonly SoonShape[] | undefined) => shapes?.map(shape => ({ ...shape,x1: 100-shape.x1,x2: 100-shape.x2 }))

export function mirrorSource(source: ComponentDef): ComponentDef {
  return {
    ...source,
    pins: source.pins.map(pin => pin.labelAt ? { ...pin,labelAt: swapped[pin.labelAt] } : pin),
    parts: source.parts.map(part => part.type === "usb" || part.type === "dc" || part.type === "ethernet" ? { ...part,side: swapped[part.side] } : part),
  }
}

export const mirrorReading = (reading: Reading): Reading => reading === "left" ? "right" : reading === "right" ? "left" : reading
