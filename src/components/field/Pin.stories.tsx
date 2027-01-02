import { useArgs, useEffect, useRef } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { WIRE_COLORS } from "@/schematic/wire-colors"
import { liveArgs } from "@/docs/live-args"
import preview from "../../../.storybook/preview"
import { kinds, states, titles, nodeLabels } from "./pin-controls"
import { PinPreview, PinConnections, PinElectricalRoles, PinLabels, PinDetail, PinModulePlacement, PinArduinoUno } from "./PinPreview"

const comparison = { layout: "padded" as const, controls: { disable: true } }

const meta = preview.meta({
  title: "Field/Contacts/Pin",
  component: PinPreview,
  args: { named: false, wired: false, touching: false, soon: false, kind: "nc", state: "Free", label: "", secondaryLabel: "", labelAt: "right", mount: "Socket", color: "Auto", zoom: 400 },
  argTypes: {
    kind: { name: "Contact type", description: "Choose the electrical role. Node fills empty labels with the H405 example.", options: kinds, control: { type: "select", labels: titles } },
    state: { name: "Connection", description: "Show wire ends or direct contact with a second terminal.", options: states, control: "select" },
    named: { table: { disable: true } },
    wired: { table: { disable: true } },
    touching: { table: { disable: true } },
    label: { name: "Label", if: { arg: "touching", truthy: false }, description: "Clear to hide both lines.", control: "text" },
    secondaryLabel: { name: "Secondary label", if: { arg: "named" }, description: "Appears below the pin name. Clear to keep only the name.", control: "text" },
    labelAt: { name: "Label side", if: { arg: "named" }, description: "Wires leave room for the label.", options: ["top", "right", "bottom", "left"], control: "inline-radio" },
    soon: { name: "Soon", description: "Works on the real part, not simulated yet: a clock in the rim. Wires attach as to any pin.", control: "boolean" },
    mount: { name: "Mount", description: "When wired, a discrete lead loses its circle. Other pins keep their rim.", options: ["Socket", "Lead"], control: "inline-radio" },
    color: { name: "Wire colour", if: { arg: "wired" }, description: "Auto picks a colour based on the pin’s role.", options: ["Auto", ...WIRE_COLORS], control: "select" },
    zoom: { name: "Field zoom (%)", description: "Scale the terminal and its labels together.", control: { type: "range", min: 5, max: 400, step: 5 } },
  },
})

const contact = meta.story({
  decorators: [(Story, { args, id }) => {
    const [, updateArgs] = useArgs()
    const previous = useRef(args.kind)
    useEffect(() => {
      const before = previous.current
      previous.current = args.kind
      if (args.kind === before) return
      const live = liveArgs(id, args)
      if (live.kind !== args.kind) return
      if (args.kind === "node" && !live.label && !live.secondaryLabel) updateArgs(nodeLabels)
      if (before === "node" && live.label === nodeLabels.label && live.secondaryLabel === nodeLabels.secondaryLabel) {
        updateArgs({ label: "", secondaryLabel: "" })
      }
    }, [id, args, updateArgs])
    const touching = args.state === "Contact"
    const wired = args.state !== "Free" && !touching
    const named = !touching && !!args.label?.trim()
    useEffect(() => {
      if (args.named !== named || args.wired !== wired || args.touching !== touching) updateArgs({ named, wired, touching })
    }, [args.named, args.wired, args.touching, named, wired, touching, updateArgs])
    return <Story />
  }],
})

export const Playground = contact.extend({
  play: async ({ canvasElement, args }) => {
    await expect(canvasElement.querySelectorAll("figure")).toHaveLength(1)
    if (args.kind === "nc") await expect(canvasElement.querySelector("[data-nc]")).toBeInTheDocument()
    await expect(canvasElement.querySelectorAll("[data-soon-pin]")).toHaveLength(args.soon ? 1 : 0)
  },
})

export const SoonPin = contact.extend({ name: "Soon", args: { kind: "digital", soon: true, label: "BP" } })

export const Comparison = contact.extend({ name: "Scale comparison", args: { zoom: 100 } })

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
    await expect(canvasElement.querySelectorAll("[data-object][data-pin]")).toHaveLength(15)
    await expect(canvasElement.querySelectorAll("[data-pin] [data-marker]")).toHaveLength(15)
    const printed = Array.from(canvasElement.querySelectorAll("[data-pin]:not([data-object])"), name => name.textContent)
    await expect(printed).toEqual(["GND", "VCC", "D0", "D1", "RES", "DC", "CS"])
    await expect(canvasElement.querySelectorAll("[data-overbar]")).toHaveLength(1)
    await expect(canvasElement.querySelectorAll("[data-pin-number]")).toHaveLength(8)
  },
})

export const ArduinoUno = meta.story({
  parameters: comparison,
  render: () => <PinArduinoUno />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('[data-pin="POWER-1"] [data-nc]')).toBeInTheDocument())
    await expect(canvasElement.querySelectorAll("[data-nc]")).toHaveLength(1)
    await expect(canvasElement.querySelectorAll("[data-object][data-pin]")).toHaveLength(arduinoUno.pins.length)
    await expect(canvasElement.querySelectorAll("[data-marker]")).toHaveLength(arduinoUno.pins.length)
  },
})
