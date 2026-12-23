import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { addressableLeds, type AddressableLedPackage } from "@/schematic/addressable-led"
import { partTier, type Tier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { partLayout } from "@/schematic/part-label"
import preview from "../../../.storybook/preview"
import { AddressableLed } from "./AddressableLed"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { PartStage, PartStrip } from "./part-stage"

type Controls = LabelControls & {
  package: AddressableLedPackage; red: number; green: number; blue: number
  angle: number; mirror: boolean; label: string; zoom: number; tier: "auto" | Tier
}

const packages = Object.keys(addressableLeds) as AddressableLedPackage[]
const defaults: Controls = {
  package: "5050", red: 55, green: 36, blue: 96, angle: 0, mirror: false, label: "D1", ...labelDefaults, zoom: 300, tier: "auto",
}

function Preview(args: Controls) {
  const { package: name, angle, mirror, zoom } = args
  const tier = args.tier === "auto" ? partTier("AddressableLed", GRID * zoom / 100) : args.tier
  const label = tier === "full" ? externalLabel(args.label, args) : undefined
  const { body, span } = addressableLeds[name]
  const rgb = [args.red, args.green, args.blue].reduce((word, share) => word * 256 + Math.round(share * 2.55), 0)
  const bounds = partLayout(span, body, angle, label)
  const reach = tier === "full" ? body * .9 : 0
  const around = { left: Math.min(bounds.left, -reach), right: Math.max(bounds.right, reach), top: Math.min(bounds.top, -reach), bottom: Math.max(bounds.bottom, reach) }
  return <PartStage name={[label?.text || "Addressable LED", name, "#" + rgb.toString(16).padStart(6, "0"), tier].join(", ")} zoom={zoom} bounds={around}>
    <AddressableLed {...{ package: name, rgb, angle, mirror, tier, label }} />
  </PartStage>
}

const share = { type: "range", min: 0, max: 100, step: 1 } as const
const meta = preview.meta({
  title: "Field/Indicators/AddressableLed",
  component: Preview,
  parameters: { controls: controlsFor("AddressableLed") },
  args: defaults,
  argTypes: {
    red: { name: "Red (%)", control: share, description: "Set the red share of the colour word." },
    green: { name: "Green (%)", control: share, description: "Set the green share of the colour word." },
    blue: { name: "Blue (%)", control: share, description: "Set the blue share of the colour word." },
    package: { name: "Package", options: packages, control: "select", description: "Load the body, lens and contacts of a package." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the package in place." },
    mirror: { name: "Mirror", control: "boolean", description: "Reflect the body and move the cut corner before rotation." },
    showLabel: labelToggle, label: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the LED and its label together.", control: { type: "range", min: 10, max: 600, step: 1 } },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-addressable-led]")).toHaveLength(1)
  },
})

const comparison = { controls: { disable: true } }
const off = { red: 0, green: 0, blue: 0 }
const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Packages = meta.story({
  parameters: comparison,
  render: () => strip(packages.map(name => [name, { package: name }])),
})

export const Colours = meta.story({
  parameters: comparison,
  render: () => strip([
    ["Dark", off], ["Red", { ...off, red: 100 }], ["Green", { ...off, green: 100 }], ["Blue", { ...off, blue: 100 }],
    ["White", { red: 100, green: 100, blue: 100 }], ["Blue at 5%", { ...off, blue: 5 }],
  ].map(([name, sample]) => [name as string, { zoom: 180, ...sample as Partial<Controls> }])),
})

export const Orientation = meta.story({
  parameters: comparison,
  render: () => strip([["0°", {}], ["45°", { angle: 45 }], ["90°", { angle: 90 }], ["Mirrored", { mirror: true }]]
    .map(([name, sample]) => [name as string, { zoom: 220, ...off, ...sample as Partial<Controls> }])),
})

export const Zoom = meta.story({
  parameters: comparison,
  render: () => strip([200, 40, 15].map(zoom => [zoom + "%", { zoom }])),
})
