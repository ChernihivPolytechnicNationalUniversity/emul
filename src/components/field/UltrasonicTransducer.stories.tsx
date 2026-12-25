import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { partTier, type Tier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { partLayout } from "@/schematic/part-label"
import { transducerSizes, type TransducerSize } from "@/schematic/ultrasonic-transducer"
import preview from "../../../.storybook/preview"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { PartStage, PartStrip } from "./part-stage"
import { UltrasonicTransducer } from "./UltrasonicTransducer"

type Controls = LabelControls & { package: TransducerSize; angle: number; caption: string; zoom: number; tier: "auto" | Tier }

const sizes = Object.keys(transducerSizes) as TransducerSize[]
const defaults: Controls = { package: "Ø 16", angle: 0, ...labelDefaults, caption: "T", labelSize: 2, zoom: 140, tier: "auto" }

function Preview(args: Controls) {
  const { package: size, angle, zoom } = args
  const tier = args.tier === "auto" ? partTier("UltrasonicTransducer", GRID * zoom / 100) : args.tier
  const label = tier === "full" ? externalLabel(args.caption, args) : undefined
  const diameter = transducerSizes[size]
  return <PartStage zoom={zoom} bounds={partLayout(diameter, diameter, 0, label)}>
    <UltrasonicTransducer name={[label?.text || "Ultrasonic transducer", size + " mm"].join(", ")} package={size} {...{ angle, tier, label }} />
  </PartStage>
}

const meta = preview.meta({
  title: "Field/Sensors/UltrasonicTransducer",
  component: Preview,
  parameters: { controls: controlsFor("UltrasonicTransducer") },
  args: defaults,
  argTypes: {
    package: { name: "Package", options: sizes, control: "select", description: "Load the diameter of a catalogue can." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the mesh with the can." },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the can and its label together.", control: { type: "range", min: 10, max: 400, step: 1 } },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-transducer]")).toHaveLength(1)
  },
})

const comparison = { controls: { disable: true } }
const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Packages = meta.story({
  parameters: comparison,
  render: () => strip(sizes.map(size => [size + " mm", { package: size, zoom: 60 }])),
})

export const Orientation = meta.story({
  parameters: comparison,
  render: () => strip([0, 22.5, 45].map(angle => [angle + "°", { angle }])),
})

export const Zoom = meta.story({
  parameters: comparison,
  render: () => strip([140, 40, 15].map(zoom => [zoom + "%", { zoom }])),
})

export const Pair = meta.story({
  name: "Transmitter and receiver", parameters: comparison,
  render: () => strip([["Transmitter", { caption: "T", showLabel: true, zoom: 100 }], ["Receiver", { caption: "R", showLabel: true, zoom: 100 }]]),
})
