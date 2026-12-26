import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["gravity-mq-2", "gravity-mq-4", "gravity-mq-5", "gravity-mq-6", "gravity-mq-8"], main: "SENSOR", width: 36.4, height: 26.6,
  frame: { x: 2.52, y: 0.85, width: 30.48, height: 25.4 },
  print: [
    { kind: "BoardLogo", logo: "dfrobotGas", x: 9.4, y: 3 },
    { kind: "BoardLogo", logo: "dfrobotHead", x: 26.4, y: 4 },
    { kind: "BoardLogo", logo: "turnArrow", x: 3, y: 8.7 },
    { kind: "BoardText", text: "MAX", x: 3, y: 8.7, size: 1.2, angle: 270 },
    { kind: "BoardText", text: "Gas Sensor V2", x: 16, y: 24.6, size: 1.9 },
    { kind: "BoardText", text: "A", x: 27, y: 23.4, size: 2, angle: 270, inverse: true },
  ],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 16.1, y: 13.55, package: "Ø 19" },
    { ref: "RP", kind: "Trimmer", x: 2.95, y: 13.55, angle: 180, bind: "RP", package: "TC33X" },
    { ref: "C1", kind: "ChipCapacitor", x: 26.4, y: 8.4, angle: 90, width: 1.6, height: 0.8 },
    { ref: "J1", kind: "PinHeader", x: 33, y: 13.55, side: "Left", showName: false, nameSize: 1.1 },
  ],
  soon: [],
} satisfies BoardLayout)
