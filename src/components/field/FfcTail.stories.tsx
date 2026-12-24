import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { lcd7f } from "@/schematic/components/lcd7-f"
import { ffcContacts, ffcSize } from "@/schematic/ffc-tail"
import type { Header } from "@/schematic/pin-header"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import preview from "../../../.storybook/preview"
import { FfcTail } from "./FfcTail"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { PinHeader } from "./PinHeader"
import { examples, millimetres, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & { cableMm: number }

const defaults: Controls = { ...sampleDefaults, cableMm: 20, caption: "FFC", labelSize: 2, zoom: 70 }

function Preview(args: Controls) {
  return <PartSample kind="FfcTail" title="Flat cable" size={ffcSize(args.cableMm)} args={args}>
    {({ name, angle, tier, label }) => <FfcTail {...{ name, angle, tier, label }} cable={args.cableMm} />}
  </PartSample>
}

const meta = preview.meta({
  title: "Field/Connectors/FfcTail",
  component: Preview,
  parameters: { controls: controlsFor("FfcTail") },
  args: defaults,
  argTypes: {
    cableMm: { name: "Cable length (mm)", control: { ...millimetres(1, 200), step: .001 }, description: "Measure the cable between the module and the contact plate." },
    ...sampleControls("Turn the cable with its contact plate.", { min: 10, max: 300 }),
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-ffc-tail]")).toHaveLength(1)
  },
})

const strip = (samples: [string, Partial<Controls>][]) =>
  <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Lengths = meta.story({
  parameters: examples,
  render: () => strip([4, 20, 40].map(cableMm => [cableMm + " mm", { cableMm, zoom: 50 }])),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([120, 35, 12].map(zoom => [zoom + "%", { zoom }])),
})

const lcdHeader: Header = {
  name: "FFC", orientation: "Horizontal", layout: "individual", rows: [lcd7f.pins.slice(20), lcd7f.pins.slice(0, 20)],
}
const lcdCable = 4

export const Lcd = meta.story({
  name: "7-inch LCD contacts", parameters: examples,
  render: () => {
    const contacts = ffcContacts(lcdCable)
    const y = (contacts[0].y + contacts[39].y) / 2
    return <PartSample kind="FfcTail" title="LCD flat cable" size={ffcSize(lcdCable)} args={{ ...defaults, showLabel: false, zoom: 100 }}>
      {({ name, tier }) => <>
        <FfcTail name={name} tier={tier} cable={lcdCable} />
        <g transform={`translate(0 ${y})`}><PinHeader header={lcdHeader} grid={MM_PER_CELL} centered caption="" /></g>
      </>}
    </PartSample>
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-pin]")).toHaveLength(40)
    const centre = (selector: string) => {
      const { x, y, width, height } = canvasElement.querySelector(selector)!.getBoundingClientRect()
      return { x: x + width / 2, y: y + height / 2 }
    }
    const [first, last] = [1, 40].map(pin => centre(`[data-pin="${pin}"] [data-marker]`))
    await expect(first.x).toBeLessThan(last.x)
    await expect(first.y).toBeLessThan(last.y)
  },
})
