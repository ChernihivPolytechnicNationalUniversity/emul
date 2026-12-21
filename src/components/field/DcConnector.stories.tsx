import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { dcExamples } from "./connector-examples"
import { DcConnectorPreview } from "./ConnectorPreview"

const meta = preview.meta({
  title: "Field/Connectors/DcConnector",
  component: DcConnectorPreview,
  render: args => <DcConnectorPreview key={String(args.initial)} {...args} />,
  args: { parts: dcExamples.dc5521, initial: false },
  argTypes: {
    parts: { table: { disable: true } },
    initial: { name: "Plugged in at start", control: "boolean", description: "Change the starting state and reset the cable." },
  },
})

export const Playground = meta.story({
  play: async ({ canvasElement, userEvent }) => {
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
