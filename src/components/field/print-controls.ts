import { angleControl } from "./label-controls"

export const printDefaults = { dx: 0, dy: 0, angle: 0, zoom: 125 }
export type Placement = typeof printDefaults

export const printControls = (shown: string) => ({
  dx: { if: { arg: shown }, name: "X offset (mm)", description: "Move right from the board centre.", control: { type: "range", min: -22, max: 22, step: .1 } },
  dy: { if: { arg: shown }, name: "Y offset (mm)", description: "Move down from the board centre.", control: { type: "range", min: -9, max: 9, step: .1 } },
  angle: { if: { arg: shown }, name: "Angle (°)", description: "Turn the artwork clockwise around its centre.", control: angleControl },
  zoom: { name: "Field zoom (%)", description: "Resize the board and check the print at field scale.", control: { type: "range", min: 10, max: 200, step: 1 } },
} as const)
