import { useState } from "react"
import { expect, fireEvent } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { keySize } from "@/schematic/membrane"
import preview from "../../../.storybook/preview"
import { MembraneKey } from "./MembraneKey"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { examples, millimetres, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & { width: number; height: number; legend: string; hold: boolean }

const defaults: Controls = { ...sampleDefaults, width: keySize, height: keySize, legend: "5", hold: false, caption: "K22", labelSize: 1.6, zoom: 120 }

function Sample({ args, pressed, change }: { args: Controls; pressed: boolean; change?: (pressed: boolean) => void }) {
  const { width, height, legend } = args
  return <PartSample kind="MembraneKey" title={legend.trim() || "Membrane key"} size={args} args={args} interactive={!!change}>
    {drawing => <MembraneKey {...drawing} {...{ width, height, legend }} value={pressed} onChange={change} />}
  </PartSample>
}

function Preview(args: Controls) {
  const [pressed, set] = useState(false)
  return <Sample args={args} pressed={pressed || args.hold} change={set} />
}

const meta = preview.meta({
  title: "Field/Controls/MembraneKey",
  component: Preview,
  parameters: { controls: controlsFor("MembraneKey") },
  args: defaults,
  argTypes: {
    width: { name: "Width (mm)", control: millimetres(3, 60), description: "Set the printed key across before rotation." },
    height: { name: "Height (mm)", control: millimetres(3, 60), description: "Set the printed key down before rotation." },
    legend: { name: "Legend", control: "text", description: "Print a character or a short word on the key." },
    hold: { name: "Hold down", control: "boolean", description: "Keep the key pressed after release." },
    ...sampleControls("Turn the key with its legend.", { min: 10, max: 400 }),
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent }) => {
    if (!globals.exercise) return
    const key = canvas.getByRole("button")
    key.focus()
    await userEvent.keyboard("{Enter>}")
    await expect(key).toHaveAttribute("aria-pressed", "true")
    await fireEvent.blur(key)
    await expect(key).toHaveAttribute("aria-pressed", "false")
    await userEvent.keyboard("{/Enter}")
    key.blur()
  },
})

const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => {
  const args = { ...defaults, showLabel: false, ...sample }
  return <Sample args={args} pressed={args.hold} />
}} />

export const States = meta.story({
  parameters: examples,
  render: () => strip([["Released", {}], ["Pressed", { hold: true }], ["Word", { legend: "ENTER" }], ["Blank", { legend: "" }]]),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([120, 25, 10].map(zoom => [zoom + "%", { zoom }])),
})
