import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["led-stick-8"], main: "D1", width: 63.5, height: 10.16,
  frame: { x: 1.27, y: 0, width: 60.96, height: 10.16 },
  print: [
    { kind: "BoardLogo", logo: "adafruit", x: 31.82, y: 1.45, scale: 0.5 },
  ],
  parts: [
    { ref: "DIN", kind: "Pin", x: 1.27, y: 5.08, bind: "DIN" },
    { ref: "DO", kind: "Pin", x: 62.23, y: 5.08, bind: "DO" },
    { ref: "VDD", kind: "Pin", x: 1.27, y: 2.54, bind: "VDD" },
    { ref: "GND", kind: "Pin", x: 1.27, y: 7.62, bind: "GND" },
    { ref: "D1", kind: "AddressableLed", x: 9.525, y: 6.35, bind: "P0", package: "5050", angle: 180 },
    { ref: "D2", kind: "AddressableLed", x: 15.875, y: 6.35, bind: "P1", package: "5050", angle: 180 },
    { ref: "D3", kind: "AddressableLed", x: 22.225, y: 6.35, bind: "P2", package: "5050", angle: 180 },
    { ref: "D4", kind: "AddressableLed", x: 28.575, y: 6.35, bind: "P3", package: "5050", angle: 180 },
    { ref: "D5", kind: "AddressableLed", x: 34.925, y: 6.35, bind: "P4", package: "5050", angle: 180 },
    { ref: "D6", kind: "AddressableLed", x: 41.275, y: 6.35, bind: "P5", package: "5050", angle: 180 },
    { ref: "D7", kind: "AddressableLed", x: 47.625, y: 6.35, bind: "P6", package: "5050", angle: 180 },
    { ref: "D8", kind: "AddressableLed", x: 53.975, y: 6.35, bind: "P7", package: "5050", angle: 180 },
    { ref: "C1", kind: "ChipCapacitor", x: 14.732, y: 1.778, width: 2, height: 1.25 },
    { ref: "C2", kind: "ChipCapacitor", x: 23.241, y: 1.778, width: 2, height: 1.25 },
    { ref: "C3", kind: "ChipCapacitor", x: 28.575, y: 1.778, width: 2, height: 1.25 },
    { ref: "C4", kind: "ChipCapacitor", x: 34.925, y: 1.778, width: 2, height: 1.25 },
    { ref: "C5", kind: "ChipCapacitor", x: 40.005, y: 1.778, width: 2, height: 1.25 },
    { ref: "C6", kind: "ChipCapacitor", x: 48.387, y: 1.778, width: 2, height: 1.25 },
    { ref: "C7", kind: "ChipCapacitor", x: 54.61, y: 1.778, width: 2, height: 1.25 },
    { ref: "R1", kind: "ChipResistor", x: 8.763, y: 1.778, width: 2, height: 1.25 },
  ],
  soon: [],
} satisfies BoardLayout)
