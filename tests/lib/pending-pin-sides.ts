import { printedNames } from "./printed-names"

export function pendingPinSides(layout: string) {
  if (layout !== "weact-blackpill") return []
  return ["P1","P2"].flatMap(ref => printedNames[layout][ref].rows[0].split(" ").map(text =>
    ({ rule: "pin side",ref,detail: text+" between the header and the board edge" })))
}
