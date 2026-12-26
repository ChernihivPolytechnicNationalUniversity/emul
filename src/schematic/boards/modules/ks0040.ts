import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["ks0040"], main: "U1", width: 49.7, height: 20,
  frame: { x: 5.35, y: 1.11, width: 43.18, height: 17.78 },
  print: [
    { kind: "BoardText", text: "Keyestudio", x: 5.2, y: 16.25, size: 1.2 },
  ],
  parts: [
    { ref: "SENSOR", kind: "GasSensor", x: 39.7, y: 10, package: "Ø 19" },
    { ref: "U1", kind: "IcPackage", x: 17.7, y: 5.7, width: 4.9, height: 6, angle: 270, pins: 8, layout: "Two sides", print: { first: "10393" } },
    { ref: "VR1", kind: "Trimmer", x: 17.7, y: 12.7, bind: "VR1", package: "TC33X" },
    { ref: "LED1", kind: "SmdLed", x: 10.9, y: 4.5, angle: 90, bind: "LED1", color: "red", length: 2, label: { text: "led1", side: "bottom", size: 1.1 } },
    { ref: "LED2", kind: "SmdLed", x: 10.9, y: 15.5, angle: 90, bind: "LED2", color: "red", length: 2, label: { text: "led2", side: "top", size: 1.1 } },
    { ref: "R1", kind: "ChipResistor", x: 24.65, y: 4.7, width: 2, height: 1.25, print: { first: "103" }, label: { text: "R1", side: "right", size: 1.1 } },
    { ref: "C1", kind: "ChipCapacitor", x: 24.65, y: 7.35, width: 2, height: 1.25, label: { text: "C1", side: "right", size: 1.1 } },
    { ref: "C2", kind: "ChipCapacitor", x: 24.65, y: 10, width: 2, height: 1.25, label: { text: "C2", side: "right", size: 1.1 } },
    { ref: "R2", kind: "ChipResistor", x: 24.65, y: 12.65, width: 2, height: 1.25, print: { first: "152" }, label: { text: "R2", side: "right", size: 1.1 } },
    { ref: "R3", kind: "ChipResistor", x: 24.65, y: 15.3, width: 2, height: 1.25, print: { first: "5R1" }, label: { text: "R3", side: "right", size: 1.1 } },
    { ref: "J1", kind: "PinHeader", x: 5.35, y: 10, side: "Left", showName: false, nameSize: 1.1 },
  ],
  soon: [],
} satisfies BoardLayout)
