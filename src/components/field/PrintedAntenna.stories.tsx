import { controlsFor } from "@/docs/component-guides"
import { partTier, type Tier } from "@/schematic/detail"
import { GRID } from "@/schematic/grid"
import { partLayout } from "@/schematic/part-label"
import { antennaTraces, type AntennaTrace } from "@/schematic/printed-antenna"
import preview from "../../../.storybook/preview"
import { angleControl, detailControl } from "./label-controls"
import { PartStage } from "./part-stage"
import { PrintedAntenna } from "./PrintedAntenna"

type Controls = { trace: AntennaTrace; angle: number; tier: Tier | "auto"; zoom: number }

function Preview({ trace, angle, tier, zoom }: Controls) {
  const { width, height } = antennaTraces[trace].bounds
  const detail = tier === "auto" ? partTier("PrintedAntenna", GRID * zoom / 100) : tier
  return <PartStage bounds={partLayout(width, height, angle)} zoom={zoom}>
    <PrintedAntenna trace={trace} angle={angle} tier={detail} />
  </PartStage>
}

const meta = preview.meta({
  title: "Field/Boards/PrintedAntenna",
  component: Preview,
  parameters: { controls: controlsFor("PrintedAntenna") },
  args: { trace: "D1 mini", angle: 0, zoom: 200, tier: "auto" },
  argTypes: {
    trace: { name: "Trace", options: Object.keys(antennaTraces), control: "select", description: "Choose the copper pattern on the board or module." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the line about its centre." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 5, max: 400, step: 1 }, description: "Scale the copper pattern." },
    tier: detailControl,
  },
})

export const Playground = meta.story({})
export const NodeMCU = meta.story({ args: { trace: "ESP-12E" } })
export const R2 = meta.story({ name: "D1 R2", args: { trace: "D1 R2" } })
