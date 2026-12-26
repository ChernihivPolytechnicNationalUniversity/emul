import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["logic-analyser-8ch"], main: "CASE", width: 54.7, height: 27.4,
  frame: { x: -8.09, y: 1, width: 63.5, height: 27.94 },
  print: [],
  parts: [
    { ref: "CASE", kind: "InstrumentCase", x: 27.35, y: 13.7, width: 54.7, height: 27.4, print: { first: "Logic Analyzer", second: "8CH 24MHz", x: 35 },
      channels: [["CH0", "CH1"], ["CH2", "CH3"], ["CH4", "CH5"], ["CH6", "CH7"], ["GND", "GND"]] },
    { ref: "2×5 header", kind: "PinHeader", x: 51.6, y: 13.7, showName: false },
    { ref: "USB", kind: "UsbConnector", x: 3.65, y: 13.7, bind: "USB" },
    { ref: "PWR", kind: "SmdLed", x: 35.9, y: 22.2, angle: 90, bind: "PWR", color: "red", length: 1.6 },
  ],
  soon: [],
} satisfies BoardLayout)
