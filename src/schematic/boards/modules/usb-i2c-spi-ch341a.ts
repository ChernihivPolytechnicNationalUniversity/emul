import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["usb-i2c-spi-ch341a"], main: "U1", width: 52.1, height: 25.7,
  frame: { x: -14.85, y: 1.4, width: 66.04, height: 25.4 },
  print: [
    { kind: "BoardText", text: "UART", x: 9.6, y: 1.3, size: 1.2 },
    { kind: "BoardText", text: "I2C/SPI", x: 2.95, y: 4.8, size: 1.1 },
    { kind: "BoardText", text: "3V3", x: 8.9, y: 24.1, size: 1.2 },
    { kind: "BoardLine", x: 23.9, y: 2.67, length: 25.6, stroke: 0.15 },
    { kind: "BoardLine", x: 23.9, y: 23, length: 25.6, stroke: 0.15 },
  ],
  parts: [
    { ref: "P1", kind: "PinHeader", x: 44.84, y: 12.83, showName: false },
    { ref: "USB", kind: "UsbConnector", x: -6.2, y: 11.5, bind: "USB" },
    { ref: "VIO", kind: "Jumper", x: 3.9, y: 24.1, pattern: "Three posts", links: ["VIO", "VIO"] },
    { ref: "MODE", kind: "Jumper", x: 3.9, y: 1.35, pattern: "Three posts", links: ["MODE", "MODE"] },
    { ref: "U1", kind: "IcPackage", x: 23.6, y: 9.9, width: 17.9, height: 10.3, pins: 28, layout: "Two sides", print: { first: "WCH", second: "CH341A" } },
    { ref: "U3", kind: "IcPackage", x: 10, y: 15.55, width: 6.5, height: 7, pins: 3, layout: "SOT-223", print: { first: "AMS1117", second: "3.3" } },
    { ref: "Y1", kind: "Crystal", x: 30.5, y: 20.18, width: 10.9, height: 4.65, form: "Metal", print: { first: "12.000" } },
    { ref: "R2", kind: "ChipResistor", x: 7.7, y: 3.81, width: 1.6, height: 0.8 },
    { ref: "R1", kind: "ChipResistor", x: 11.16, y: 3.81, width: 1.6, height: 0.8 },
    { ref: "D2", kind: "SmdLed", x: 7.7, y: 5.25, angle: 90, bind: "ACT", color: "red", length: 1.6 },
    { ref: "D1", kind: "SmdLed", x: 11.16, y: 5.25, angle: 90, bind: "PWR", color: "blue", length: 1.6 },
    { ref: "C9", kind: "ChipCapacitor", x: 11.16, y: 6.69, width: 1.6, height: 0.8 },
    { ref: "C5", kind: "ChipCapacitor", x: 11.16, y: 8.12, width: 1.6, height: 0.8 },
    { ref: "R3", kind: "ChipResistor", x: 7.7, y: 8.12, width: 1.6, height: 0.8 },
    { ref: "C4", kind: "ChipCapacitor", x: 11.06, y: 20.33, width: 1.6, height: 0.8 },
    { ref: "C3", kind: "ChipCapacitor", x: 11.06, y: 21.73, width: 1.6, height: 0.8 },
    { ref: "C2", kind: "ChipCapacitor", x: 14.9, y: 20.33, width: 1.6, height: 0.8 },
    { ref: "C1", kind: "ChipCapacitor", x: 14.9, y: 21.73, width: 1.6, height: 0.8 },
    { ref: "C6", kind: "ChipCapacitor", x: 26.35, y: 16.78, width: 1.6, height: 0.8 },
    { ref: "C7", kind: "ChipCapacitor", x: 30, y: 16.78, width: 1.6, height: 0.8 },
    { ref: "C8", kind: "ChipCapacitor", x: 33.35, y: 16.78, width: 1.6, height: 0.8 },
  ],
  soon: [
    { ref: "V3", name: "Chip supply jumper", x: 3.9, y: 21.56, width: 7.62, height: 2.54 },
  ],
} satisfies BoardLayout)
