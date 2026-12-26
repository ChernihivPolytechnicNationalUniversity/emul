import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["usb-uart-cp2102"], main: "U1", width: 28.54, height: 15.5,
  frame: { x: -15.91, y: -1.14, width: 43.18, height: 17.78 },
  print: [
    { kind: "BoardLine", x: 25.74, y: 7.75, angle: 90, length: 15, stroke: 0.2 },
  ],
  parts: [
    { ref: "UART", kind: "PinHeader", x: 27.27, y: 7.75, side: "Left", showName: false },
    { ref: "USB", kind: "UsbConnector", x: -4, y: 7.75, bind: "USB" },
    { ref: "U1", kind: "IcPackage", x: 14.2, y: 7, width: 5, height: 5, pins: 28, layout: "Leadless", print: { first: "SILABS", second: "CP2102" } },
    { ref: "TXL", kind: "SmdLed", x: 18.7, y: 5.3, angle: 90, bind: "TXL", color: "green", length: 1.6, label: { text: "TXD", side: "top", size: 1.2 } },
    { ref: "R1", kind: "ChipResistor", x: 18.7, y: 7.13, width: 1.6, height: 0.8 },
    { ref: "R2", kind: "ChipResistor", x: 18.7, y: 8.97, width: 1.6, height: 0.8 },
    { ref: "RXL", kind: "SmdLed", x: 18.7, y: 10.8, angle: 90, bind: "RXL", color: "green", length: 1.6, label: { text: "RXD", side: "bottom", size: 1.2 } },
    { ref: "R3", kind: "ChipResistor", x: 7.9, y: 0.9, width: 1.6, height: 0.8 },
    { ref: "R4", kind: "ChipResistor", x: 7.9, y: 2.6, width: 1.6, height: 0.8 },
    { ref: "PWR", kind: "SmdLed", x: 7.9, y: 4.3, angle: 90, bind: "PWR", color: "red", length: 1.6, label: { text: "POWER", side: "right", size: 1.1, angle: 90, offset: -1 } },
    { ref: "C1", kind: "ChipCapacitor", x: 7.9, y: 6, width: 1.6, height: 0.8 },
    { ref: "R5", kind: "ChipResistor", x: 7.9, y: 7.9, width: 1.6, height: 0.8 },
    { ref: "C2", kind: "ChipCapacitor", x: 7.9, y: 9.7, width: 1.6, height: 0.8 },
    { ref: "C3", kind: "ChipCapacitor", x: 8.8, y: 11.7, width: 2, height: 1.25 },
  ],
  soon: [],
} satisfies BoardLayout)
