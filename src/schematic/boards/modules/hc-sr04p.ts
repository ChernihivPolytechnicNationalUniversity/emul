import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["hc-sr04p"], main: "T", width: 45, height: 20,
  frame: { x: -1.63, y: -2.62, width: 48.26, height: 22.86 },
  print: [
    { kind: "BoardText", text: "HC-SR04", x: 22.5, y: 2.3, size: 1.85 },
    { kind: "BoardText", text: "T", x: 3.87, y: 18.1, size: 1.6 },
    { kind: "BoardText", text: "R", x: 41.13, y: 18.1, size: 1.6 },
  ],
  parts: [
    { ref: "T", kind: "UltrasonicTransducer", x: 9, y: 9.35, package: "Ø 16" },
    { ref: "R", kind: "UltrasonicTransducer", x: 36, y: 9.35, package: "Ø 16" },
    { ref: "J1", kind: "PinHeader", x: 22.5, y: 17.7, side: "Right", showName: false, mounting: "Right angle" },
  ],
  soon: [],
} satisfies BoardLayout)
