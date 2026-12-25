import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, bare: true, models: ["mq-2", "mq-4", "mq-5", "mq-6", "mq-7", "mq-8", "mq-9", "mq131-h", "mq135", "mq136", "mq137", "mq138"], main: "SENSOR", width: 35.56, height: 20.32,
  print: [],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 17.78, y: 10.16, package: "Ø 19" },
    { ref: "J1", kind: "PinHeader", x: 5.08, y: 10.16, side: "Left", showName: false },
    { ref: "J2", kind: "PinHeader", x: 30.48, y: 10.16, side: "Right", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
