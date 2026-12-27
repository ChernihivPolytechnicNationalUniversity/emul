import { controlsFor } from "@/docs/component-guides"
import { partTier, type Tier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { partLayout } from "@/schematic/part-label"
import { radioModules, radioSize, type RadioModel } from "@/schematic/radio-module"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import preview from "../../../.storybook/preview"
import { angleControl, detailControl } from "./label-controls"
import { PartStage } from "./part-stage"
import { RadioModule } from "./RadioModule"

type Controls = { model: RadioModel; angle: number; tier: Tier | "auto"; zoom: number }

function Preview({ model, angle, tier, zoom }: Controls) {
  const cell = GRID * zoom / 100
  const detail = tier === "auto" ? partTier("RadioModule", cell) : tier
  return <PartStage bounds={partLayout(radioSize.width, radioSize.height, angle)} zoom={zoom}>
    <RadioModule model={model} angle={angle} tier={detail} pxPerMm={cell / MM_PER_CELL} />
  </PartStage>
}

const meta = preview.meta({
  title: "Field/Packages/RadioModule",
  component: Preview,
  parameters: { controls: controlsFor("RadioModule") },
  args: { model: "NodeMCU DevKit", angle: 0, zoom: 150, tier: "auto" },
  argTypes: {
    model: { name: "Carrier", options: Object.keys(radioModules), control: "select", description: "Choose the shield print, copper trace and solder lands." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the assembly around its centre." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 5, max: 400, step: 1 }, description: "Scale the module and reveal legible print." },
    tier: detailControl,
  },
})

export const Playground = meta.story({})
export const V3 = meta.story({ name: "NodeMCU V3", args: { model: "NodeMCU V3" } })
export const R1 = meta.story({ name: "D1 R1", args: { model: "D1 R1", angle: 90 } })
export const R2 = meta.story({ name: "D1 R2", args: { model: "D1 R2", angle: 90 } })
