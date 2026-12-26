import { partTier, type Tier } from "@/schematic/detail"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { channelLight, comChannels, maxChannelCurrent } from "@/schematic/bicolour-led"
import { smdLedColors, type SmdLedColor } from "@/schematic/smd-led"
import { partLayout } from "@/schematic/part-label"
import { casesOf } from "@/schematic/part-standard"
import preview from "../../../.storybook/preview"
import { BicolourLed } from "./BicolourLed"
import { caseControl, whenCustom } from "./case-controls"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { PartLabel } from "./PartLabel"
import { ledHaloRadius, ledUnit } from "./smd-led-detail"

type Controls = LabelControls & {
  onA: boolean; currentA: number; vfA: number; colorA: SmdLedColor
  onB: boolean; currentB: number; vfB: number; colorB: SmdLedColor
  brightnessA: number; brightnessB: number
  package: string; width: number; height: number; angle: number; label: string; zoom: number; tier: "auto" | Tier
}

const colors = Object.keys(smdLedColors) as SmdLedColor[]
const defaults: Controls = {
  onA: comChannels.a.on, currentA: comChannels.a.current, vfA: comChannels.a.vf, colorA: comChannels.a.color,
  onB: comChannels.b.on, currentB: comChannels.b.current, vfB: comChannels.b.vf, colorB: comChannels.b.color,
  brightnessA: 50, brightnessB: 50, package: "PLCC-4", width: 2.8, height: 3.5, angle: 0, ...labelDefaults, label: "COM", zoom: 300, tier: "auto",
}

function channels(rendered: Controls, manual = false) {
  const args = { ...rendered, colorA: rendered.colorA ?? defaults.colorA, colorB: rendered.colorB ?? defaults.colorB }
  const a = channelLight({ color: args.colorA, on: args.onA, current: args.currentA, vf: args.vfA }, manual ? args.brightnessA : undefined)
  const b = channelLight({ color: args.colorB, on: args.onB, current: args.currentB, vf: args.vfB }, manual ? args.brightnessB : undefined)
  return { a, b }
}

const percentage = (level: number) => +(level * 100).toFixed(2) + "%"

function Sample({ args, manual = false }: { args: Controls; manual?: boolean }) {
  const { angle, label } = args
  const within = (size: number) => Math.min(4, Math.max(.5, size))
  const { width, height } = casesOf("BicolourLed")[args.package] ?? { width: within(args.width), height: within(args.height) }
  const cell = GRID * args.zoom / 100
  const scale = cell / MM_PER_CELL
  const tier = args.tier === "auto" ? partTier("BicolourLed", cell) : args.tier
  const { a, b } = channels(args, manual)
  const caption = tier === "full" ? externalLabel(label, args) : undefined
  const { left, right, top, bottom, print } = partLayout(width, height, angle, caption)
  const unit = ledUnit(height, width)
  const haloRadius = ledHaloRadius(cell, unit)
  const halo = unit * haloRadius
  const w = Math.max(GRID, (right - left + 2 * Math.max(0, halo - Math.min(right, -left))) * scale + 8)
  const h = Math.max(GRID, (bottom - top + 2 * Math.max(0, halo - Math.min(bottom, -top))) * scale + 8)
  const name = [caption?.text || "Bicolour LED", args.onA ? "A " + a.color + " " + percentage(a.level) : "A off", args.onB ? "B " + b.color + " " + percentage(b.level) : "B off", tier].join(", ")
  return <svg role="img" aria-label={name} className="overflow-visible" width={w} height={h}
    viewBox={[(left + right - w / scale) / 2, (top + bottom - h / scale) / 2, w / scale, h / scale].join(" ")}>
    <BicolourLed {...{ width, height, angle, tier, a, b, haloRadius }} />
    <PartLabel print={print} />
  </svg>
}

function Preview(args: Controls) {
  return <Sample args={args} />
}

