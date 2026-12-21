import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { usbExamples } from "./connector-examples"
import { UsbConnectorPreview } from "./ConnectorPreview"

const meta = preview.meta({
  title: "Field/Connectors/UsbConnector",
  component: UsbConnectorPreview,
  render: args => <UsbConnectorPreview key={String(args.initial)} {...args} />,
  args: { parts: usbExamples.usbC, initial: true, serial: false },
  argTypes: {
    parts: { table: { disable: true } },
    initial: { name: "Plugged in at start", control: "boolean", description: "Change the starting state and reset the cable." },
    serial: { name: "Serial pins", control: "boolean", description: "Shows the TX and RX pins on the board." },
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement, userEvent }) => {
    const usb = canvasElement.querySelector<SVGGElement>("[data-usb]")!
    await expect(usb.dataset.plugged).toBe("true")
    await userEvent.click(usb)
    await expect(usb.dataset.plugged).toBe("false")
  },
})

export const Unplugged = meta.story({ args: { initial: false } })

export const AllKinds = meta.story({
  name: "Connector types",
  args: { parts: usbExamples.allKinds },
})

export const FourSides = meta.story({
  name: "Board edges",
  args: { parts: usbExamples.fourSides },
})

export const LongLabel = meta.story({
  name: "Long label",
  args: { parts: usbExamples.longLabel },
})

export const SerialPort = meta.story({
  name: "Serial port",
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
