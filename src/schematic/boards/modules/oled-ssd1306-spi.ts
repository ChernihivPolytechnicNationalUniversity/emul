import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["oled-ssd1306-spi"], main: "GLASS", width: 27.2, height: 28.4,
  frame: { x: -1.64, y: -1.14, width: 30.48, height: 27.94 },
  print: [],
  parts: [
    { ref: "GLASS", kind: "DisplayPanel", x: 13.6, y: 15.25, bind: "GLASS", package: '0.96" OLED' },
    { ref: "J1", kind: "PinHeader", x: 13.6, y: 1.4, side: "Left", showName: false, nameSize: 1 },
  ],
  soon: [],
} satisfies BoardLayout)
