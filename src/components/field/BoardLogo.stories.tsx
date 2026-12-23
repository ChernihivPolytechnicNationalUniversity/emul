import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardLogo } from "./PrintPreview"
import { printControls, printDefaults } from "./print-controls"
import { PrintSample } from "./PrintSample"
import { unoPrint } from "@/schematic/boards/uno-print"

const meta = preview.meta({
  title: "Field/Boards/BoardLogo",
  component: BoardLogo,
  args: { symbol: true, files: undefined, symbolHeight: 4, ...printDefaults },
  argTypes: {
    symbol: { name: "Show logo", description: "Hide or restore the emblem.", control: "boolean" },
    files: { name: "SVG file", if: { arg: "symbol" }, description: "Choose one local, static SVG. Use Reset controls to restore the original logo.", control: { type: "file", accept: ".svg,image/svg+xml" } },
    symbolHeight: { name: "Logo height (mm)", if: { arg: "symbol" }, description: "Resize the emblem while preserving its proportions.", control: { type: "range", min: 1, max: 12, step: .1 } },
    ...printControls,
  },
})

export const Playground = meta.story({})

const examples = { controls: { disable: true } }

export const Overlap = meta.story({
  name: "Under a header",
  parameters: examples,
  render: () => <div className="flex flex-wrap justify-center gap-6 text-center text-xs text-muted-foreground">
    {[false, true].map(headers => <figure key={String(headers)}>
      <PrintSample label={headers ? "Header fitted" : "Print only"} marks={[{ ...unoPrint.Arduino, x: 30, y: 5 }]}
        headers={headers} names={false} px={17} window={[20.066, -.5, 20.32, 11]} />
      <figcaption>{headers ? "Header fitted" : "Print only"}</figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    const logo = canvasElement.querySelectorAll('[data-silk-role="logo"]')[1]
    const bank = canvasElement.querySelector('[data-bank="IOH"]')!
    await expect(logo.compareDocumentPosition(bank) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(logo.getBoundingClientRect().top).toBeLessThan(bank.getBoundingClientRect().bottom)
  },
})
