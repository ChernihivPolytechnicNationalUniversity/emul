import { readLayout, type BoardLayout } from "../layout"

export default readLayout({
  version: 1, models: ["keypad-4x4"], main: "SHEET", width: 69, height: 92.27,
  frame: { x: 0.21, y: -0.44, width: 68.58, height: 91.44 },
  print: [],
  parts: [
    { ref: "SHEET", kind: "Membrane", x: 34.5, y: 45.5, package: "27899", cable: 15 },
    { ref: "K11", kind: "MembraneKey", x: 12.45, y: 16.7, width: 12, height: 12, bind: "K11", legend: "1" },
    { ref: "K12", kind: "MembraneKey", x: 27.15, y: 16.7, width: 12, height: 12, bind: "K12", legend: "2" },
    { ref: "K13", kind: "MembraneKey", x: 41.85, y: 16.7, width: 12, height: 12, bind: "K13", legend: "3" },
    { ref: "K14", kind: "MembraneKey", x: 56.55, y: 16.7, width: 12, height: 12, bind: "K14", legend: "A" },
    { ref: "K21", kind: "MembraneKey", x: 12.45, y: 30.9, width: 12, height: 12, bind: "K21", legend: "4" },
    { ref: "K22", kind: "MembraneKey", x: 27.15, y: 30.9, width: 12, height: 12, bind: "K22", legend: "5" },
    { ref: "K23", kind: "MembraneKey", x: 41.85, y: 30.9, width: 12, height: 12, bind: "K23", legend: "6" },
    { ref: "K24", kind: "MembraneKey", x: 56.55, y: 30.9, width: 12, height: 12, bind: "K24", legend: "B" },
    { ref: "K31", kind: "MembraneKey", x: 12.45, y: 45.1, width: 12, height: 12, bind: "K31", legend: "7" },
    { ref: "K32", kind: "MembraneKey", x: 27.15, y: 45.1, width: 12, height: 12, bind: "K32", legend: "8" },
    { ref: "K33", kind: "MembraneKey", x: 41.85, y: 45.1, width: 12, height: 12, bind: "K33", legend: "9" },
    { ref: "K34", kind: "MembraneKey", x: 56.55, y: 45.1, width: 12, height: 12, bind: "K34", legend: "C" },
    { ref: "K41", kind: "MembraneKey", x: 12.45, y: 59.3, width: 12, height: 12, bind: "K41", legend: "*" },
    { ref: "K42", kind: "MembraneKey", x: 27.15, y: 59.3, width: 12, height: 12, bind: "K42", legend: "0" },
    { ref: "K43", kind: "MembraneKey", x: 41.85, y: 59.3, width: 12, height: 12, bind: "K43", legend: "#" },
    { ref: "K44", kind: "MembraneKey", x: 56.55, y: 59.3, width: 12, height: 12, bind: "K44", legend: "D" },
    { ref: "8-pin header", kind: "PinHeader", x: 34.5, y: 91, side: "Right", showName: false },
  ],
  soon: [],
} satisfies BoardLayout)
