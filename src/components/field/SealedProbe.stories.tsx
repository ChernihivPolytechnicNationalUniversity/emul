import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { probeSize } from "@/schematic/sealed-probe"
import preview from "../../../.storybook/preview"
import { PartSample } from "./part-sample"
import { PartStrip } from "./part-stage"
import { SealedProbe } from "./SealedProbe"
import { examples, millimetres, sampleControls, sampleDefaults, type SampleControls } from "./sample-controls"

type Controls = SampleControls & { cableMm: number; socket: boolean }

const defaults: Controls = { ...sampleDefaults, cableMm: 20, socket: false, caption: "BZ1", labelSize: 2, zoom: 70 }

function Preview(args: Controls) {
  return <PartSample kind="SealedProbe" title="Sealed ultrasonic probe" size={probeSize(args.cableMm, args.socket)} args={args}>
    {({ name, angle, tier, label }) => <SealedProbe {...{ name, angle, tier, label }} cable={args.cableMm} socket={args.socket} />}
  </PartSample>
}

const meta = preview.meta({
  title: "Field/Sensors/SealedProbe",
  component: Preview,
  parameters: { controls: controlsFor("SealedProbe") },
  args: defaults,
  argTypes: {
    cableMm: { name: "Cable length (mm)", control: millimetres(1, 200), description: "Measure the visible cable from the edge of the flange." },
    socket: { name: "Socket", control: "boolean", description: "Put the plug into the two-pin socket of the board." },
    ...sampleControls("Turn the probe with its cable.", { min: 5, max: 300 }),
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-sealed-probe]")).toHaveLength(1)
  },
})

const strip = (samples: [string, Partial<Controls>][]) =>
  <PartStrip samples={samples} render={sample => <Preview {...defaults} showLabel={false} {...sample} />} />

export const Cable = meta.story({
  parameters: examples,
  render: () => strip([["5 mm", { cableMm: 5 }], ["30 mm", { cableMm: 30 }], ["Plugged in", { cableMm: 20, socket: true }], ["Turned 90°", { cableMm: 30, angle: 90 }]]),
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => strip([70, 25, 7].map(zoom => [zoom + "%", { zoom }])),
})
