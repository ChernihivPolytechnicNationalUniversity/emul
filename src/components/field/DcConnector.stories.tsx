import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { cableControls, dcExamples } from "./connector-examples"
import { DcConnectorPreview } from "./ConnectorPreview"

const meta = preview.meta({
  title: "Field/Connectors/DcConnector",
  component: DcConnectorPreview,
  render: args => <DcConnectorPreview key={String(args.initial)} {...args} />,
  args: { connector: "dc5521", side: "left", zoom: 100, initial: false },
  argTypes: {
    connector: { name: "Connector", options: ["dc5521", "dc35135"], control: "select", description: "Match a 5.5 or 3.5 mm barrel. The 2.1 and 2.5 mm bores look the same from above." },
    ...cableControls,
    parts: { table: { disable: true } },
    initial: { name: "Plugged in at start", control: "boolean", description: "Change the starting state and reset the cable." },
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const dc = canvasElement.querySelector<SVGGElement>("[data-dc]")!
    await expect(dc.dataset.plugged).toBe("false")
    await userEvent.click(dc)
    await expect(dc.dataset.plugged).toBe("true")
  },
})

export const Plugged = meta.story({ args: { initial: true } })

export const AllKinds = meta.story({
  name: "Barrel sizes",
  args: { parts: dcExamples.allKinds },
})

export const FourSides = meta.story({
  name: "Board edges",
  args: { parts: dcExamples.fourSides },
})
