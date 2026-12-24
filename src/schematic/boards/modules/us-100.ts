import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["us-100"], main: "T", width: 48, height: 20,
  frame: { x: 1.14, y: -1.87, width: 45.72, height: 22.86 },
  print: [
    { kind: "BoardText", text: "US-100", x: 3.4, y: 0.9, size: 1.55 },
    { kind: "BoardText", text: "Y401", x: 24, y: 5.8, size: 1.45 },
    { kind: "BoardText", text: "T", x: 3.6, y: 18.2, size: 1.6 },
    { kind: "BoardText", text: "R", x: 44.4, y: 18.2, size: 1.6 },
  ],
  parts: [
    { ref: "T", kind: "UltrasonicTransducer", x: 10.35, y: 10.25, package: "Ø 16" },
    { ref: "R", kind: "UltrasonicTransducer", x: 37.65, y: 10.25, package: "Ø 16" },
    { ref: "Y1", kind: "Crystal", x: 24, y: 2.65, width: 10.9, height: 4.65, form: "Metal", print: { first: "3.200" } },
    { ref: "J1", kind: "PinHeader", x: 24, y: 18.45, side: "Right", showName: false, nameSize: 1.5 },
  ],
  soon: [],
} satisfies BoardLayout)
