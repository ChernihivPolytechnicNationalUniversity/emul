import { useState } from "react"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { open746ic } from "@/schematic/components/open746i-c"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { partLayout } from "@/schematic/part-label"
import { slidePackages, slideTier, type SlideCase, type SlideTier } from "@/schematic/slide-switch"
import preview from "../../../.storybook/preview"
import { externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { SlideSwitch } from "./SlideSwitch"

type Controls = SlideCase & {
  angle: number
  mirror: boolean
  initial: boolean
  caption: string
} & LabelControls & {
  zoom: number
  detail: SlideTier | "auto"
}
const defaults: Controls = { ...slidePackages.SW1, ...labelDefaults, caption: "SW1", mirror: false, initial: true, zoom: 100, detail: "auto" }
const dimension = { type: "number", min: .3, max: 60, step: .01 } as const

function Sample({ args, active, change }: { args: Controls; active: boolean; change?: (value: boolean) => void }) {
  const { angle, mirror, caption, detail, zoom } = args
  const size = (value: number) => Math.min(dimension.max, Math.max(dimension.min, value))
  const width = size(args.width), height = size(args.height)
  const cell = GRID * zoom / 100, scale = cell / MM_PER_CELL
  const tier = detail === "auto" ? slideTier(cell) : detail
  const label = tier === "full" ? externalLabel(caption, args) : undefined
  const min = change ? 24 / scale : 0
  const box = partLayout(width, height, angle, label)
  const target = partLayout(Math.max(width, min), Math.max(height, min), angle)
  const x = Math.min(box.left, target.left) - 4 / scale
  const y = Math.min(box.top, target.top) - 4 / scale
  const w = Math.max(box.right, target.right) - x + 4 / scale
  const h = Math.max(box.bottom, target.bottom) - y + 4 / scale
  return <svg width={w * scale} height={h * scale} viewBox={[x, y, w, h].join(" ")}>
    <SlideSwitch width={width} height={height} pins={args.pins} name={label?.text ?? "Slide switch"}
      angle={angle} mirror={mirror} tier={tier} label={label} active={active} onChange={change} minHitSize={min} />
  </svg>
}

function Interactive({ args, positions }: { args: Controls; positions?: string[] }) {
  const [active, set] = useState(args.initial)
  const sample = <Sample args={args} active={active} change={set} />
  return positions ? <figure className="grid justify-items-center gap-2">{sample}
    <figcaption>{args.caption} · {positions[Number(active)]}</figcaption></figure> : sample
}

function Preview(args: Controls) {
  return <Interactive key={String(args.initial)} args={args} />
}

const meta = preview.meta({
  title: "Field/Controls/SlideSwitch",
  component: Preview,
  parameters: { controls: controlsFor("SlideSwitch") },
  args: defaults,
  argTypes: {
    width: { name: "Width (mm)", control: dimension, description: "Set the length along the travel axis before rotation." },
    height: { name: "Height (mm)", control: dimension, description: "Set the span across the terminal rows." },
    pins: { name: "Leads", control: "inline-radio", options: [6, 8], description: "Distribute the terminals equally between the two rows." },
    angle: { name: "Angle (°)", control: { type: "range", min: -360, max: 360, step: 1 }, description: "Turn the case and the travel axis clockwise." },
    mirror: { name: "Mirror", control: "boolean", description: "Reverse the travel axis before turning the case." },
    initial: { name: "Start in B", control: "boolean", description: "Set the position before the first click." },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 10, max: 400, step: 1 }, description: "Resize the switch on the field grid." },
    detail: { name: "Detail", control: "inline-radio", options: ["auto", "full", "simple", "silhouette"], description: "Follow the field zoom or keep one level of detail." },
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent, args }) => {
    if (!globals.exercise) return
    const control = canvas.getByRole("switch")
    await userEvent.click(control)
    await expect(control).toHaveAttribute("aria-checked", String(!args.initial))
    await userEvent.keyboard("[Space]")
    await expect(control).toHaveAttribute("aria-checked", String(args.initial))
    control.blur()
  },
})

const positions = { S2: ["U5V", "5VDC"], BOOT: ["FLASH", "SYSTEM"], SW1: ["5Vin", "USB"] }
const examples = { controls: { disable: true } }

export const Packages = meta.story({
  parameters: examples,
  render: () => <div className="flex flex-wrap items-center justify-center gap-6 text-xs">
    {Object.entries(slidePackages).map(([key, part]) => {
      const model = open746ic.parts!.find(p => p.id === key)!
      if (model.type !== "switch") throw new Error(key)
      const args = { ...defaults, ...part, initial: !!model.initial?.on, caption: key === "BOOT" ? "S1" : key, showLabel: false }
      return <Interactive key={key} args={args} positions={positions[key as keyof typeof positions]} />
    })}
  </div>,
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className="flex flex-wrap items-center justify-center gap-4 text-xs">
    {[10, 30, 50, 100, 160].map(zoom => <figure key={zoom} className="grid justify-items-center gap-2">
      <Sample args={{ ...defaults, zoom }} active />
      <figcaption>{zoom}%</figcaption>
    </figure>)}
  </div>,
})
