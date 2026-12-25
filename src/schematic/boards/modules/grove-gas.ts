import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["grove-mq-2", "grove-mq-5"], main: "SENSOR", width: 41.93, height: 23.85,
  frame: { x: 5.41, y: 0.495, width: 35.56, height: 22.86 },
  print: [],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 21.92, y: 11.925, package: "Ø 19" },
    { ref: "R1", kind: "Trimmer", x: 36.5, y: 11.925, bind: "R1", package: "TC33X" },
    { ref: "J2", kind: "PinHeader", x: 5.41, y: 11.925, side: "Right", showName: false, nameSize: 1.1 },
  ],
  soon: [],
} satisfies BoardLayout)
