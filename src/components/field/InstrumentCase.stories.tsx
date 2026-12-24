import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { turnedPrint } from "@/schematic/boards/marking"
import type { ChannelRow } from "@/schematic/instrument-case"
import { printScale, readable } from "@/schematic/part-label"
import preview from "../../../.storybook/preview"
import { InstrumentCase } from "./InstrumentCase"
import { angleControl } from "./label-controls"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { examples, millimetres, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & {
  width: number
  height: number
  mirror: boolean
  showPrint: boolean
  first: string
  second: string
  printX: number
  printY: number
  printScale: number
  printAngle: number
  channels: string
}

const defaults: Controls = {
  ...sampleDefaults, width: 54.7, height: 27.4, mirror: false, showPrint: true, first: "Logic Analyzer", second: "8CH 24MHz",
  printX: -100, printY: 0, printScale, printAngle: 0, channels: "CH0/CH1, CH2/CH3, CH4/CH5, CH6/CH7, GND/GND", caption: "LA1", labelSize: 2, zoom: 60,
}

const channelRows = (text: string) => text.split(",").filter(row => row.trim()).map((row): ChannelRow => {
  const [left, right] = row.split("/")
  return [left, right]
})

function Preview(args: Controls) {
  const upright = { first: args.first, second: args.second, x: args.printX, y: args.printY, scale: args.printScale, angle: readable(args.angle) }
  const print = args.showPrint ? turnedPrint(upright, args.printAngle) : undefined
  return <PartSample kind="InstrumentCase" title="Instrument case" size={args} args={args}>
    {({ name, angle, tier, label }) => <InstrumentCase {...{ name, angle, tier, label, print }} channels={channelRows(args.channels)} width={args.width} height={args.height} mirror={args.mirror} />}
  </PartSample>
}

const printing = { arg: "showPrint" }
const shift = { type: "range", min: -100, max: 100, step: 1 } as const

const meta = preview.meta({
  title: "Field/Mechanical/InstrumentCase",
  component: Preview,
  parameters: { controls: controlsFor("InstrumentCase") },
  args: defaults,
  argTypes: {
    width: { name: "Width (mm)", control: millimetres(5, 200), description: "Set the length from the USB end to the outer edge of the header." },
    height: { name: "Height (mm)", control: millimetres(5, 200), description: "Set the case across before rotation." },
    mirror: { name: "Mirror", control: "boolean", description: "Move the header to the other end. The print stays readable." },
    showPrint: { name: "Show print", control: "boolean", description: "Hide both lines and keep their settings." },
    first: { name: "First line", control: "text", if: printing, description: "Print the name of the instrument. A long name takes two lines." },
    second: { name: "Second line", control: "text", if: printing, description: "Add a smaller line below the name." },
    printX: { name: "Print X (%)", control: shift, if: printing, description: "Shift the print along the space before the channel names." },
    printY: { name: "Print Y (%)", control: shift, if: printing, description: "Shift the print across the label plate." },
    printScale: { name: "Print scale (%)", control: { type: "range", min: 25, max: 100, step: 1 }, if: printing, description: "Scale both lines inside the plate." },
    printAngle: { name: "Print angle (°)", control: angleControl, if: printing, description: "Turn the marking away from its readable position." },
    channels: { name: "Channel names", control: "text", description: "Name the contacts by rows, such as CH0/CH1. Separate rows with commas. Leave empty for a plain label." },
    ...sampleControls("Turn the case. The marking stays readable.", { min: 5, max: 300 }),
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-instrument-case]")).toHaveLength(1)
    await expect(Array.from(canvasElement.querySelectorAll('[data-feature="channel"]'), name => name.textContent)).toEqual(
      ["CH1", "CH3", "CH5", "CH7", "GND", "CH0", "CH2", "CH4", "CH6", "GND"])
  },
})

const strip = (samples: [string, Partial<Controls>][]) =>
  <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Orientation = meta.story({
  parameters: examples,
  render: () => strip([["Header right", {}], ["Header left", { angle: 180 }], ["Header down", { angle: 90 }], ["Mirrored", { mirror: true }]]),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([90, 35, 7].map(zoom => [zoom + "%", { zoom }])),
})
