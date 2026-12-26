import { BoardPreview } from "@/docs/BoardAssembly"
import { expect, waitFor } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardLine, CombinedPrint } from "./PrintPreview"
import { printControls, printDefaults } from "./print-controls"
import { PrintSample } from "./PrintSample"
import { marks } from "@/schematic/boards/uno-print"

const meta = preview.meta({
  title: "Field/Boards/BoardLine",
  component: BoardLine,
  args: { showLine: true, length: 12, stroke: .24, ...printDefaults },
  argTypes: {
    showLine: { name: "Show line", description: "Hide or restore the line without changing its length.", control: "boolean" },
    length: { name: "Line length (mm)", if: { arg: "showLine" }, description: "Set the length of the printed line.", control: { type: "range", min: .1, max: 60, step: .01 } },
    stroke: { name: "Line width (mm)", if: { arg: "showLine" }, description: "Set the thickness of the printed line.", control: { type: "range", min: .05, max: 5, step: .01 } },
    ...printControls("showLine"),
  },
})

export const Playground = meta.story({})

export const Combined = meta.story({
  name: "Combined print",
  args: { dx: 7 },
  render: args => <CombinedPrint {...args} />,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-silk-role]")).toHaveLength(3)
  },
})

const examples = { controls: { disable: true } }

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className="flex flex-wrap items-center justify-center gap-4 text-center text-xs text-muted-foreground">
    {[2, 4, 8].map(px => <figure key={px}>
      <PrintSample label={"Print at " + px + " pixels per millimetre"} marks={marks} px={px} window={[28, 6, 36.25, 22]} />
      <figcaption>{px} px/mm</figcaption>
    </figure>)}
  </div>,
})

export const ArduinoUno = meta.story({
  name: "Arduino Uno",
  parameters: examples,
  render: () => <BoardPreview model="arduino-uno" />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll("[data-part=PinHeader]")).toHaveLength(5))
    await expect(canvasElement.querySelectorAll("[data-silk-role=logo]")).toHaveLength(2)
  },
})
