import { useState } from "react"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { trimmerPackages, type TrimmerPackage } from "@/schematic/trimmer"
import { caseNames } from "./case-controls"
import preview from "../../../.storybook/preview"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { Trimmer } from "./Trimmer"
import { examples, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & { package: TrimmerPackage; value: number }

const packages = caseNames("Trimmer") as TrimmerPackage[]
const defaults: Controls = { ...sampleDefaults, package: "TC33X", value: 30, caption: "RP1", labelSize: .8, zoom: 300 }

function Sample({ args, value, change }: { args: Controls; value: number; change?: (value: number) => void }) {
  return <PartSample kind="Trimmer" title="Trimmer" size={trimmerPackages[args.package]} args={args} interactive={!!change}>
    {drawing => <Trimmer {...drawing} package={args.package} value={value} onChange={change} />}
  </PartSample>
}

function Interactive(args: Controls) {
  const [value, set] = useState(args.value)
  return <Sample args={args} value={value} change={set} />
}

const Preview = (args: Controls) => <Interactive key={args.value} {...args} />

const meta = preview.meta({
  title: "Field/Controls/Trimmer",
  component: Preview,
  parameters: { controls: controlsFor("Trimmer") },
  args: defaults,
  argTypes: {
    package: { name: "Package", options: packages, control: "select", description: "Load the body, rotor and travel of a real trimmer." },
    value: { name: "Position (%)", control: { type: "range", min: 0, max: 100, step: 1 }, description: "Set the wiper position before the first turn." },
    ...sampleControls("Turn the body. The wiper position stays the same.", { min: 10, max: 800 }),
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const slider = canvas.getByRole("slider")
    slider.focus()
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{PageDown}")
    await expect(slider).toHaveAttribute("aria-valuenow", String(args.value - 8))
    await userEvent.keyboard("{End}{ArrowRight}")
    await expect(slider).toHaveAttribute("aria-valuenow", "100")
    slider.blur()
  },
})

const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => {
  const args = { ...defaults, showLabel: false, ...sample }
  return <Sample args={args} value={args.value} />
}} />

export const Packages = meta.story({
  parameters: examples,
  render: () => strip(packages.map(name => [name, { package: name, value: 50 }])),
})

export const Travel = meta.story({
  parameters: examples,
  render: () => strip([0, 25, 50, 75, 100].map(value => [value + "%", { value }])),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([400, 120, 40, 15].map(zoom => [zoom + "%", { zoom }])),
})
