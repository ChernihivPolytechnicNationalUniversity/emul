import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["lcd-1602-i2c"], main: "GLASS", width: 86, height: 36,
  frame: { x: 2, y: 6.57, width: 81.28, height: 22.86 },
  print: [],
  parts: [
    { ref: "GLASS", kind: "DisplayPanel", x: 46.55, y: 17.8, bind: "GLASS", package: "16 × 2 LCD" },
    { ref: "J1", kind: "PinHeader", x: 2, y: 18, side: "Right", showName: false, nameSize: 1 },
  ],
  soon: [],
} satisfies BoardLayout)
