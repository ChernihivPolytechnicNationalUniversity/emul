import { type Tier } from "@/schematic/detail"
import { useArgs, useEffect } from "storybook/preview-api"
import { expect } from "storybook/test"
import { controlsFor } from "@/docs/component-guides"
import { pendingPatch } from "@/docs/live-args"
import { turnedPrint, uprightMark } from "@/schematic/boards/marking"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { partLayout } from "@/schematic/part-label"
import { casesOf } from "@/schematic/part-standard"
import { icLayouts, icColors, icPackageExamples, icPackageTier, icPackageSize, icLogos, icPinCount, icDrawnLeads, type IcPackageSpec } from "@/schematic/ic-package"
import preview from "../../../.storybook/preview"
import { caseControl, whenCustom } from "./case-controls"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { IcPackage } from "./IcPackage"

type Controls = Required<IcPackageSpec> & LabelControls & {
  package: string
  angle: number
  mirror: boolean
  showPrint: boolean
  first: string
  second: string
  logo: "None" | typeof icLogos[number]
  printX: number
  printY: number
  printScale: number
  printAngle: number
  caption: string
  zoom: number
  tier: "auto" | Tier
}

const initial: Controls = {
  package: "UFQFPN-48", ...icPackageExamples["Black Pill U1"], angle: 135, mirror: false, color: "Ink",
  showPrint: true, first: "STM32F411CEU6", second: "", logo: "None", printX: 0, printY: 0, printScale: 100, printAngle: 45,
  ...labelDefaults, caption: "U1", zoom: 100, tier: "auto",
}

const dimension = { type: "number", min: .3, max: 60, step: .01 } as const
const offset = { type: "range", min: -100, max: 100, step: 1 } as const
const limits = {
  width: dimension, height: dimension, angle: angleControl, pins: { type: "number", min: 2, max: 208, step: 1 },
  printX: offset, printY: offset, printScale: { type: "range", min: 25, max: 100, step: 1 }, printAngle: angleControl,
  labelSize: labelPlacement.labelSize.control, gap: labelPlacement.gap.control, offset: labelPlacement.offset.control,
  zoom: { type: "range", min: 10, max: 400, step: 1 },
} as const

function settings(args: Controls) {
  const data = { ...args }
  const chosen = casesOf("IcPackage")[args.package]
  if (chosen) Object.assign(data, { layout: chosen.layout, width: chosen.width, height: chosen.height, pins: chosen.pins[0] })
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const { min, max } = limits[key]
    data[key] = Math.min(max, Math.max(min, Number.isFinite(data[key]) ? data[key] : initial[key]))
  }
  data.pins = icPinCount(data.layout, Math.round(data.pins))
  return data
}

function Preview(args: Controls) {
  const scale = args.zoom * GRID / 100 / MM_PER_CELL
  const tier = args.tier === "auto" ? icPackageTier(args, scale) : args.tier
  const size = icPackageSize(args)
  const label = tier === "full" ? externalLabel(args.caption, args) : undefined
  const { left, top, right, bottom } = partLayout(size.width, size.height, args.angle, label)
  const width = (right - left) * scale + 12
  const height = (bottom - top) * scale + 12
  const text = { first: args.first ?? "", second: args.second ?? "", scale: args.printScale, x: args.printX, y: args.printY, ...args.logo !== "None" && { logo: args.logo } }
  const mark = args.showPrint ? turnedPrint(uprightMark({ ...args, kind: "IcPackage", print: undefined, label: undefined }, 0, text).print, args.printAngle) : undefined
  return (
    <svg width={width} height={height} viewBox={`${left-6/scale} ${top-6/scale} ${width/scale} ${height/scale}`}>
      <IcPackage part={args} tier={tier} name={label?.text || mark?.first || "IC package"}
        angle={args.angle} mirror={args.mirror} label={label} print={mark} />
    </svg>
  )
}

