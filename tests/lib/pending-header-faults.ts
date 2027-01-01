import { printedNames } from "./printed-names"

const mixedSizes: Record<string,Record<string,string>> = {
  "arduino-uno": { IOH: "1.48, 1.4986",POWER: "1.1938, 1.48, 1.4986" },
  "arduino-nano": { J1: "1.4986, 1.6",J2: "1.4986, 1.6" },
  "nucleo-l476rg": { CN7: "1.1938, 1.4986" },
  "olimex-stm32-h405": { EXT2: "0.9652, 1.4986" },
  "open746i-c": {
    "base:P7": "1.1938, 1.4986","base:P8": "1.1938, 1.4986","base:P10": "0.9652, 1.1938, 1.4986",
    "base:P11": "0.9652, 1.4986","base:P13": "0.9906, 1.1938, 1.4986",
  },
  "rcwl-1601": { J1: "1.049, 1.2" },
}

export function pendingHeaderFaults(layout: string) {
  if (layout === "weact-blackpill") return ["P1","P2"].flatMap(ref => printedNames[layout][ref].rows[0].split(" ").map(text =>
    ({ rule: "pin side",ref,detail: text+" between the header and the board edge" })))
  if (layout === "m0s-dock") return printedNames[layout].J2.rows[0].split(" ").map(text =>
    ({ rule: "pin side",ref: "J2",detail: text+" between the header and the board edge" }))
  return Object.entries(mixedSizes[layout] ?? {}).map(([ref,sizes]) => ({ rule: "pin name size",ref,detail: sizes+" mm" }))
}
