import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { UsbConnector } from "@/components/field/UsbConnector"
import { getDef } from "@/schematic/registry"
import type { PartDef } from "@/schematic/types"
import { USB_KINDS, usbGeometry } from "@/schematic/usb-connectors"
import { partOnField } from "../lib/on-field"

const board = getDef("olimex-stm32-h405")!

describe("the H405's USB cable on the field", () => {
  const usb = board.parts.find((p): p is Extract<PartDef, { type: "usb" }> => p.type === "usb")!
  const draw = (on: boolean) => partOnField(usb.id, { object: { id: "U1", def: board.id, x: 0, y: 0 }, scale: 1, parts: { [`U1:${usb.id}`]: { on } } })
  const connector = (side: typeof usb.side) =>
    renderToStaticMarkup(React.createElement(UsbConnector, { part: { ...usb, side }, g: (cells) => cells * 24, value: true, name: usb.label, textScale: 1, partText: () => undefined, onChange: () => {} }))

  it("draws a USB 2.0 Type-B plug (Fig. 6-10) seated 8.88 mm in, 2.87 mm of its shell showing", () => {
    expect.soft(usb.connector).toBe("usb-b")
    const plug = USB_KINDS["usb-b"].plug!
    expect.soft(plug.length - plug.stop, "shell showing").toBeCloseTo(2.87, 2)
    expect.soft(plug.cord, "cable, 28/24 AWG nominal (Table 6-5)").toBeCloseTo(4.57, 2)
    const html = draw(true)
    expect.soft(html.includes('data-usb="usb-b"')).toBe(true)
    expect.soft(html.includes(`translateX(${usbGeometry(usb).seated}px)`), "seated at the stop").toBe(true)
    expect.soft(/fill-neutral|stroke-neutral/.test(html), "tokens, not Tailwind colours").toBe(false)
  })

  it("turns the connector with the side the cable leaves from", () => {
    for (const [side, turn] of [["left", 0], ["right", 180], ["top", 90], ["bottom", -90]] as const) {
      const rotation = /rotate\((-?\d+)\)/.exec(connector(side))?.[1]
      expect.soft(Number(rotation), side).toBe(turn)
    }
  })

  it("prints its label once, plugged or not, and pulls the plug out when unplugged", () => {
    for (const on of [true, false]) expect.soft(draw(on).split(`>${usb.label}<`).length - 1, `${on}`).toBe(1)
    expect.soft(draw(false).includes('data-plugged="false"')).toBe(true)
  })
})
