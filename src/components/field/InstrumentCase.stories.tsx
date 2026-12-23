import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { printScale } from "@/schematic/part-label"
import { caseSizes } from "@/schematic/part-standard"
import preview from "../../../.storybook/preview"
import { InstrumentCase } from "./InstrumentCase"
import { angleControl } from "./label-controls"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { examples, millimetres, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & {
  width: number
  height: number
  showPrint: boolean
  first: string
  second: string
  printX: number
  printY: number
  printScale: number
  printAngle: number
}

const [width, height] = caseSizes.InstrumentCase["TOL-18627"]
const defaults: Controls = {
  ...sampleDefaults, width, height, showPrint: true, first: "Logic Analyzer", second: "24MHz 8CH",
  printX: 0, printY: 0, printScale, printAngle: 0, caption: "LA1", labelSize: 2, zoom: 60,
}

function Preview(args: Controls) {
  const print = args.showPrint ? { first: args.first, second: args.second, x: args.printX, y: args.printY, scale: args.printScale, angle: args.printAngle } : undefined
  return <PartSample kind="InstrumentCase" title="Instrument case" size={args} args={args}>
    {({ name, angle, tier, label }) => <InstrumentCase {...{ name, angle, tier, label, print }} width={args.width} height={args.height} />}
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
    width: { name: "Width (mm)", control: millimetres(5, 200), description: "Set the case from the USB end to the header end." },
    height: { name: "Height (mm)", control: millimetres(5, 200), description: "Set the case across before rotation." },
    showPrint: { name: "Show print", control: "boolean", description: "Hide both lines and keep their settings." },
    first: { name: "First line", control: "text", if: printing, description: "Print the name of the instrument." },
    second: { name: "Second line", control: "text", if: printing, description: "Add a smaller line below the name." },
    printX: { name: "Print X (%)", control: shift, if: printing, description: "Shift the print along the label plate." },
    printY: { name: "Print Y (%)", control: shift, if: printing, description: "Shift the print across the label plate." },
    printScale: { name: "Print scale (%)", control: { type: "range", min: 25, max: 100, step: 1 }, if: printing, description: "Scale both lines inside the plate." },
    printAngle: { name: "Print angle (°)", control: angleControl, if: printing, description: "Turn the marking relative to the case." },
    ...sampleControls("Turn the case with its marking.", { min: 5, max: 300 }),
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-instrument-case]")).toHaveLength(1)
  },
})

const strip = (samples: [string, Partial<Controls>][]) =>
  <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Orientation = meta.story({
  parameters: examples,
  render: () => strip([["Header right", {}], ["Header left", { angle: 180, printAngle: 180 }], ["Header down", { angle: 90 }]]),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([90, 35, 7].map(zoom => [zoom + "%", { zoom }])),
})
