import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["parallax-ping"], main: "T", width: 46, height: 22,
  frame: { x: -2.4, y: -0.92, width: 50.8, height: 25.4 },
  print: [
    { kind: "BoardText", text: "28015", x: 0.7, y: 1.2, size: 1.2, anchor: "start", block: "28015" },
    { kind: "BoardText", text: "www.parallax.com", x: 23, y: 1.5, size: 1.2 },
    { kind: "BoardText", text: "REV C", x: 0.7, y: 2.8, size: 1.05, anchor: "start", block: "28015" },
    { kind: "BoardText", text: "©2011", x: 8.3, y: 20.6, size: 1.28 },
    { kind: "BoardText", text: "ACT", x: 23, y: 5.4, size: 1.15 },
    { kind: "BoardLogo", logo: "parallax", x: 23, y: 7.65 },
    { kind: "BoardLogo", logo: "ping", x: 23, y: 10.95 },
  ],
  parts: [
    { ref: "T", kind: "UltrasonicTransducer", x: 9.6, y: 9.9, package: "Ø 16" },
    { ref: "R", kind: "UltrasonicTransducer", x: 36.4, y: 9.9, package: "Ø 16" },
    { ref: "ACT", kind: "SmdLed", x: 23, y: 3.7, angle: 90, bind: "ACT", color: "green", length: 1.6 },
    { ref: "J1", kind: "PinHeader", x: 23, y: 19.4, side: "Right", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
