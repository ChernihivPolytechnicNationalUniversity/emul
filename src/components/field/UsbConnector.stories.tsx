import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { usbExamples } from "./connector-examples"
import { UsbConnectorPreview } from "./ConnectorPreview"

const meta = preview.meta({
  title: "Field/UsbConnector",
  component: UsbConnectorPreview,
  args: { parts: usbExamples.usbC, initial: true },
  argTypes: {
    parts: { description: "Positions are in grid cells." },
    initial: { description: "Starts with the cable plugged in when enabled." },
    serial: { description: "Shows the TX and RX pins on the board." },
  },
})

export const UsbC = meta.story({
  play: async ({ canvasElement, userEvent }) => {
    const usb = canvasElement.querySelector<SVGGElement>("[data-usb]")!
    await expect(usb.dataset.plugged).toBe("true")
    await userEvent.click(usb)
    await expect(usb.dataset.plugged).toBe("false")
  },
})

export const Unplugged = meta.story({ args: { initial: false } })

export const AllKinds = meta.story({
  args: { parts: usbExamples.allKinds },
})

export const FourSides = meta.story({
  args: { parts: usbExamples.fourSides },
})

export const LongLabel = meta.story({
  args: { parts: usbExamples.longLabel },
})

export const SerialPort = meta.story({
  args: {
    serial: true,
    parts: usbExamples.serialPort,
  },
  play: async ({ canvasElement }) => {
    const usb = [...canvasElement.querySelectorAll<SVGGElement>("[data-usb]")]
    const pins = [...canvasElement.querySelectorAll<SVGCircleElement>("[data-serial]")]
    await expect(pins).toHaveLength(usb.length * 2)
    for (const pin of pins) {
      const a = pin.getBoundingClientRect()
      for (const u of usb) {
        const socket = u.querySelector("g[transform] > g:last-child")!.getBoundingClientRect()
        const overlaps = a.left < socket.right && a.right > socket.left && a.top < socket.bottom && a.bottom > socket.top
        await expect(overlaps).toBe(false)
      }
    }
  },
})
