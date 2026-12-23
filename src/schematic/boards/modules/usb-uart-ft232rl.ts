import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["usb-uart-ft232rl"], main: "U1", width: 37.54, height: 18,
  frame: { x: 1.27, y: 0.11, width: 35.56, height: 17.78 },
  print: [],
  parts: [
    { ref: "UART", kind: "PinHeader", x: 1.27, y: 9, side: "Right", showName: false },
    { ref: "USB", kind: "UsbConnector", x: 35.1, y: 9, bind: "USB" },
    { ref: "VIO", kind: "Jumper", x: 8.74, y: 9, angle: 90, pattern: "Three posts", links: ["VIO", "VIO"] },
    { ref: "U1", kind: "IcPackage", x: 15.4, y: 9.1, angle: 180, width: 10.2, height: 7.8, pins: 28, layout: "Two sides", print: { first: "FTDI", second: "FT232RL" } },
    { ref: "TXL", kind: "SmdLed", x: 23, y: 6.7, bind: "TXL", color: "green", length: 2 },
    { ref: "RXL", kind: "SmdLed", x: 25.4, y: 6.7, bind: "RXL", color: "green", length: 2 },
    { ref: "C1", kind: "ChipCapacitor", x: 27.8, y: 6.7, angle: 90, width: 2, height: 1.25 },
    { ref: "R1", kind: "ChipResistor", x: 23, y: 11.3, angle: 90, width: 2, height: 1.25 },
    { ref: "R2", kind: "ChipResistor", x: 25.4, y: 11.3, angle: 90, width: 2, height: 1.25 },
    { ref: "R3", kind: "ChipResistor", x: 27.8, y: 11.3, angle: 90, width: 2, height: 1.25 },
    { ref: "R4", kind: "ChipResistor", x: 30.7, y: 1.5, width: 2, height: 1.25, print: { first: "102" } },
    { ref: "PWR", kind: "SmdLed", x: 35.6, y: 1.65, angle: 90, bind: "PWR", color: "red", length: 2 },
    { ref: "C2", kind: "ChipCapacitor", x: 30.7, y: 16.3, width: 3.2, height: 1.6 },
    { ref: "C3", kind: "ChipCapacitor", x: 35.6, y: 16.4, width: 2, height: 1.25 },
  ],
  soon: [],
} satisfies BoardLayout)
