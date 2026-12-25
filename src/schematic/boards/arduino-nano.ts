import { readLayout, type BoardLayout } from "./layout"

export default readLayout({
  version: 1,
  models: ["arduino-nano"],
  main: "IC3",
  width: 25.4,
  height: 53.34,
  print: [
    { kind: "BoardText", legend: "Nano J1-4", x: 19.65, y: 33.02 },
    { kind: "BoardText", legend: "Nano J2-2", x: 5.75, y: 38.1 },
    { kind: "BoardText", text: "↓", x: 14.22, y: 32.2, size: 1.6 },
    { kind: "BoardText", text: "↑", x: 17.27, y: 32.2, size: 1.6 },
  ],
  parts: [
    { ref: "VCP-TX", kind: "Pin", x: 7.62, y: 2.54, bind: "VCP-TX" },
    { ref: "VCP-RX", kind: "Pin", x: 17.78, y: 2.54, bind: "VCP-RX" },
    { ref: "J1", kind: "PinHeader", x: 22.86, y: 22.86, side: "Left", showName: false },
    { ref: "J2", kind: "PinHeader", x: 2.54, y: 22.86, side: "Right", showName: false },
    { ref: "J4", kind: "PinHeader", x: 12.7, y: 44.45, showName: false },
    { ref: "IC3", kind: "IcPackage", x: 12.65, y: 16.76, angle: 225, width: 5, height: 5, layout: "Leadless", pins: 32, print: { first: "M328P" } },
    { ref: "SW1", kind: "PushButton", x: 12.73, y: 25.78, bind: "RESET", package: "4 × 2.5, cap Ø 1.9", capColor: "Ivory", label: { text: "RESET", side: "top" } },
    { ref: "Y1", kind: "Crystal", x: 17.02, y: 22.12, angle: 135, width: 3.2, height: 1.3, form: "Ceramic" },
    { ref: "J3", kind: "UsbConnector", x: 12.7, y: 2.74, bind: "USB" },
    { ref: "L", kind: "SmdLed", x: 8.13, y: 30.23, angle: 180, bind: "L", color: "yellow", length: 2, label: { text: "L", size: 1.15 } },
    { ref: "PWR", kind: "SmdLed", x: 11.18, y: 30.23, angle: 180, bind: "PWR", color: "green", length: 2, label: { text: "ON", side: "bottom", size: 1.15 } },
    { ref: "RX", kind: "SmdLed", x: 14.22, y: 30.23, bind: "RXLED", color: "red", length: 2, label: { text: "RX", gap: 1.9, size: 1.15 } },
    { ref: "TX", kind: "SmdLed", x: 17.27, y: 30.23, bind: "TXLED", color: "green", length: 2, label: { text: "TX", gap: 1.9, size: 1.15 } },
  ],
  soon: [],
} satisfies BoardLayout)