const print = { arg: "showPrint" }
const meta = preview.meta({
  title: "Field/Packages/IcPackage",
  component: Preview,
  parameters: { controls: controlsFor("IcPackage") },
  args: initial,
  argTypes: {
    package: caseControl("IcPackage"),
    layout: { ...whenCustom, name: "Layout", options: [...icLayouts], control: "select", description: "Choose the arrangement of terminals around the case." },
    width: { ...whenCustom, name: "Width (mm)", control: dimension, description: "Set the horizontal span before rotation. The socket extends beyond the case." },
    height: { ...whenCustom, name: "Height (mm)", control: dimension, description: "Set the vertical span before rotation." },
    pins: { ...whenCustom, name: "Pins", control: limits.pins, description: "Set the physical pin count. Four-sided packages show up to 16 leads per edge and bumps stay hidden under the case. The socket has 28 pins and the tabbed packages have three." },
    angle: { name: "Angle (°)", control: angleControl, description: "Turn the case and terminals. The print stays readable, as on a board." },
    mirror: { name: "Mirror", control: "boolean", description: "Reflect the pin arrangement while keeping both inscriptions readable." },
    color: { name: "Case colour", options: [...icColors], control: "select", description: "Change the finish and match the print to its contrast." },
    showPrint: { name: "Show print", control: "boolean", description: "Hide both lines and keep their settings." },
    first: { name: "First line", if: print, control: "text", description: "Print a part number on the case." },
    second: { name: "Second line", if: print, control: "text", mapping: { "Netduino U5": "-I/SS" }, description: "Fit another line below the first." },
    logo: { name: "Logo", if: print, options: ["None", ...icLogos], control: { type: "select", labels: { espressif: "Espressif", raspberryPi: "Raspberry Pi", bouffaloLab: "Bouffalo Lab" } }, description: "Print a maker's mark above the lines. It turns with them." },
    printX: { name: "Print X (%)", if: print, control: offset, description: "Shift the print horizontally within the case." },
    printY: { name: "Print Y (%)", if: print, control: offset, description: "Shift the print vertically within the case." },
    printScale: { name: "Print scale (%)", if: print, control: limits.printScale, description: "Scale both lines inside the print area." },
    printAngle: { name: "Print angle (°)", if: print, control: angleControl, description: "Turn the marking away from its readable position." },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", control: limits.zoom, description: "Scale the complete package and its caption." },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  decorators: [(Story, { args, id }) => {
    const [, updateArgs] = useArgs()
    const data = settings(args)
    useEffect(() => {
      const patch = pendingPatch(id, args, data)
      if (Object.keys(patch).length) updateArgs(patch)
    }, [id, args, data, updateArgs])
    return <Story args={data} />
  }],
  play: async ({ globals, canvasElement, args }) => {
    if (!globals.exercise) return
    const data = settings(args)
    const tier = data.tier === "auto" ? icPackageTier(data, data.zoom * GRID / 100 / MM_PER_CELL) : data.tier
    await expect(canvasElement.querySelectorAll("[data-ic-package]")).toHaveLength(1)
    await expect(canvasElement.querySelector("[data-ic-package]")).toHaveAttribute("data-pins", String(data.pins))
    await expect(canvasElement.querySelectorAll('[data-feature="lead"]')).toHaveLength(tier === "full" ? icDrawnLeads(data) : 0)
    await expect(canvasElement.querySelectorAll('[data-feature="case"]')).toHaveLength(1)
  },
})

const examples = { controls: { disable: true } }
const gallery = "mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-6 text-center text-xs tabular-nums"
const tile = "grid gap-2 justify-items-center"

export const Packages = meta.story({
  parameters: examples,
  render: () => <div className={gallery}>
    {Object.entries(icPackageExamples).map(([id, part]) => {
      const size = icPackageSize(part)
      const zoom = 146 * MM_PER_CELL * 100 / (GRID * Math.max(size.width, size.height))
      return <figure key={id} className={tile}>
        <div className="grid size-40 place-items-center">
          <Preview {...initial} {...part} angle={0} showPrint={false} showLabel={false} tier="full" zoom={zoom} />
        </div>
        <figcaption>{id} · {part.layout}</figcaption>
      </figure>
    })}
  </div>,
  play: async ({ canvasElement }) => {
    const counts = Array.from(canvasElement.querySelectorAll("[data-ic-package]"), node => node.querySelectorAll('[data-feature="lead"]').length)
    const pins = Array.from(canvasElement.querySelectorAll("[data-ic-package]"), node => Number(node.getAttribute("data-pins")))
    await expect(pins).toEqual([48, 176, 28, 6, 11, 63, 28, 3, 3])
    await expect(counts).toEqual([48, 64, 28, 6, 0, 0, 28, 3, 3])
  },
})

const zoomRows = [
  { name: "Black Pill U1", settings: initial, steps: [100, 43, 42, 25] },
  { name: "Core746I U1", settings: { ...initial, ...icPackageExamples["Core746I U1"], angle: -45, first: "STM32F746IGT6", printAngle: 0, showLabel: false }, steps: [35, 25, 15, 14] },
]

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className={gallery}>
    {zoomRows.map(({ name, settings, steps }) => steps.map(zoom => <figure key={name + zoom} className={tile}>
      <div className="grid size-36 place-items-center"><Preview {...settings} zoom={zoom} /></div>
      <figcaption>{name} · {zoom}%</figcaption>
    </figure>))}
  </div>,
  play: async ({ canvasElement }) => {
    const counts = Array.from(canvasElement.querySelectorAll("[data-ic-package]"), node => node.querySelectorAll('[data-feature="lead"]').length)
    await expect(counts).toEqual([48, 48, 0, 0, 64, 64, 64, 0])
  },
})
