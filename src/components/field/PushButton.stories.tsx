import { partTier, type Tier } from "@/schematic/detail"
import { BoardPreview } from "@/docs/BoardAssembly"
import { controlsFor } from "@/docs/component-guides"
import { pendingPatch } from "@/docs/live-args"
import { customCase, whenCustom } from "./case-controls"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { useComparison } from "@/docs/comparison"
import { useState } from "react"
import { useArgs, useEffect } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import { turnedPrint, uprightCap } from "@/schematic/boards/marking"
import { GRID } from "@/schematic/grid"
import { partLayout, type CasePrint, type PartLabelSpec } from "@/schematic/part-label"
import { buttonPackages, buttonWidth, type PushButtonPackage } from "@/schematic/push-button"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import preview from "../../../.storybook/preview"
import { PushButton } from "./PushButton"

type Controls = LabelControls & {
  package: keyof typeof buttonPackages | typeof customCase
  width: number
  height: number
  mount: NonNullable<PushButtonPackage["mount"]> | "None"
  leads: PushButtonPackage["leads"]
  angle: number
  form: PushButtonPackage["form"]
  capWidth: number
  capHeight: number
  capColor: NonNullable<PushButtonPackage["capColor"]>
  showPrint: boolean
  hold: boolean
  first: string
  second: string
  printX: number
  printY: number
  printScale: number
  printAngle: number
  caption: string
  zoom: number
  tier: Tier | "auto"
}

type SampleProps = {
  part: PushButtonPackage
  zoom: number
  size: number
  label?: PartLabelSpec
  mark?: CasePrint
  angle?: number
  tier?: Tier
  pressed?: boolean
  onPressChange?: (pressed: boolean) => void
}

function Sample({ part, zoom, size, label, mark, angle = 0, tier = partTier("PushButton", GRID * zoom / 100), pressed = false, onPressChange }: SampleProps) {
  const scale = GRID * zoom / 100 / MM_PER_CELL
  const { left, top, right, bottom } = partLayout(buttonWidth(part, tier), part.height, angle, tier === "full" ? label : undefined)
  const width = Math.max(size, (right - left) * scale + 12)
  const height = Math.max(size, (bottom - top) * scale + 12)
  const x = (right + left - width / scale) / 2
  const y = (bottom + top - height / scale) / 2
  return (
    <svg width={width} height={height} viewBox={`${x} ${y} ${width / scale} ${height / scale}`}>
      <PushButton part={part} minHitSize={24 / scale} name={label?.text || mark?.first || "Push button"}
        angle={angle} print={mark} label={label} value={pressed} tier={tier} onChange={onPressChange} />
    </svg>
  )
}

const layout = "mx-auto flex max-w-2xl flex-wrap justify-center gap-x-5 gap-y-3 bg-card p-3 text-center text-xs text-card-foreground tabular-nums"

const initial: Controls = {
  package: "6 × 6, cap Ø 3.6", width: 6, height: 6, mount: "SMD", leads: 4, angle: 0,
  form: "round", capWidth: 3.6, capHeight: 3.6, hold: false,
  capColor: "Ink", showPrint: true, first: "A", second: "", printX: 0, printY: 0, printScale: 85, printAngle: 0,
  ...labelDefaults, caption: "SW1",
  zoom: 100, tier: "auto",
}

const number = (min: number, max: number, step: number) => ({ type: "number", min, max, step } as const)
const printOffset = { type: "range", min: -100, max: 100, step: 1 } as const
const limits = {
  printX: printOffset, printY: printOffset,
  width: number(.3, 12, .01), height: number(.3, 12, .01), angle: angleControl,
  capWidth: number(.1, 12, .01), capHeight: number(.1, 12, .01),
  printScale: { type: "range", min: 25, max: 100, step: 1 }, printAngle: angleControl,
  labelSize: number(.25, 5, .05), gap: number(0, 10, .05), offset: number(-30, 30, .1),
  zoom: { type: "range", min: 10, max: 220, step: 1 },
} as const

