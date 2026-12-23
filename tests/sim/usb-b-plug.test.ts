import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Part } from "@/components/field/ComponentView"
import { getDef } from "@/schematic/registry"
import { USB_KINDS, usbGeometry } from "@/schematic/usb-connectors"

const board = getDef("olimex-stm32-h405")!

describe("the H405's USB cable as the field draws it: the A2 USB-B, a USB 2.0 Type-B plug (Fig. 6-10) at scale, clickable all along", () => {
  const PX_PER_CELL = 24
  const g = (cells: number) => cells * PX_PER_CELL
  const usb = board.parts.find((p): p is Extract<typeof p, { type: "usb" }> => p.type === "usb")!
  const draw = (part: typeof usb, on: boolean) =>
    renderToStaticMarkup(React.createElement(Part, { part, g, state: { on }, mirror: false, textScale: 1, partText: () => undefined, onChange: () => {} }))

  it("a USB-B receptacle with the Type-B plug seated 8.88 mm in, 2.87 mm of its 11.75 mm shell showing", () => {
    expect.soft(usb.connector).toBe("usb-b")
    const plug = USB_KINDS["usb-b"].plug!
    expect.soft(plug.length - plug.stop, "shell showing").toBeCloseTo(2.87, 2)
    expect.soft(plug.cord, "cable, 28/24 AWG nominal (Table 6-5)").toBeCloseTo(4.57, 2)
    const html = draw(usb, true)
    expect.soft(html.includes('data-usb="usb-b"')).toBe(true)
    expect.soft(html.includes(`translateX(${usbGeometry(usb).seated}px)`), "seated at the stop").toBe(true)
    expect.soft(/fill-neutral|stroke-neutral/.test(html), "tokens, not Tailwind colours").toBe(false)
  })

  it("turns the connector with the side the cable leaves from", () => {
    for (const [side, turn] of [["left", 0], ["right", 180], ["top", 90], ["bottom", -90]] as const) {
      const rotation = /rotate\((-?\d+)\)/.exec(draw({ ...usb, side }, true))?.[1]
      expect.soft(Number(rotation), side).toBe(turn)
    }
  })

  it("prints its label once, plugged or not, and pulls the plug out when unplugged", () => {
    for (const on of [true, false]) expect.soft(draw(usb, on).split(`>${usb.label}<`).length - 1, `${on}`).toBe(1)
    expect.soft(draw(usb, false).includes('data-plugged="false"')).toBe(true)
  })
})
