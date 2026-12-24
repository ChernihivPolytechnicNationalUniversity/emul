import { useState } from "react"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { encoderDetents, encoderShafts, encoderSize, type EncoderDetents, type EncoderShaft, type EncoderValue } from "@/schematic/push-encoder"
import preview from "../../../.storybook/preview"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { PushEncoder } from "./PushEncoder"
import { examples, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & { shaft: EncoderShaft; detents: EncoderDetents; turns: number; hold: boolean }

const defaults: Controls = { ...sampleDefaults, shaft: "Flat", detents: 20, turns: 1, hold: false, caption: "SW1", labelSize: 1.6, zoom: 120 }

function Sample({ args, value, change }: { args: Controls; value: EncoderValue; change?: (value: EncoderValue) => void }) {
  return <PartSample kind="PushEncoder" title="Rotary encoder" size={encoderSize(args.shaft)} args={args} interactive={!!change}>
    {drawing => <PushEncoder {...drawing} shaft={args.shaft} detents={args.detents} value={value} onChange={change} />}
  </PartSample>
}

function Interactive(args: Controls) {
  const [value, set] = useState<EncoderValue>({ turns: args.turns, pressed: false })
  return <Sample args={args} value={{ ...value, pressed: value.pressed || args.hold }} change={set} />
}

const Preview = (args: Controls) => <Interactive key={args.turns} {...args} />

const meta = preview.meta({
  title: "Field/Controls/PushEncoder",
  component: Preview,
  parameters: { controls: controlsFor("PushEncoder") },
  args: defaults,
  argTypes: {
    shaft: { name: "Shaft", options: encoderShafts, control: "inline-radio", description: "Show the bare shaft or the fitted knob." },
    detents: { name: "Detents", options: encoderDetents, control: "inline-radio", description: "Set the number of rest positions in one turn." },
    turns: { name: "Start detent", control: { type: "number", min: -100, max: 100, step: 1 }, description: "Count detents clockwise from the top before the first turn." },
    hold: { name: "Hold down", control: "boolean", description: "Keep the shaft pressed after release." },
    ...sampleControls("Turn the body with its terminals and shaft.", { min: 10, max: 400 }),
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const encoder = canvas.getByRole("spinbutton")
    encoder.focus()
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowLeft}")
    await expect(encoder).toHaveAttribute("aria-valuenow", String(args.turns + 2))
    await userEvent.keyboard("{Enter>}")
    await expect(encoder).toHaveAttribute("data-pressed", "true")
    await userEvent.keyboard("{/Enter}")
    await expect(encoder).toHaveAttribute("data-pressed", "false")
    encoder.blur()
  },
})

const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => {
  const args = { ...defaults, showLabel: false, ...sample }
  return <Sample args={args} value={{ turns: args.turns, pressed: args.hold }} />
}} />

export const Shafts = meta.story({
  parameters: examples,
  render: () => strip(encoderShafts.map(shaft => [shaft, { shaft }])),
})

export const States = meta.story({
  parameters: examples,
  render: () => strip([["At rest", { turns: 0 }], ["Three detents", { turns: 3 }], ["Pressed", { turns: 0, hold: true }]]),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([120, 35, 15].map(zoom => [zoom + "%", { zoom }])),
})
