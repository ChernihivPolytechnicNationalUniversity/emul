import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["waveshare-mq-2", "waveshare-mq-5", "waveshare-mq-7", "waveshare-mq135"], main: "SENSOR", width: 40, height: 21,
  frame: { x: 1.44, y: 1.56, width: 35.56, height: 17.78 },
  print: [
    { kind: "BoardLogo", logo: "wave", x: 23.6, y: 4.3, scale: 0.4 },
    { kind: "BoardLogo", logo: "registered", x: 26.2, y: 2.7, scale: 0.55 },
    { kind: "BoardLogo", logo: "waveCloud", x: 27.1, y: 10.6 },
    { kind: "BoardText", text: "Gas Sensor", x: 27.3, y: 18.8, size: 2.2 },
  ],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 11.8, y: 10.5, package: "Ø 19" },
    { ref: "DAT", kind: "SmdLed", x: 32.3, y: 4.5, angle: 90, bind: "DAT", color: "green", length: 2, label: { text: "DAT", side: "left", size: 1.1 } },
    { ref: "PWR", kind: "SmdLed", x: 32.3, y: 16.4, angle: 90, bind: "PWR", color: "red", length: 2, label: { text: "PWR", side: "left", size: 1.1 } },
    { ref: "J1", kind: "PinHeader", x: 37, y: 10.45, side: "Left", showName: false, nameSize: 1.1 },
  ],
  soon: [],
} satisfies BoardLayout)
