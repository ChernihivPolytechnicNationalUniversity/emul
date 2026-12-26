import { DC_KINDS, type DcPart, dcJack } from "@/schematic/dc-jack"
import type { DcConnectorKind, PartDef, Side, UsbConnectorKind } from "@/schematic/types"
import { USB_KINDS } from "@/schematic/usb-connectors"

export type UsbPart = Extract<PartDef, { type: "usb" }>

const sides: Side[] = ["left", "right", "top", "bottom"]
const usbKinds = Object.keys(USB_KINDS) as UsbConnectorKind[]
const dcKinds = Object.keys(DC_KINDS) as DcConnectorKind[]

function offset(side: Side, distance: number): [number, number] {
  return [side === "left" ? -distance : side === "right" ? distance : 0, side === "top" ? -distance : side === "bottom" ? distance : 0]
}

export function usb(connector: UsbConnectorKind, side: Side, label: string, x = 0, y = 0): UsbPart {
  return { type: "usb", id: `${connector}-${side}-${x}-${y}`, label, connector, side, x, y }
}

export function dc(connector: DcConnectorKind, side: Side, x = 0, y = 0): DcPart {
  return dcJack({ id: `${connector}-${side}-${x}-${y}`, label: DC_KINDS[connector].name, connector, side, x, y, centre: "VIN", sleeve: "GND", volts: "9 V" }).part
}

export const usbExamples = {
  usbC: [usb("usb-c", "left", "USB-C")],
  allKinds: usbKinds.map((kind, i) => usb(kind, "left", USB_KINDS[kind].name, 0, i * 7)),
  fourSides: sides.map(side => usb("micro-b", side, "CN1 USB", ...offset(side, 3))),
  longLabel: [usb("micro-ab", "bottom", "Core746I USB OTG")],
  serialPort: [
    usb("usb-b", "left", "USB-B", -11, 0),
    usb("mini-b", "right", "Mini-USB", 11, 0),
    usb("micro-b", "top", "CN1 USB", 0, -11),
    usb("usb-c", "bottom", "USB-C", 0, 11),
  ],
}

export const dcExamples = {
  dc5521: [dc("dc5521", "left")],
  allKinds: dcKinds.map((kind, i) => dc(kind, "left", 0, i * 5)),
  fourSides: sides.map(side => dc("dc35135", side, ...offset(side, 12))),
}

export const cableControls = {
  side: { name: "Board edge", control: "inline-radio", options: ["left", "right", "top", "bottom"], description: "Point the mouth outwards on the selected edge." },
  zoom: { name: "Field zoom (%)", control: { type: "range", min: 10, max: 200, step: 1 }, description: "Resize the socket and the cable together." },
} as const
