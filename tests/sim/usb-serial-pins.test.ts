import { describe, expect, it } from "vitest"
import { getDef } from "@/schematic/registry"
import type { PartDef, Side } from "@/schematic/types"
import { MM_PER_CELL, usbGeometry } from "@/schematic/usb-connectors"

const CLEARANCE = 0.3
const across = (side: Side) => side === "top" || side === "bottom"

describe("a board's virtual serial port sits on the board either side of the USB that carries it, clear of the receptacle, its names outward", () => {
  it.each(["arduino-uno", "arduino-nano", "nucleo-f429zi", "nucleo-l476rg"])("%s", (id) => {
    const def = getDef(id)!
    const usb = def.parts!.find((p): p is Extract<PartDef, { type: "usb" }> => p.type === "usb" && p.id === "USB")!
    const { w, cableHalf } = usbGeometry(usb)
    const level = across(usb.side)
    const [tx, rx] = ["VCP-TX", "VCP-RX"].map((name) => {
      const pin = def.pins.find((p) => p.id === name)!
      const inward = { left: pin.x, top: pin.y, right: def.width - pin.x, bottom: def.height - pin.y }[usb.side]
      return { ...pin, off: level ? pin.x - usb.x : pin.y - usb.y, inward }
    })
    expect(tx.off, "TX before the USB, RX after it").toBeLessThan(0)
    expect(rx.off).toBeCloseTo(-tx.off, 6)
    expect(rx.off, "clear of the receptacle and of the plug in it").toBeGreaterThanOrEqual(Math.max(w / 2 / MM_PER_CELL + CLEARANCE, cableHalf / MM_PER_CELL))
    for (const pin of [tx, rx]) {
      expect(Number.isInteger(pin.x) && Number.isInteger(pin.y), `${pin.id} on whole cells`).toBe(true)
      expect(pin.inward, `${pin.id} on the board, in its first cell`).toBeGreaterThanOrEqual(0)
      expect(pin.inward).toBeLessThanOrEqual(1)
    }
    const towardsUsb: Record<"tx" | "rx", Side> = level ? { tx: "right", rx: "left" } : { tx: "bottom", rx: "top" }
    expect(tx.labelAt, "TX's name away from the USB").not.toBe(towardsUsb.tx)
    expect(rx.labelAt, "RX's name away from the USB").not.toBe(towardsUsb.rx)
    expect([tx.labelAt, rx.labelAt], "no name where the wire leaves the board").not.toContain(usb.side)
  })
})