function settings(args: Controls) {
  const data = { ...args }
  if (args.package !== customCase) Object.assign(data, buttonPackages[args.package])
  else if (data.form === "side") data.form = "rectangular"
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    if (data[key] === undefined) continue
    const { min, max } = limits[key]
    data[key] = Math.min(max, Math.max(min, Number.isFinite(data[key]) ? data[key] : initial[key]))
  }
  data.capWidth = Math.min(data.width, data.capWidth)
  data.capHeight = Math.min(data.height, data.capHeight)
  return data
}

function Preview(args: Controls) {
  const compare = useComparison()
  const [down, setDown] = useState(false)
  const { width, height, capWidth, capHeight, mount, leads, form, angle, zoom, tier, hold } = args
  const part = { width, height, capWidth, capHeight, mount: mount === "None" ? undefined : mount, leads, form, capColor: args.capColor }
  const label = externalLabel(args.caption, args)
  const text = { first: args.first?.trim(), second: args.second?.trim(), scale: args.printScale, x: args.printX, y: args.printY }
  const mark = args.showPrint ? turnedPrint(uprightCap(part, angle, text), args.printAngle) : undefined
  const detail = tier === "auto" ? partTier("PushButton", GRID * zoom / 100) : tier
  const pressed = hold || down
  const common = { part, angle, pressed, label, mark, size: 214, onPressChange: setDown }
  if (!compare) return <figure data-sample="Field"><Sample {...common} size={GRID} zoom={zoom} tier={detail} /></figure>
  return (
    <div className={layout}>
      <figure data-sample="Detail" className="grid max-w-full justify-items-center self-center overflow-x-auto">
        <Sample {...common} zoom={220} tier="full" />
        <figcaption>{pressed ? "Pressed" : "Released"}</figcaption>
      </figure>
      <figure data-sample="Field" className="grid max-w-full justify-items-center self-center overflow-x-auto">
        <Sample {...common} zoom={zoom} tier={detail} />
        <figcaption>{zoom}% <span className="text-muted-foreground">{detail}</span></figcaption>
      </figure>
    </div>
  )
}

