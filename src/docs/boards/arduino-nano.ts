import { readBoard, type BoardLayout } from "./model"

export default readBoard({
  version: 1,
  models: ["arduino-nano"],
  width: 25.4,
  height: 53.34,
  parts: [
    { ref: "VCP-TX", kind: "Pin", x: 7.62, y: 2.54, bind: "VCP-TX" },
    { ref: "VCP-RX", kind: "Pin", x: 17.78, y: 2.54, bind: "VCP-RX" },
    { ref: "J1", kind: "PinHeader", x: 22.86, y: 22.86, side: "Left", showName: false },
    { ref: "J2", kind: "PinHeader", x: 2.54, y: 22.86, side: "Right", showName: false },
    { ref: "J4", kind: "PinHeader", x: 12.7, y: 44.45, showName: false },
    { ref: "IC3", kind: "IcPackage", x: 12.65, y: 16.76, angle: 225, width: 6, height: 6, layout: "Leadless", pins: 32, mark: "M328P" },
    { ref: "SW1", kind: "PushButton", x: 12.73, y: 25.78, bind: "RESET", package: "Nano", labelSide: "top" },
    { ref: "Y1", kind: "Crystal", x: 17.02, y: 22.12, angle: 135, width: 3.2, height: 1.6, form: "Ceramic" },
    { ref: "J3", kind: "UsbConnector", x: 12.7, y: 4.57, bind: "USB" },
    { ref: "L", kind: "SmdLed", x: 8.13, y: 30.23, angle: 180, bind: "L", color: "yellow", width: 2 },
    { ref: "PWR", kind: "SmdLed", x: 11.18, y: 30.23, angle: 180, bind: "PWR", color: "green", width: 2, labelSide: "bottom", legend: "ON" },
    { ref: "RX", kind: "SmdLed", x: 14.22, y: 30.23, bind: "RXLED", color: "red", width: 2 },
    { ref: "TX", kind: "SmdLed", x: 17.27, y: 30.23, bind: "TXLED", color: "green", width: 2 },
  ],
  soon: [],
} satisfies BoardLayout)
