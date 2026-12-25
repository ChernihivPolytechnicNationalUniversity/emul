import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["hc-sr04", "hc-sr04-slow"], main: "T", width: 45, height: 20,
  frame: { x: -1.63, y: -1.92, width: 48.26, height: 22.86 },
  print: [
    { kind: "BoardText", text: "HC-SR04", x: 22.5, y: 7.3, size: 1.7 },
    { kind: "BoardText", text: "T", x: 3.87, y: 18.1, size: 1.6 },
    { kind: "BoardText", text: "R", x: 41.13, y: 18.1, size: 1.6 },
  ],
  parts: [
    { ref: "T", kind: "UltrasonicTransducer", x: 9.15, y: 10, package: "Ø 16" },
    { ref: "R", kind: "UltrasonicTransducer", x: 35.85, y: 10, package: "Ø 16" },
    { ref: "Y1", kind: "Crystal", x: 22.5, y: 2.82, width: 10.9, height: 4.65, form: "Metal" },
    { ref: "J1", kind: "PinHeader", x: 22.5, y: 18.4, side: "Right", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
