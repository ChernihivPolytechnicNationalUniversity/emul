import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["oled-ssd1306-i2c-32"], main: "GLASS", width: 38.8, height: 12,
  frame: { x: -1.04, y: -0.35, width: 38.1, height: 12.7 },
  print: [],
  parts: [
    { ref: "GLASS", kind: "DisplayPanel", x: 20.8, y: 6, bind: "GLASS", package: '0.91" OLED' },
    { ref: "J1", kind: "PinHeader", x: 1.5, y: 6, side: "Right", showName: false, nameSize: 1 },
  ],
  soon: [],
} satisfies BoardLayout)
