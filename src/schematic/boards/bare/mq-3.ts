import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, bare: true, models: ["mq-3", "mq-3b", "mq-7b", "mq-9b"], main: "SENSOR", width: 35.56, height: 20.32,
  print: [],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 17.78, y: 10.16, package: "Ø 16.7", plastic: "Red" },
    { ref: "J1", kind: "PinHeader", x: 5.08, y: 10.16, side: "Left", showName: false },
    { ref: "J2", kind: "PinHeader", x: 30.48, y: 10.16, side: "Right", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
