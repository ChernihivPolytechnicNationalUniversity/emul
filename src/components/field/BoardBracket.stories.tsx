import { BoardPreview } from "@/docs/BoardAssembly"
import { expect, waitFor } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardBracket } from "./PrintPreview"
import { printControls, printDefaults } from "./print-controls"

const meta = preview.meta({
  title: "Field/Boards/BoardBracket",
  component: BoardBracket,
  args: { showBracket: true, text: "I2S_B", textSize: 1.3, length: 7.77, stroke: .15, arm: .6, lastArm: .6, textGap: .2, textShift: 0, flip: false, ...printDefaults, angle: 90, zoom: 200 },
  argTypes: {
    showBracket: { name: "Show bracket", description: "Hide or restore the line and its caption together.", control: "boolean" },
    text: { name: "Text", if: { arg: "showBracket" }, description: "Name the group.", control: "text" },
    textSize: { name: "Text size (mm)", if: { arg: "showBracket" }, description: "Resize the caption without changing the line.", control: { type: "range", min: .5, max: 10, step: .05 } },
    length: { name: "Bracket length (mm)", if: { arg: "showBracket" }, description: "Set the distance between the outer edges of the arms.", control: { type: "range", min: 1, max: 40, step: .01 } },
    stroke: { name: "Line width (mm)", if: { arg: "showBracket" }, description: "Set the thickness of the line and both arms.", control: { type: "range", min: .05, max: 1, step: .01 } },
    arm: { name: "Arm length (mm)", if: { arg: "showBracket" }, description: "Set how far the arms reach towards the contacts.", control: { type: "range", min: .3, max: 5, step: .1 } },
    lastArm: { name: "Last arm length (mm)", if: { arg: "showBracket" }, description: "Let the arm at the end of the text reach the contacts past a neighbouring bracket.", control: { type: "range", min: .3, max: 5, step: .1 } },
    textGap: { name: "Text gap (mm)", if: { arg: "showBracket" }, description: "Set the clear space between the line and the capital letters.", control: { type: "range", min: .1, max: 3, step: .05 } },
    textShift: { name: "Text shift (mm)", if: { arg: "showBracket" }, description: "Slide the caption along the line, away from a neighbouring bracket that covers some of the same contacts.", control: { type: "range", min: -10, max: 10, step: .1 } },
    flip: { name: "Flip side", if: { arg: "showBracket" }, description: "Point the arms the other way and move the caption across the line.", control: "boolean" },
    ...printControls("showBracket"),
  },
})

export const Playground = meta.story({})

const examples = { controls: { disable: true } }

export const Nucleo = meta.story({
  name: "Nucleo-F429ZI",
  parameters: examples,
  render: () => <BoardPreview model="nucleo-f429zi" />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll("[data-part=PinHeader]")).toHaveLength(4))
  },
})
