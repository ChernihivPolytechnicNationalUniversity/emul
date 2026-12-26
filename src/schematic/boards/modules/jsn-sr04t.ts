import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["jsn-sr04t"], main: "PROBE", width: 42, height: 29,
  frame: { x: -0.59, y: -26.94, width: 43.18, height: 58.42 },
  print: [
    { kind: "BoardLogo", logo: "jsn", x: 9.47, y: 4.81 },
    { kind: "BoardText", text: "RX", x: 19.73, y: 19.6, size: 1.4 },
    { kind: "BoardText", text: "TX", x: 22.27, y: 19.6, size: 1.4 },
    { kind: "BoardText", text: "JSN-SR04T-2.0", x: 32.9, y: 23.1, size: 1.7 },
  ],
  parts: [
    { ref: "PROBE", kind: "SealedProbe", x: 21, y: -4.4, cable: 17.8, socket: true },
    { ref: "J1", kind: "PinHeader", x: 21, y: 26.4, side: "Right", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
