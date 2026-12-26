import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["fc22-mq-2"], main: "SENSOR", width: 32, height: 20,
  frame: { x: 1.65, y: 1.11, width: 30.48, height: 17.78 },
  print: [
    { kind: "BoardText", text: "Flying-Fish", x: 7.1, y: 10, size: 1.8, angle: 270 },
  ],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 19.8, y: 10, package: "Ø 19" },
    { ref: "J1", kind: "PinHeader", x: 1.65, y: 10, side: "Right", showName: false, nameSize: 1.1 },
  ],
  soon: [],
} satisfies BoardLayout)
