import { readLayout, type BoardLayout } from "./layout"

export default readLayout({
  version: 1,
  models: ["m0s-dock"],
  main: "U2",
  width: 38.1,
  height: 22.86,
  print: [
    { kind: "BoardText", text: "M0S", x: 11.1, y: 11.43, angle: 90, size: 1.9, inverse: true },
    { kind: "BoardLogo", logo: "sipeed", x: 27.4, y: 20.75, scale: 0.26 },
    { kind: "BoardText", text: "SIPEED", x: 32.1, y: 20.75, size: 1.5 },
  ],
  parts: [
    { ref: "J3", kind: "PinHeader", x: 30.48, y: 11.43, side: "Left", showName: false, nameSize: 1.12 },
    { ref: "J2", kind: "PinHeader", x: 33.02, y: 11.43, side: "Right", showName: false, nameSize: 1.12 },
    { ref: "J4", kind: "PinHeader", x: 5.08, y: 2.54, side: "Left", showName: false, nameSize: 1.12 },
    { ref: "J1", kind: "UsbConnector", x: 2.6, y: 11.43, bind: "USB" },
    { ref: "K1", kind: "PushButton", x: 12.4, y: 19.3, bind: "BOOT", package: "4.5 × 4.5, cap Ø 3.1", label: { text: "BOOT", side: "left", size: 1.2 } },
    { ref: "U2", kind: "IcPackage", x: 19.6, y: 10.9, width: 5, height: 5, layout: "Leadless", pins: 40, print: { first: "BL616C50", second: "2251-F2", logo: "bouffaloLab", angle: 0, scale: 100 } },
    { ref: "Y1", kind: "Crystal", x: 14.6, y: 10.9, angle: 90, width: 2, height: 1.6, form: "SMD metal" },
    { ref: "ANT1", kind: "ChipCapacitor", x: 19.6, y: 17.2, width: 3.2, height: 1.6 },
    { ref: "F1", kind: "Fuse", x: 11.4, y: 4, angle: 90, width: 2, height: 1.25 },
    { ref: "U1", kind: "IcPackage", x: 14.6, y: 4, width: 2.9, height: 2.8, layout: "Two sides", pins: 5, angle: 90 },
    { ref: "L1", kind: "Inductor", x: 18, y: 4, width: 2, height: 1.6, core: "None" },
    { ref: "D3", kind: "SmdLed", x: 20.8, y: 4, angle: 90, bind: "PWR", color: "green", length: 1.6 },
    { ref: "D4", kind: "SmdLed", x: 22.7, y: 4, angle: 90, bind: "IO27", color: "green", length: 1.6 },
    { ref: "D5", kind: "SmdLed", x: 24.6, y: 4, angle: 90, bind: "IO28", color: "green", length: 1.6 },
  ],
  soon: [],
} satisfies BoardLayout)
