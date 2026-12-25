import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["lcd-1602"], main: "GLASS", width: 80, height: 37.6,
  frame: { x: 2.92, y: 2.5, width: 73.66, height: 30.48 },
  print: [
    { kind: "BoardText", text: "1", x: 6, y: 2.4, size: 2 },
    { kind: "BoardText", text: "16", x: 48.8, y: 2.4, size: 2 },
  ],
  parts: [
    { ref: "GLASS", kind: "DisplayPanel", x: 40.55, y: 19.4, bind: "GLASS", package: "16 × 2 LCD" },
    { ref: "16-pin header", kind: "PinHeader", x: 27.05, y: 2.5, side: "Left", showName: false, nameSize: 1, numbers: true },
  ],
  soon: [],
} satisfies BoardLayout)
