import { labelDefaults, labelPlacement, labelText, labelToggle } from "./label-controls"

const dimension = { type: "number", min: .3, max: 60, step: .01 } as const
const angle = { type: "range", min: -180, max: 180, step: 1 } as const
export const dimensions = {
  width: { name: "Width (mm)", description: "Set the length of the complete row of pads.", control: dimension },
  height: { name: "Height (mm)", description: "Set the height of the footprint across the row.", control: dimension },
  angle: { name: "Angle (°)", description: "Rotate the footprint clockwise about its centre.", control: angle },
} as const

export const mirror = { name: "Mirror", description: "Reverse the pad order before rotation.", control: "boolean" } as const
export const printControls = {
  showZero: { name: "Show zero", description: "Print 0 on the fitted chip at full detail.", control: "boolean" },
  printScale: { name: "Print scale (%)", description: "Scale the zero within the chip body.", if: { arg: "showZero" }, control: { type: "range", min: 25, max: 100, step: 1 } },
  printAngle: { name: "Print angle (°)", description: "Rotate the zero relative to the chip.", if: { arg: "showZero" }, control: angle },
} as const

export const labelAndView = {
  showLabel: labelToggle, caption: labelText, ...labelPlacement,
  zoom: { name: "Field zoom (%)", description: "Scale the footprint on the field grid.", control: { type: "range", min: 10, max: 400, step: 1 } },
  detail: { name: "Detail", description: "Follow the field zoom or keep one drawing.", options: ["auto", "full", "simple", "silhouette"], control: "inline-radio" },
} as const

export const view = { ...labelDefaults, zoom: 300, detail: "auto" } as const
export const print = { showZero: true, printScale: 100, printAngle: 0 }
export const example = { controls: { disable: true } }
export const gallery = "flex flex-wrap items-center justify-center gap-6 text-center text-xs text-foreground"
