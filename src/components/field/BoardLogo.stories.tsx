import { expect } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardLogo, type LogoChoice } from "./PrintPreview"
import { printControls, printDefaults } from "./print-controls"
import { PrintSample } from "./PrintSample"
import { unoPrint } from "@/schematic/boards/uno-print"

const logoNames: Record<LogoChoice, string> = {
  epsilon: "εmul",
  espressif: "Espressif",
  fcc: "FCC",
  ce: "CE",
  wifi: "Wi-Fi",
  arduino: "Arduino",
  unoR3: "Uno R3",
  raspberryPi: "Raspberry Pi",
  bouffaloLab: "Bouffalo Lab",
  sipeed: "Sipeed",
  wemosD1: "WeMos D1",
  st: "ST",
  stRounded: "ST, rounded",
  stClosed: "ST, closed",
  nucleo: "Nucleo",
  netduino: "Netduino",
  wave: "Waveshare",
  registered: "Registered mark",
  esd: "ESD",
  esdOutline: "ESD, outline",
  leadFree: "Lead free",
  crossedBin: "Crossed-out bin",
  centrePositive: "Centre positive",
  rcwl: "RCWL",
  parallax: "Parallax",
  ping: "PING)))",
  jsn: "JSN",
  adafruit: "Adafruit",
  waveCloud: "Waveshare cloud",
  dfrobotHead: "DFRobot",
  dfrobotGas: "DFRobot gas",
  resetArrow: "D1 mini reset arrow",
  usbArrow: "D1 mini USB arrow",
  flashArrow: "D1 mini flash arrow",
  turnArrow: "Turn clockwise",
}

const meta = preview.meta({
  title: "Field/Boards/BoardLogo",
  component: BoardLogo,
  args: { symbol: true, logo: "epsilon", files: undefined, symbolHeight: 4, ...printDefaults },
  argTypes: {
    symbol: { name: "Show logo", description: "Hide or restore the emblem.", control: "boolean" },
    logo: { name: "Logo", if: { arg: "symbol" }, description: "Choose a logo that boards and modules can print.", options: Object.keys(logoNames), control: { type: "select", labels: logoNames } },
    files: { name: "SVG file", if: { arg: "symbol" }, description: "Choose one local, static SVG. Use Reset controls to return to the chosen logo.", control: { type: "file", accept: ".svg,image/svg+xml" } },
    symbolHeight: { name: "Logo height (mm)", if: { arg: "symbol" }, description: "Resize the emblem while preserving its proportions.", control: { type: "range", min: 1, max: 12, step: .1 } },
    ...printControls("symbol"),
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
