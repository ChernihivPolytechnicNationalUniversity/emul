import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { dcExamples } from "./connector-examples"
import { DcConnectorPreview } from "./ConnectorPreview"

const meta = preview.meta({
  title: "Field/DcConnector",
  component: DcConnectorPreview,
  args: { parts: dcExamples.dc5521, initial: false },
  argTypes: {
    parts: { description: "Positions are in grid cells." },
    initial: { description: "Starts with the cable plugged in when enabled." },
  },
})

export const Dc5521 = meta.story({
  play: async ({ canvasElement, userEvent }) => {
    const dc = canvasElement.querySelector<SVGGElement>("[data-dc]")!
    await expect(dc.dataset.plugged).toBe("false")
    await userEvent.click(dc)
    await expect(dc.dataset.plugged).toBe("true")
  },
})

export const Plugged = meta.story({ args: { initial: true } })

export const AllKinds = meta.story({
  args: { parts: dcExamples.allKinds },
})

export const FourSides = meta.story({
  args: { parts: dcExamples.fourSides },
})
