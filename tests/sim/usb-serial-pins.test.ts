import { describe, expect, it } from "vitest"
import { blocksOf } from "@/schematic/printed-text"
import { getDef } from "@/schematic/registry"
import type { PartDef } from "@/schematic/types"
import { usbSerialPins } from "@/schematic/usb-connectors"

describe("a board's virtual serial port sits on the board either side of the USB that carries it, clear of the receptacle, its names outward", () => {
  it.each(["arduino-uno", "arduino-nano", "nucleo-f429zi"])("%s", (id) => {
    const def = getDef(id)!
    const usb = def.parts!.find((p): p is Extract<PartDef, { type: "usb" }> => p.type === "usb" && p.id === "USB")!
    const tx = def.pins.find((p) => p.id === "VCP-TX")!
    const rx = def.pins.find((p) => p.id === "VCP-RX")!
    const across = usb.side === "top" || usb.side === "bottom"
    const boards = blocksOf(def.body).filter((b) => b.fill === "board")
    const edge = across ? Math.min(...boards.map((b) => b.box.y)) : Math.min(...boards.map((b) => b.box.x))
    const want = usbSerialPins(usb, edge)
    expect({ x: tx.x, y: tx.y, labelAt: tx.labelAt }).toEqual(want.tx)
    expect({ x: rx.x, y: rx.y, labelAt: rx.labelAt }).toEqual(want.rx)
  })
})