const meta = preview.meta({
  title: "Field/Controls/PushButton",
  component: Preview,
  parameters: { controls: controlsFor("PushButton") },
  args: initial,
  argTypes: {
    package: { name: "Package", options: [...Object.keys(buttonPackages), customCase], control: "select", description: "Load a case and cap in millimetres, or enter your own." },
    width: { ...whenCustom, name: "Width (mm)", description: "Resize the case horizontally before rotation.", control: limits.width },
    height: { ...whenCustom, name: "Height (mm)", description: "Resize the case vertically before rotation.", control: limits.height },
    mount: { if: { arg: "package", neq: "4.5 × 3.6, cap 2.1 × 1.1" }, name: "Mount", description: "Show flat pads or drilled holes at full detail. Boards leave them out.", control: "inline-radio", options: ["None", "SMD", "Through-hole"] },
    leads: { ...whenCustom, name: "Leads", description: "A fifth lead adds a separate ground pad on the left.", control: "inline-radio", options: [2, 4, 5] },
    angle: { name: "Angle (°)", description: "Turn the case and actuator. The print stays readable, as on a board.", control: limits.angle },
    form: { ...whenCustom, name: "Shape", description: "Choose the actuator outline and side slots.", control: "inline-radio", options: ["round", "rectangular", "slotted"] },
    capWidth: { ...whenCustom, name: "Actuator width (mm)", description: "The actuator stops at the case width.", control: limits.capWidth },
    capHeight: { ...whenCustom, name: "Actuator height (mm)", description: "The actuator stops at the case height.", control: limits.capHeight },
    capColor: { name: "Actuator colour", options: ["Ink", "Blue", "Ivory"], control: "select", description: "Change the cap and keep its print legible." },
    hold: { name: "Hold down", description: "Keep the actuator pressed after release.", control: "boolean" },
    showPrint: { name: "Show print", control: "boolean", description: "Hide both lines and keep their settings." },
    first: { if: { arg: "showPrint" }, name: "First line", description: "Print text on the actuator.", control: "text" },
    second: { if: { arg: "showPrint" }, name: "Second line", description: "Fit another line below the first.", control: "text" },
    printX: { if: { arg: "showPrint" }, name: "Print X (%)", description: "Move right within the room left on the actuator.", control: printOffset },
    printY: { if: { arg: "showPrint" }, name: "Print Y (%)", description: "Move down within the room left on the actuator.", control: printOffset },
    printScale: { if: { arg: "showPrint" }, name: "Print scale (%)", description: "Scale both lines within the actuator.", control: limits.printScale },
    printAngle: { if: { arg: "showPrint" }, name: "Print angle (°)", description: "Turn the marking away from its readable position.", control: limits.printAngle },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the case, actuator and label together.", control: limits.zoom },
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
  play: async ({ globals, canvasElement, userEvent, args }) => {
    if (!globals.exercise) return
    const buttons = [...canvasElement.querySelectorAll<SVGGElement>("[data-push-button]")]
    await expect(buttons).toHaveLength(1)
    const first = buttons[0]
    first.focus()
    for (const key of ["Space", "Enter"]) {
      await userEvent.keyboard(`[${key}>]`)
      for (const button of buttons) await expect(button).toHaveAttribute("aria-pressed", "true")
      await userEvent.keyboard(`[/${key}]`)
      for (const button of buttons) await expect(button).toHaveAttribute("aria-pressed", String(args.hold))
    }
    first.blur()
  },
})

const examples = { controls: { disable: true } }

export const Comparison = meta.story({ name: "Scale comparison", render: args => <Preview {...settings(args)} /> })

export const States = meta.story({
  parameters: examples,
  render: () => <div className={layout}>
    {[false, true].map(pressed => <figure key={String(pressed)}>
      <Sample part={buttonPackages["6 × 6, cap Ø 4.35"]} zoom={180} size={132} pressed={pressed} />
      <figcaption>{pressed ? "Pressed" : "Released"}</figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    const widths = (role: string) => [...canvasElement.querySelectorAll<SVGRectElement>(`[data-feature="${role}"]`)].map(r => r.width.baseVal.value)
    const [a, b] = widths("case")
    const [c, d] = widths("cap")
    await expect(a).toBe(b)
    await expect(d).toBeLessThan(c)
  },
})

export const Packages = meta.story({
  parameters: examples,
  render: () => <div className={layout}>
    {Object.entries(buttonPackages).map(([name, part]) => <figure key={name}>
      <Sample part={part} zoom={146} size={108} />
      <figcaption>{name} mm</figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-push-button]")).toHaveLength(11)
    await expect(canvasElement.querySelectorAll('[data-feature="slot"]')).toHaveLength(2)
  },
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className={layout}>
    {[10, 17, 42, 100, 200].map(zoom => <figure key={zoom} className="grid justify-items-center">
      <Sample part={buttonPackages["6 × 6, cap Ø 3.1"]} zoom={zoom} size={124} />
      <figcaption>{zoom}%<div className="mt-1 text-muted-foreground">{partTier("PushButton", GRID * zoom / 100)}</div></figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    const levels = [...canvasElement.querySelectorAll<SVGElement>("[data-push-button]")].map(b => b.dataset.tier)
    await expect(levels).toEqual(["silhouette", "simple", "full", "full", "full"])
  },
})

export const ArduinoUno = meta.story({
  name: "Arduino Uno",
  parameters: { ...examples, layout: "padded" },
  render: () => <BoardPreview model="arduino-uno" />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const button = await canvas.findByRole("button", { name: "RESET" })
    const board = canvasElement.querySelector('[data-slot="component"]')!
    await expect(button.getBoundingClientRect().top).toBeGreaterThan(board.getBoundingClientRect().top)
    button.focus()
    await userEvent.keyboard("[Space>]")
    await expect(button).toHaveAttribute("aria-pressed", "true")
    button.blur()
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"))
    await userEvent.keyboard("[/Space]")
  },
})
