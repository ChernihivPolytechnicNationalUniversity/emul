import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { partTier, type Tier } from "@/schematic/detail"
import { gasSensorPlastics, gasSensorSizes, type GasSensorPlastic, type GasSensorSize } from "@/schematic/gas-sensor"
import { GRID } from "@/schematic/grid"
import { partLayout } from "@/schematic/part-label"
import preview from "../../../.storybook/preview"
import { GasSensor } from "./GasSensor"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { PartStage, PartStrip } from "./part-stage"

type Controls = LabelControls & { package: GasSensorSize; plastic: GasSensorPlastic; angle: number; caption: string; zoom: number; tier: "auto" | Tier }

const sizes = Object.keys(gasSensorSizes) as GasSensorSize[]
const plastics = Object.keys(gasSensorPlastics) as GasSensorPlastic[]
const defaults: Controls = { package: "Ø 16.7", plastic: "Red", angle: 0, ...labelDefaults, caption: "MQ-7B", labelSize: 2, zoom: 140, tier: "auto" }

function Preview(args: Controls) {
  const { package: size, plastic, angle, zoom } = args
  const tier = args.tier === "auto" ? partTier("GasSensor", GRID * zoom / 100) : args.tier
  const label = tier === "full" ? externalLabel(args.caption, args) : undefined
  const diameter = gasSensorSizes[size]
  return <PartStage zoom={zoom} bounds={partLayout(diameter, diameter, 0, label)}>
    <GasSensor name={[label?.text || "Gas sensor", size + " mm"].join(", ")} package={size} {...{ plastic, angle, tier, label }} />
  </PartStage>
}

const meta = preview.meta({
  title: "Field/Sensors/GasSensor",
  component: Preview,
  parameters: { controls: controlsFor("GasSensor") },
  args: defaults,
  argTypes: {
    package: { name: "Package", options: sizes, control: "select", description: "Load the case of an MQ sensor by its diameter." },
    plastic: { name: "Plastic", if: { arg: "package", eq: "Ø 16.7" }, options: plastics, control: "inline-radio", description: "Match the colour of the moulded case." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the mesh, the vents or the tab with the case." },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the case and its label together.", control: { type: "range", min: 10, max: 400, step: 1 } },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-gas-sensor]")).toHaveLength(1)
  },
})

const comparison = { controls: { disable: true } }
const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => <Preview {...defaults} {...sample} />} />

export const Packages = meta.story({
  parameters: comparison,
  render: () => strip([
    ["Ø 9.4 mm", { package: "Ø 9.4", caption: "MQ316", zoom: 100 }], ["Ø 16 mm", { package: "Ø 16", caption: "MQ131-L", zoom: 100 }],
    ["Ø 16.7 mm, black", { plastic: "Black", caption: "MQ-4B", zoom: 100 }], ["Ø 16.7 mm, red", { zoom: 100 }], ["Ø 19 mm", { package: "Ø 19", caption: "MQ-2", zoom: 100 }],
  ]),
})

export const Orientation = meta.story({
  parameters: comparison,
  render: () => strip([0, 45, 135].map(angle => [angle + "°", { package: "Ø 9.4", angle, showLabel: false }])),
})

export const Zoom = meta.story({
  parameters: comparison,
  render: () => strip([140, 40, 15].map(zoom => [zoom + "%", { package: "Ø 19", zoom, showLabel: false }])),
})
