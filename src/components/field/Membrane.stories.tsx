import { useState } from "react"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { partTier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { keypadKeys, keypadTail, keySize, membraneContacts, membraneSize, sheets } from "@/schematic/membrane"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { keypad4x4 } from "@/schematic/components/keypad"
import preview from "../../../.storybook/preview"
import { Membrane } from "./Membrane"
import { MembraneKey } from "./MembraneKey"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { PinHeader } from "./PinHeader"
import { examples, millimetres, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Sheet = keyof typeof sheets
type Controls = SampleControls & { package: Sheet; cableMm: number }

const names: Sheet[] = ["27899", "MP013547"]
const defaults: Controls = { ...sampleDefaults, package: "27899", cableMm: keypadTail, caption: "KP1", labelSize: 4, zoom: 30 }

function Preview(args: Controls) {
  const { width, height } = sheets[args.package]
  const cable = args.cableMm
  return <PartSample kind="Membrane" title="Membrane keypad sheet" size={membraneSize(width, height, cable)} args={args}>
    {({ name, angle, tier, label }) => <Membrane {...{ name, angle, tier, label, width, height, cable }} />}
  </PartSample>
}

const meta = preview.meta({
  title: "Field/Mechanical/Membrane",
  component: Preview,
  parameters: { controls: controlsFor("Membrane") },
  args: defaults,
  argTypes: {
    package: { name: "Package", options: names, control: "select", description: "Load the sheet size of a catalogue keypad." },
    cableMm: { name: "Cable length (mm)", control: millimetres(5, 300), description: "Measure from the sheet to the header." },
    ...sampleControls("Turn the sheet with its cable.", { min: 5, max: 150 }),
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-membrane]")).toHaveLength(1)
  },
})

const strip = (samples: [string, Partial<Controls>][]) =>
  <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Sheets = meta.story({
  parameters: examples,
  render: () => strip(names.map(name => [name, { package: name, zoom: 20 }])),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([25, 15, 5].map(zoom => [zoom + "%", { zoom }])),
})

const legends = "123A456B789C*0#D"
const ribbonHeader = { name: "Keypad ribbon", rows: [keypad4x4.pins], layout: "individual", orientation: "Horizontal", labelSide: "Right", pitchMm: MM_PER_CELL } as const

function Keypad({ zoom }: { zoom: number }) {
  const [held, hold] = useState<number>()
  const { width, height } = sheets["27899"]
  const size = membraneSize(width, height, keypadTail)
  const contacts = membraneContacts(width, height, keypadTail)
  return <PartSample kind="Membrane" title="Membrane keypad" size={size} args={{ ...defaults, showLabel: false, zoom }}>
    {({ name, tier }) => <>
      <Membrane {...{ name, tier, width, height }} cable={keypadTail} />
      {keypadKeys().map(({ x, y }, i) => <g key={i} transform={`translate(${x} ${y})`}>
        <MembraneKey name={legends[i]} legend={legends[i]} width={keySize} height={keySize} tier={partTier("MembraneKey", GRID * zoom / 100)}
          value={held === i} onChange={pressed => hold(pressed ? i : undefined)} />
      </g>)}
      <g transform={`translate(0 ${contacts[0].y})`}>
        <PinHeader centered header={ribbonHeader} grid={MM_PER_CELL} caption="" placement={tier === "silhouette" ? "Printed" : "Side"} />
      </g>
    </>}
  </PartSample>
}

export const Assembled = meta.story({
  name: "Keypad", parameters: examples,
  render: () => <Keypad zoom={34} />,
  play: async ({ globals, canvas, userEvent }) => {
    await expect(canvas.getAllByRole("button")).toHaveLength(16)
    if (!globals.exercise) return
    const key = canvas.getByRole("button", { name: "8" })
    await userEvent.pointer({ keys: "[MouseLeft>]", target: key })
    await expect(key).toHaveAttribute("aria-pressed", "true")
    await userEvent.pointer({ keys: "[/MouseLeft]", target: key })
    await expect(key).toHaveAttribute("aria-pressed", "false")
  },
})
