import { USB_KINDS } from "@/schematic/usb-connectors"
import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { cableControls, usbExamples } from "./connector-examples"
import { UsbConnectorPreview } from "./ConnectorPreview"

const meta = preview.meta({
  title: "Field/Connectors/UsbConnector",
  component: UsbConnectorPreview,
  render: args => <UsbConnectorPreview key={String(args.initial)} {...args} />,
  args: { connector: "usb-c", side: "left", zoom: 100, initial: true, serial: false, label: "USB-C", showLabel: true },
  argTypes: {
    connector: { name: "Connector", options: Object.keys(USB_KINDS), control: "select", description: "Use matching dimensions for the socket and plug." },
    ...cableControls,
    showLabel: { name: "Show label", control: "boolean", description: "Hide the name without losing its text." },
    label: { name: "Label", control: "text", if: { arg: "showLabel" }, description: "Print a name beside the socket." },
    parts: { table: { disable: true } },
    initial: { name: "Plugged in at start", control: "boolean", description: "Change the starting state and reset the cable." },
    serial: { name: "Serial pins", control: "boolean", description: "Shows the TX and RX pins on the board." },
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvasElement, userEvent }) => {
    if (!globals.exercise) return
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
