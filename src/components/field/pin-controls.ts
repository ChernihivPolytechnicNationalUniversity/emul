import { olimexStm32H405 } from "@/schematic/components/olimex-stm32-h405"
import type { PinKind } from "@/schematic/types"

export const titles = {
  digital: "Digital", analog: "Analog", power: "Power", gnd: "Ground", nc: "NC", node: "Node",
} satisfies Record<PinKind, string>
export const kinds = Object.keys(titles) as PinKind[]
export const jtag = olimexStm32H405.pins.filter(pin => pin.connector === "JTAG")
export const rtck = jtag.find(pin => pin.id === "JTAG-11")!
export const states = ["Free", "1 wire", "2 wires", "3 wires", "Contact"] as const
export const nodeLabels = { label: rtck.label, secondaryLabel: rtck.secondaryLabel }
