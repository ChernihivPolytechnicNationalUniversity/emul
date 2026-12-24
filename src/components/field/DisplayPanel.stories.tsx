import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { partTier, type Tier } from "@/schematic/detail"
import { displayPanels, type DisplayPanelName } from "@/schematic/display-panel"
import { GRID } from "@/schematic/grid"
import { partLayout } from "@/schematic/part-label"
import { LCD_GLASS } from "@/sim/hd44780"
import { HD44780_A00 } from "@/sim/hd44780-a00"
import { OLED_COLOURS } from "@/sim/ssd1306"
import { caseNames } from "./case-controls"
import preview from "../../../.storybook/preview"
import { DisplayPanel } from "./DisplayPanel"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { PartStage, PartStrip } from "./part-stage"

type Controls = LabelControls & {
  package: DisplayPanelName; showScreen: boolean; upper: string; lower: string
  angle: number; caption: string; zoom: number; tier: "auto" | Tier
}
type Picture = { columns: number; rows: number; dot: number; gap: number; glass?: string; ink: string }

const panels = caseNames("DisplayPanel") as DisplayPanelName[]
const blue = LCD_GLASS.blue.lit
const pictures: Record<DisplayPanelName, Picture> = {
  "16 × 2 LCD": { columns: 95, rows: 17, dot: 1, gap: 0, ...blue },
  '0.96" OLED': { columns: 128, rows: 64, dot: 2, gap: 1, ink: OLED_COLOURS.white.ink },
  '0.91" OLED': { columns: 128, rows: 32, dot: 2, gap: 0, ink: OLED_COLOURS.white.ink },
  '7" TFT': { columns: 256, rows: 143, dot: 3, gap: 4, ink: "var(--color-neutral-100)" },
}
const defaults: Controls = {
  package: "16 × 2 LCD", showScreen: true, upper: "Distance", lower: "124 cm", angle: 0, ...labelDefaults, caption: "DS1", labelSize: 2, zoom: 50, tier: "auto",
}

function sampleDots({ columns, rows, dot, gap }: Picture, lines: string[]) {
  const line = (8 + gap) * dot + (rows === 17 ? 1 : 0)
  return lines.flatMap((text, row) => Array.from(text).flatMap((letter, column) => Array.from({ length: 40 }, (_, i) => {
    const glyph = HD44780_A00[(letter.charCodeAt(0) & 0xff) * 8 + Math.floor(i / 5)]
    const x = (column * 6 + i % 5) * dot, y = row * line + Math.floor(i / 5) * dot
    return glyph & 1 << 4 - i % 5 && x + dot <= columns && y + dot <= rows ? `M${x} ${y}h${dot}v${dot}h-${dot}z` : ""
  }))).join("")
}

function SamplePicture({ picture, lines }: { picture: Picture; lines: string[] }) {
  return <svg className="block h-full w-full" viewBox={`0 0 ${picture.columns} ${picture.rows}`} preserveAspectRatio="none" shapeRendering="crispEdges">
    <path d={sampleDots(picture, lines)} fill={picture.ink} />
  </svg>
}

function Preview(args: Controls) {
  const { package: panel, angle, zoom, showScreen } = args
  const tier = args.tier === "auto" ? partTier("DisplayPanel", GRID * zoom / 100) : args.tier
  const label = tier === "full" ? externalLabel(args.caption, args) : undefined
  const { width, height } = displayPanels[panel]
  const picture = pictures[panel]
  const lines = [args.upper, args.lower].map(line => String(line ?? ""))
  const name = [label?.text || "Display", panel, ...(showScreen ? lines.filter(Boolean) : ["off"])].join(", ")
  return <PartStage zoom={zoom} bounds={partLayout(width, height, angle, label)}>
    <DisplayPanel package={panel} {...{ name, angle, tier, label }} glass={showScreen ? picture.glass : undefined}>
      {showScreen && <SamplePicture picture={picture} lines={lines} />}
    </DisplayPanel>
  </PartStage>
}

const lit = { arg: "showScreen" }
const meta = preview.meta({
  title: "Field/Displays/DisplayPanel",
  component: Preview,
  parameters: { controls: controlsFor("DisplayPanel") },
  args: defaults,
  argTypes: {
    package: { name: "Package", options: panels, control: "select", description: "Load the body, window and picture area of a panel." },
    showScreen: { name: "Show screen", control: "boolean", description: "Fill the picture area or leave the glass dark." },
    upper: { name: "Upper line", if: lit, control: "text", description: "Write the first line of the sample picture." },
    lower: { name: "Lower line", if: lit, control: "text", description: "Write the second line of the sample picture." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the panel and its picture together." },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the panel and its label together.", control: { type: "range", min: 5, max: 300, step: 1 } },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-display-panel]")).toHaveLength(1)
  },
})

const comparison = { controls: { disable: true } }
const strip = (samples: [string, Partial<Controls>][]) => <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />
const startZoom: Record<DisplayPanelName, number> = { "16 × 2 LCD": 50, '0.96" OLED': 90, '0.91" OLED': 90, '7" TFT': 42 }

export const Packages = meta.story({
  parameters: comparison,
  render: () => strip(panels.map(panel => [panel, { package: panel, zoom: startZoom[panel] }])),
})

export const Dark = meta.story({
  name: "Screen off", parameters: comparison,
  render: () => strip(panels.map(panel => [panel, { package: panel, zoom: startZoom[panel], showScreen: false }])),
})

export const Orientation = meta.story({
  parameters: comparison,
  render: () => strip([0, 30, 90, 180].map(angle => [angle + "°", { package: '0.96" OLED', angle, zoom: 70 }])),
})

export const Zoom = meta.story({
  parameters: comparison,
  render: () => strip([60, 30, 12].map(zoom => [zoom + "%", { zoom, showScreen: false }])),
})
