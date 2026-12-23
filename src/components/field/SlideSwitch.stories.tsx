import { partTier, type Tier } from "@/schematic/detail"
import { useState } from "react"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { open746ic } from "@/schematic/components/open746i-c"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { partLayout } from "@/schematic/part-label"
import { slideCases, slidePackages, slideStops, type SlideCase } from "@/schematic/slide-switch"
import { positionCount, switchPosition } from "@/schematic/switch-position"
import preview from "../../../.storybook/preview"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { SlideSwitch } from "./SlideSwitch"

type Stop = typeof slideStops[number]
type Controls = SlideCase & {
  package: keyof typeof slideCases | "Custom"
  position: Stop
  angle: number
  mirror: boolean
  caption: string
} & LabelControls & {
  zoom: number
  tier: Tier | "auto"
}
const defaults: Controls = { ...slideCases.DP3T, ...labelDefaults, package: "DP3T", position: "C", caption: "SW1", angle: -90, mirror: false, zoom: 100, tier: "auto" }
const custom = { arg: "package", eq: "Custom" } as const
const dimension = { type: "number", min: .3, max: 60, step: .01 } as const

function sizeOf(args: Controls): SlideCase {
  if (args.package !== "Custom") return slideCases[args.package]
  const size = (value: number) => Math.min(dimension.max, Math.max(dimension.min, value))
  return { width: size(args.width), height: size(args.height), positions: args.positions }
}

type SampleProps = { args: Controls; position: number; names?: readonly string[]; change?: (position: number) => void }

function Sample({ args, position, names, change }: SampleProps) {
  const { angle, mirror, caption, tier: detail, zoom } = args
  const part = sizeOf(args)
  const { width, height } = part
  const cell = GRID * zoom / 100, scale = cell / MM_PER_CELL
  const tier = detail === "auto" ? partTier("SlideSwitch", cell) : detail
  const label = tier === "full" ? externalLabel(caption, args) : undefined
  const min = change ? 24 / scale : 0
  const box = partLayout(width, height, angle, label)
  const target = partLayout(Math.max(width, min), Math.max(height, min), angle)
  const x = Math.min(box.left, target.left) - 4 / scale
  const y = Math.min(box.top, target.top) - 4 / scale
  const w = Math.max(box.right, target.right) - x + 4 / scale
  const h = Math.max(box.bottom, target.bottom) - y + 4 / scale
  return <svg width={w * scale} height={h * scale} viewBox={[x, y, w, h].join(" ")}>
    <SlideSwitch {...part} name={label?.text ?? "Slide switch"} names={names}
      angle={angle} mirror={mirror} tier={tier} label={label} value={Math.min(position, part.positions - 1)} onChange={change} minHitSize={min} />
  </svg>
}

function Interactive({ args, names }: { args: Controls; names?: readonly string[] }) {
  const [position, set] = useState(slideStops.indexOf(args.position))
  const sample = <Sample args={args} position={position} names={names} change={set} />
  return names ? <figure className="grid justify-items-center gap-2">{sample}
    <figcaption>{args.caption} · {names[position]}</figcaption></figure> : sample
}

function Preview(args: Controls) {
  return <Interactive key={args.position} args={args} />
}

const meta = preview.meta({
  title: "Field/Controls/SlideSwitch",
  component: Preview,
  parameters: { controls: controlsFor("SlideSwitch") },
  args: defaults,
  argTypes: {
    package: { name: "Package", options: [...Object.keys(slideCases), "Custom"], control: "select", description: "Load a real case with its positions and terminals, or enter your own." },
    width: { name: "Width (mm)", if: custom, control: dimension, description: "Set the length along the travel axis before rotation." },
    height: { name: "Height (mm)", if: custom, control: dimension, description: "Set the span across the terminal rows." },
    positions: { name: "Positions", if: custom, control: "inline-radio", options: [2, 3], description: "Set the number of stops. Two rows of three or four terminals follow it." },
    position: { name: "Start position", control: "inline-radio", options: [...slideStops], description: "Set the stop before the first click. A switch with two positions ends at B." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the case and the travel axis clockwise." },
    mirror: { name: "Mirror", control: "boolean", description: "Reverse the travel axis before turning the case." },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 10, max: 400, step: 1 }, description: "Resize the switch on the field grid." },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const control = canvas.getByRole("slider")
    const start = slideStops.indexOf(args.position) + 1
    control.focus()
    await userEvent.keyboard("{Home}")
    await expect(control).toHaveAttribute("aria-valuenow", "1")
    await userEvent.keyboard("[Space]".repeat(start - 1))
    await expect(control).toHaveAttribute("aria-valuenow", String(start))
    control.blur()
  },
})

const signals: Record<string, string[]> = { S2: ["U5V", "5VDC"], BOOT: ["FLASH", "SYSTEM"] }
const examples = { controls: { disable: true } }

export const Packages = meta.story({
  parameters: examples,
  render: () => <div className="flex flex-wrap items-center justify-center gap-6 text-xs">
    {Object.keys(slidePackages).map(key => {
      const { positions } = slidePackages[key as keyof typeof slidePackages]
      const model = open746ic.parts!.find(p => p.id === key)!
      if (model.type !== "switch") throw new Error(key)
      const position = slideStops[switchPosition(model.initial ?? {}, positionCount(model))]
      const args: Controls = { ...defaults, package: positions === 3 ? "DP3T" : "DPDT", position, angle: key === "BOOT" ? 0 : -90, caption: key === "BOOT" ? "S1" : key, showLabel: false }
      return <Interactive key={key} args={args} names={model.positions ?? signals[key]} />
    })}
  </div>,
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className="flex flex-wrap items-center justify-center gap-4 text-xs">
    {[10, 30, 50, 100, 160].map(zoom => <figure key={zoom} className="grid justify-items-center gap-2">
      <Sample args={{ ...defaults, zoom }} position={2} />
      <figcaption>{zoom}%</figcaption>
    </figure>)}
  </div>,
})
