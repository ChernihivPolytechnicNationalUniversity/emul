import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["lcd7-f"], main: "PANEL", width: 164.9, height: 124.27,
  frame: { x: -0.1, y: 8.625, width: 165.1, height: 101.6 },
  print: [],
  parts: [
    { ref: "PANEL", kind: "DisplayPanel", x: 82.45, y: 60.625, bind: "PANEL", package: '7" TFT' },
    { ref: "CABLE", kind: "FfcTail", x: 105.31, y: 0.624, cable: 1.778 },
    { ref: "FFC", kind: "PinHeader", x: 105.31, y: -0.265, showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
