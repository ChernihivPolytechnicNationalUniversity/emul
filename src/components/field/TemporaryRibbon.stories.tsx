import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { TemporaryRibbonPreview } from "./TemporaryRibbonPreview"
import { turnControl } from "./label-controls"

const meta = preview.meta({
  title: "Field/Connectors/TemporaryRibbon",
  component: TemporaryRibbonPreview,
  args: { rotation: 0, zoom: 150 },
  argTypes: {
    initial: { table: { disable: true } },
    rotation: { ...turnControl, description: "Turn the connector clockwise and keep the labels upright." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 5, max: 600, step: 5 },
      description: "Zoom out to hide small labels while keeping the contacts selectable." },
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, userEvent }) => {
    await expect(canvas.getAllByRole("button")).toHaveLength(40)
    if (!globals.exercise) return
    const contact = canvas.getByRole("button", { name: /^P15-35,/ })
    await userEvent.click(contact)
    await expect(canvas.getByRole("status")).toHaveTextContent("P15-35 LCD_PWM PA3")
    await userEvent.click(contact)
    await expect(canvas.queryByRole("status")).toBeNull()
  },
})

export const Pinout = meta.story({
  name: "P15 FFC on Open746I-C",
  args: { initial: "P15-40" },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("P15-40 TP_INT PD7")
  },
})
