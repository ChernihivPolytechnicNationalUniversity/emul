import { angleControl } from "./label-controls"

export const printDefaults = { dx: 0, dy: 0, angle: 0, size: 100, zoom: 125 }
export type Placement = typeof printDefaults

export const printControls = {
  dx: { name: "X offset (mm)", description: "Move right from the board centre.", control: { type: "range", min: -22, max: 22, step: .1 } },
  dy: { name: "Y offset (mm)", description: "Move down from the board centre.", control: { type: "range", min: -9, max: 9, step: .1 } },
  angle: { name: "Angle (°)", description: "Turn the artwork clockwise around its centre.", control: angleControl },
  size: { name: "Size (%)", description: "Scale the complete mark around its centre.", control: { type: "range", min: 25, max: 250, step: 5 } },
  zoom: { name: "Field zoom (%)", description: "Resize the board and check the print at field scale.", control: { type: "range", min: 10, max: 200, step: 1 } },
} as const
