import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardText } from "./PrintPreview"
import { printControls, printDefaults } from "./print-controls"
import { PrintSample } from "./PrintSample"
import { marks, unoGrounds } from "@/schematic/boards/uno-print"

const meta = preview.meta({
  title: "Field/Boards/BoardText",
  component: BoardText,
  args: { showText: true, text: "DIGITAL", textSize: 2, anchor: "middle", inverse: true, ...printDefaults },
  argTypes: {
    showText: { name: "Show text", description: "Hide or restore the lettering and its plate together.", control: "boolean" },
    text: { name: "Text", if: { arg: "showText" }, description: "Write a caption for the board.", control: "text" },
    textSize: { name: "Text size (mm)", if: { arg: "showText" }, description: "Resize the text and its backing together.", control: { type: "range", min: .5, max: 10, step: .01 } },
    anchor: { name: "Align text", if: { arg: "showText" }, description: "Choose which end of the text stays at its position.", options: ["start", "middle", "end"], control: "inline-radio" },
    inverse: { name: "Show plate", if: { arg: "showText" }, description: "Put a solid background behind the letters, as on the Uno GND labels.", control: "boolean" },
    ...printControls("showText"),
  },
})

export const Playground = meta.story({})

const examples = { controls: { disable: true } }

export const Legends = meta.story({
  name: "Group markings",
  parameters: examples,
  render: () => <div className="grid gap-4">
    <PrintSample label="Digital header" marks={marks} headers px={17} window={[17, -1, 51, 12]} />
    <PrintSample label="Power and analog headers" marks={marks} headers px={17} window={[21, 42, 47, 13]} />
  </div>,
  play: async ({ canvasElement }) => {
    for (const name of ["DIGITAL - PWM~", "POWER", "ANALOG IN"]) await expect(canvasElement).toHaveTextContent(name)
  },
})

export const Grounds = meta.story({
  name: "Ground markings",
  parameters: { controls: { include: ["Show text", "Show plate"] } },
  render: ({ showText, inverse }) => {
    const contacts = showText ? Object.values(unoGrounds(inverse)) : []
    return <div className="flex flex-wrap justify-center gap-6 text-center text-xs text-muted-foreground">
      <figure><PrintSample label="Digital GND" marks={contacts} headers px={22} window={[17.526, -.5, 17.78, 10]} /><figcaption>One contact</figcaption></figure>
      <figure><PrintSample label="Power GND" marks={contacts} headers px={22} window={[31.75, 44, 15.24, 10]} /><figcaption>Two contacts, one label</figcaption></figure>
    </div>
  },
  play: async ({ canvasElement, args }) => {
    const pair = canvasElement.querySelectorAll("figure")[1]
    const label = pair.querySelector('[data-contacts="POWER-6 POWER-7"]')
    if (args.showText) {
      await expect(label).toHaveTextContent("GND")
      await expect(label?.querySelectorAll("path")).toHaveLength(args.inverse ? 1 : 0)
    } else await expect(label).toBeNull()
    await expect(pair.querySelectorAll('[data-bank="POWER"] [data-pin]')).toHaveLength(8)
  },
})
