import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, bare: true, models: ["mq303b", "mq316"], main: "SENSOR", width: 10.16, height: 17.78,
  print: [],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 5.08, y: 5.08, angle: 135, package: "Ø 9.4" },
    { ref: "J1", kind: "PinHeader", x: 5.08, y: 12.7, side: "Left", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