const current = { type: "range", min: 0, max: maxChannelCurrent, step: .01 } as const
const voltage = { type: "number", min: 1.6, max: 3.6, step: .01 } as const
const dimension = { type: "number", min: .5, max: 4, step: .01 } as const
const hidden = { table: { disable: true } }
const meta = preview.meta({
  title: "Field/Indicators/BicolourLed",
  component: Preview,
  parameters: { controls: controlsFor("BicolourLed") },
  args: defaults,
  argTypes: {
    onA: { name: "A on", control: "boolean", description: "Switch the first emitter without changing its settings." },
    currentA: { if: { arg: "onA" }, name: "A current (mA)", control: current, description: "Set the current through the first emitter." },
    vfA: { if: { arg: "onA" }, name: "A forward voltage (V)", control: voltage, description: "Choose the light response for the first emitter." },
    colorA: { if: { arg: "onA" }, name: "A colour", options: colors, control: "select", description: "Set the first contribution to the lens colour." },
    onB: { name: "B on", control: "boolean", description: "Switch the second emitter without changing its settings." },
    currentB: { if: { arg: "onB" }, name: "B current (mA)", control: current, description: "Set the current through the second emitter." },
    vfB: { if: { arg: "onB" }, name: "B forward voltage (V)", control: voltage, description: "Choose the light response for the second emitter." },
    colorB: { if: { arg: "onB" }, name: "B colour", options: colors, control: "select", description: "Set the second contribution to the lens colour." },
    brightnessA: hidden, brightnessB: hidden,
    package: caseControl("BicolourLed"),
    width: { ...whenCustom, name: "Width (mm)", control: dimension, description: "Set the horizontal span before rotation." },
    height: { ...whenCustom, name: "Height (mm)", control: dimension, description: "Include both rows of contacts." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the package in place." },
    showLabel: labelToggle, label: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the LED body and its label together.", control: { type: "range", min: 10, max: 300, step: 1 } },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-bicolour]")).toHaveLength(1)
  },
})

function Readings({ args, manual }: { args: Controls; manual?: boolean }) {
  const { a, b } = channels(args, manual)
  const milliamps = [args.onA ? args.currentA : 0, args.onB ? args.currentB : 0]
  return <figure className="grid justify-items-center gap-5 p-4 text-sm tabular-nums">
    <Sample args={args} manual={manual} />
    <figcaption className="grid gap-1">
      {[a, b].map((channel, i) => <div key={i} data-channel={i ? "B" : "A"}>
        {i ? "B" : "A"} {(i ? args.onB : args.onA) ? channel.color : "off"}, {percentage(channel.level)}
        {!manual && `, ${milliamps[i]} mA, ${channel.mcd?.toFixed(2)} mcd`}
      </div>)}
    </figcaption>
  </figure>
}

export const Current = meta.story({
  args: { onB: true, currentA: 1 },
  render: args => <Readings args={args} />,
})

const manual = { control: { type: "range", min: 0, max: 100, step: 1 }, table: { disable: false } } as const
export const Brightness = meta.story({
  name: "Manual brightness",
  parameters: { controls: { include: [...(controlsFor("BicolourLed").include ?? []), "A brightness (%)", "B brightness (%)"] } },
  args: { onB: true, brightnessB: 25 },
  argTypes: {
    currentA: hidden, currentB: hidden, vfA: hidden, vfB: hidden,
    brightnessA: { ...manual, if: { arg: "onA" }, name: "A brightness (%)", description: "Set the first light level directly." },
    brightnessB: { ...manual, if: { arg: "onB" }, name: "B brightness (%)", description: "Set the second light level directly." },
  },
  render: args => <Readings args={args} manual />,
})

const comparison = { controls: { disable: true } }
function Strip({ samples }: { samples: [string, Partial<Controls>][] }) {
  return <div className="flex flex-wrap items-end justify-center gap-6 p-4 text-xs tabular-nums">
    {samples.map(([name, sample]) => <figure key={name} className="grid justify-items-center gap-3">
      <div className="grid min-h-32 place-items-center"><Sample args={{ ...defaults, showLabel: false, ...sample }} /></div>
      <figcaption>{name}</figcaption>
    </figure>)}
  </div>
}

export const Palette = meta.story({
  parameters: comparison,
  render: () => <Strip samples={colors.map(colorA => [colorA.replace("-", " "), { colorA, zoom: 180 }])} />,
})

export const Orientation = meta.story({
  parameters: comparison,
  render: () => <Strip samples={[0, 37.5, 90, 180, 270, 315].map(angle => [angle + "°", { angle, showLabel: true, zoom: 200 }])} />,
})

export const Detail = meta.story({
  name: "Zoom", parameters: comparison,
  render: () => <Strip samples={[100, 20, 10].map(zoom => [zoom + "%", { zoom, onB: true }])} />,
})

export const Discovery = meta.story({
  name: "Discovery LD1", parameters: comparison,
  render: () => <Strip samples={[["Off", { onA: false }], ["At rest", {}], ["Communication", { onA: false, onB: true }]]} />,
})

export const Nucleo = meta.story({
  name: "Nucleo LD4", parameters: comparison,
  render: () => <Strip samples={[
    ["Off", { onA: false }], ["USB ready", {}], ["Communication", { onA: false, onB: true }], ["Error", { onB: true }],
  ]} />,
})
