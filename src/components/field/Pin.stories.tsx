import { useArgs } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { WIRE_COLORS } from "@/schematic/wire-colors"
import preview from "../../../.storybook/preview"
import { PinPreview, PinConnections, PinElectricalRoles, PinLabels, PinDetail, PinModulePlacement, PinArduinoUno } from "./PinPreview"

const comparison = { controls: { disable: true } }

const meta = preview.meta({
  title: "Field/Contacts/Pin",
  component: PinPreview,
  parameters: { layout: "padded", controls: { include: ["Mount", "Label", "Secondary label", "Label side", "Wire colour", "Field zoom (%)"] } },
  args: { label: "", secondaryLabel: "", labelAt: "right", mount: "Socket", color: "Auto", zoom: 100 },
  argTypes: {
    label: { name: "Label", description: "Clear to hide both lines.", control: "text" },
    secondaryLabel: { name: "Secondary label", description: "Appears below the pin name. Clear to keep only the name.", control: "text" },
    labelAt: { name: "Label side", description: "Wires leave room for the label.", options: ["left", "right", "top", "bottom"], control: "inline-radio" },
    mount: { name: "Mount", description: "When wired, a discrete lead loses its circle. Other pins keep their rim.", options: ["Socket", "Package", "Lead"], control: "inline-radio" },
    color: { name: "Wire colour", description: "Auto picks a colour based on the pin’s role.", options: ["Auto", ...WIRE_COLORS], control: "select" },
    zoom: { name: "Field zoom (%)", description: "The detail view stays at 400%.", control: { type: "range", min: 5, max: 400, step: 5 } },
  },
})

export const Playground = meta.story({
  decorators: [(Story, { args }) => {
    const [, updateArgs] = useArgs()
    return <Story args={{ ...args, onLabelsChange: updateArgs }} />
  }],
  play: async ({ canvasElement, canvas, userEvent }) => {
    const pick = (name: string) => userEvent.click(canvas.getByRole("button", { name }))
    const stage = canvasElement.querySelector("figure")!
    await expect(stage.querySelector("[data-nc]")).toBeInTheDocument()
    await pick("Digital")
    await pick("1 wire")
    await waitFor(() => expect(stage.querySelector("[data-marker]")).toHaveAttribute("stroke", "var(--wire-black)"))
    await expect(stage.querySelector("[data-nc], [data-junction]")).toBeNull()
    await pick("2 wires")
    await waitFor(() => expect(stage.querySelector("[data-pin-junction]")).toBeInTheDocument())
    await pick("3 wires")
    await waitFor(() => expect(stage.querySelectorAll("[data-wire]")).toHaveLength(3))
    await pick("Contact")
    await waitFor(() => expect(stage.querySelector("[data-marker]")).toHaveClass("fill-foreground"))
    await pick("Free")
    await pick("NC")
    await waitFor(() => expect(stage.querySelector("[data-nc]")).toBeInTheDocument())
  },
})

export const Connections = meta.story({
  parameters: comparison,
  render: () => <PinConnections />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-row=nc] [data-nc]")).toHaveLength(5)
    await expect(canvasElement.querySelectorAll("[data-row=lead] [data-marker]")).toHaveLength(1)
    for (const row of canvasElement.querySelectorAll("[data-row]")) {
      await expect(row.querySelectorAll("[data-junction]")).toHaveLength(2)
      await expect(row.querySelectorAll("[data-wire]")).toHaveLength(6)
    }
  },
})

export const ElectricalRoles = meta.story({
  name: "Electrical roles",
  parameters: comparison,
  render: () => <PinElectricalRoles />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("dt")).toHaveLength(24)
    await expect(canvasElement.querySelector("[data-switch-contact]")).toBeInTheDocument()
    await expect(canvasElement.querySelector("[data-overbar]")).toHaveAttribute("data-overbar", "OE")
    await expect(canvasElement.querySelectorAll("[data-nc]")).toHaveLength(1)
  },
})

export const Labels = meta.story({
  parameters: comparison,
  render: () => <PinLabels />,
  play: async ({ canvasElement }) => {
    const examples = canvasElement.querySelectorAll("figure")
    await expect(examples[0].querySelectorAll('text[text-anchor="start"]')).toHaveLength(4)
    await expect(examples[1].querySelectorAll('text[text-anchor="end"]')).toHaveLength(4)
    await expect(examples[1].querySelectorAll('text[text-anchor="start"]')).toHaveLength(4)
    await expect(examples[2].querySelectorAll('text[transform^="rotate(-90"]')).toHaveLength(6)
  },
})

export const Detail = meta.story({
  name: "Zoom",
  parameters: comparison,
  render: () => <PinDetail />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-zoom='25'] [data-marker]")).toHaveLength(6)
    await expect(canvasElement.querySelectorAll("[data-zoom='10'] rect")).toHaveLength(6)
    await expect(canvasElement.querySelector("[data-zoom='5'] svg > *")).toBeNull()
  },
})

export const ModulePlacement = meta.story({
  name: "Module placement",
  parameters: comparison,
  render: () => <PinModulePlacement />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-pin]")).toHaveLength(15)
    await expect(canvasElement.querySelectorAll("[data-overbar]")).toHaveLength(3)
    await expect(canvasElement.querySelectorAll("[data-pin-number]")).toHaveLength(8)
  },
})

export const ArduinoUno = meta.story({
  parameters: comparison,
  render: () => <PinArduinoUno />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-pin="POWER-1"] [data-nc]')).toBeInTheDocument()
    await expect(canvasElement.querySelectorAll("[data-nc]")).toHaveLength(1)
    await expect(canvasElement.querySelectorAll("[data-pin]")).toHaveLength(arduinoUno.pins.length)
  },
})
