import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["ky-040"], main: "SW1", width: 25.7, height: 18.8,
  frame: { x: 2.78, y: -0.5, width: 20.32, height: 17.78 },
  print: [],
  parts: [
    { ref: "SW1", kind: "PushEncoder", x: 8.85, y: 7.47, angle: 90, bind: "SHAFT", push: "PUSH", shaft: "Knob", detents: 20 },
    { ref: "J1", kind: "PinHeader", x: 23.1, y: 7.12, side: "Left", showName: false, nameSize: 1.1 },
  ],
  soon: [],
} satisfies BoardLayout)
