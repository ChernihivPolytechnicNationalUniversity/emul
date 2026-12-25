import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["rcwl-1601"], main: "T", width: 42, height: 18,
  frame: { x: -3.13, y: -3.87, width: 45.72, height: 22.86 },
  print: [
    { kind: "BoardText", text: "RCWL-1601", x: 21, y: 1.1, size: 1.55 },
    { kind: "BoardLogo", logo: "rcwl", x: 21, y: 5.6 },
    { kind: "BoardText", text: "T", x: 3.2, y: 16.5, size: 1.6 },
    { kind: "BoardText", text: "R", x: 38.8, y: 16.5, size: 1.6 },
  ],
  parts: [
    { ref: "T", kind: "UltrasonicTransducer", x: 8.35, y: 9, package: "Ø 16" },
    { ref: "R", kind: "UltrasonicTransducer", x: 33.65, y: 9, package: "Ø 16" },
    { ref: "J1", kind: "PinHeader", x: 21, y: 16.45, side: "Right", showName: false, nameSize: 1.2 },
  ],
  soon: [],
} satisfies BoardLayout)
