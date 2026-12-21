import { controlsFor } from "@/docs/component-guides"
import { externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { useComparison } from "@/docs/comparison"
import { useState } from "react"
import { useArgs, useEffect } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import { arduinoUno } from "@/schematic/components/arduino-uno"
import { GRID } from "@/schematic/grid"
import { partBox } from "@/schematic/printed-text"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { buttonPackages, buttonTier, buttonWidth, type ButtonPrint, type PushButtonPackage, type PushButtonTier } from "@/schematic/push-button"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { SimStore } from "@/sim/sim-store"
import preview from "../../../.storybook/preview"
import { ComponentView } from "./ComponentView"
import { fieldDetail } from "./detail"
import { PinLayer } from "./PinLayer"
import { PushButton } from "./PushButton"

type Controls = LabelControls & {
  width: number
  height: number
  mount: NonNullable<PushButtonPackage["mount"]>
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
  tier: PushButtonTier | "auto"
}

type SampleProps = {
  part: PushButtonPackage
  zoom: number
  size: number
  label?: PartLabelSpec
  mark?: ButtonPrint
  angle?: number
  tier?: PushButtonTier
  pressed?: boolean
  onPressChange?: (pressed: boolean) => void
}

function Sample({ part, zoom, size, label, mark, angle = 0, tier = buttonTier(GRID * zoom / 100), pressed = false, onPressChange }: SampleProps) {
  const scale = GRID * zoom / 100 / MM_PER_CELL
  const { left, top, right, bottom } = partLayout(buttonWidth(part, tier), part.height, angle, tier === "full" ? label : undefined)
  const width = Math.max(size, (right - left) * scale + 12)
  const height = Math.max(size, (bottom - top) * scale + 12)
  const x = (right + left - width / scale) / 2
  const y = (bottom + top - height / scale) / 2
  return (
    <svg width={width} height={height} viewBox={`${x} ${y} ${width / scale} ${height / scale}`}>
      <PushButton part={part} minHitSize={24 / scale} name={label?.text || mark?.first || "Push button"}
        angle={angle} mark={mark} label={label} pressed={pressed} tier={tier} onPressChange={onPressChange} />
    </svg>
  )
}

const layout = "mx-auto flex max-w-2xl flex-wrap justify-center gap-x-5 gap-y-3 bg-card p-3 text-center text-xs text-card-foreground tabular-nums"

const initial: Controls = {
  width: 6, height: 6, mount: "SMD", leads: 4, angle: 0,
  form: "round", capWidth: 3.6, capHeight: 3.6, hold: false,
  capColor: "Ink", showPrint: true, first: "A", second: "", printX: 0, printY: 0, printScale: 85, printAngle: 0,
  ...labelDefaults, caption: "SW1",
  zoom: 100, tier: "auto",
}

const number = (min: number, max: number, step: number) => ({ type: "number", min, max, step } as const)
const angleRange = { type: "range", min: -360, max: 360, step: 1 } as const
const printOffset = { type: "range", min: -100, max: 100, step: 1 } as const
const limits = {
  printX: printOffset, printY: printOffset,
  width: number(.3, 12, .01), height: number(.3, 12, .01), angle: angleRange,
  capWidth: number(.1, 12, .01), capHeight: number(.1, 12, .01),
  printScale: { type: "range", min: 25, max: 100, step: 1 }, printAngle: angleRange,
  labelSize: number(.25, 5, .05), gap: number(0, 10, .05), offset: number(-30, 30, .1), labelAngle: angleRange,
  zoom: { type: "range", min: 10, max: 220, step: 1 },
} as const

function settings(args: Controls) {
  const data = { ...args }
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    if (args[key] === undefined) continue
    const { min, max } = limits[key]
    data[key] = Math.min(max, Math.max(min, Number.isFinite(args[key]) ? args[key] : initial[key]))
  }
  data.capWidth = Math.min(data.width, data.capWidth)
  data.capHeight = Math.min(data.height, data.capHeight)
  return data
}

function Preview(args: Controls) {
  const compare = useComparison()
  const [down, setDown] = useState(false)
  const { width, height, capWidth, capHeight, mount, leads, form, angle, zoom, tier, hold } = args
  const part = { width, height, capWidth, capHeight, mount, leads, form, capColor: args.capColor }
  const label = externalLabel(args.caption, args)
  const mark = args.showPrint ? { first: args.first?.trim(), second: args.second?.trim(), scale: args.printScale, angle: args.printAngle, x: args.printX, y: args.printY } : undefined
  const detail = tier === "auto" ? buttonTier(GRID * zoom / 100) : tier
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
    width: { name: "Case width (mm)", description: "Resize the case horizontally before rotation.", control: limits.width },
    height: { name: "Case height (mm)", description: "Resize the case vertically before rotation.", control: limits.height },
    mount: { name: "Mount", description: "Show flat pads or drilled holes at full detail.", control: "inline-radio", options: ["SMD", "Through-hole"] },
    leads: { name: "Leads", description: "A fifth lead adds a separate ground pad on the left.", control: "inline-radio", options: [2, 4, 5] },
    angle: { name: "Angle (°)", description: "Turn the case and actuator together.", control: limits.angle },
    form: { name: "Shape", description: "Choose the actuator outline and side slots.", control: "inline-radio", options: ["round", "rectangular", "slotted"] },
    capWidth: { name: "Actuator width (mm)", description: "The actuator stops at the case width.", control: limits.capWidth },
    capHeight: { name: "Actuator height (mm)", description: "The actuator stops at the case height.", control: limits.capHeight },
    capColor: { name: "Actuator colour", options: ["Ink", "Blue", "Ivory"], control: "select", description: "Change the cap and keep its print legible." },
    hold: { name: "Hold down", description: "Keep the actuator pressed after release.", control: "boolean" },
    showPrint: { name: "Show print", control: "boolean", description: "Hide both lines and keep their settings." },
    first: { if: { arg: "showPrint" }, name: "First line", description: "Print text on the actuator.", control: "text" },
    second: { if: { arg: "showPrint" }, name: "Second line", description: "Fit another line below the first.", control: "text" },
    printX: { if: { arg: "showPrint" }, name: "Print X (%)", description: "Move right within the room left on the actuator.", control: printOffset },
    printY: { if: { arg: "showPrint" }, name: "Print Y (%)", description: "Move down within the room left on the actuator.", control: printOffset },
    printScale: { if: { arg: "showPrint" }, name: "Print scale (%)", description: "Scale both lines within the actuator.", control: limits.printScale },
    printAngle: { if: { arg: "showPrint" }, name: "Print angle (°)", description: "Turn the print relative to the actuator.", control: limits.printAngle },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    labelAngle: { ...labelPlacement.labelAngle, control: angleRange },
    zoom: { name: "Field zoom (%)", description: "Scale the case, actuator and label together.", control: limits.zoom },
    tier: { name: "Detail", description: "Auto follows the field zoom.", control: "inline-radio", options: ["auto", "full", "simple", "silhouette"] },
  },
})

export const Playground = meta.story({
  decorators: [(Story, { args }) => {
    const [, updateArgs] = useArgs()
    const data = settings(args)
    useEffect(() => {
      const patch = Object.entries(data).filter(([key, value]) => args[key as keyof Controls] !== value)
      if (patch.length) updateArgs(Object.fromEntries(patch))
    }, [args, data, updateArgs])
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
      <Sample part={buttonPackages.Discovery} zoom={180} size={132} pressed={pressed} />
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
      <figcaption>{name}<div className="mt-1 text-muted-foreground">{part.width} × {part.height} mm</div></figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-push-button]")).toHaveLength(10)
    await expect(canvasElement.querySelectorAll('[data-feature="slot"]')).toHaveLength(2)
  },
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className={layout}>
    {[10, 17, 42, 100, 200].map(zoom => <figure key={zoom} className="grid justify-items-center">
      <Sample part={buttonPackages.Uno} zoom={zoom} size={124} />
      <figcaption>{zoom}%<div className="mt-1 text-muted-foreground">{buttonTier(GRID * zoom / 100)}</div></figcaption>
    </figure>)}
  </div>,
  play: async ({ canvasElement }) => {
    const levels = [...canvasElement.querySelectorAll<SVGElement>("[data-push-button]")].map(b => b.dataset.tier)
    await expect(levels).toEqual(["silhouette", "simple", "full", "full", "full"])
  },
})

const reset = arduinoUno.parts.find(p => p.type === "button" && p.id === "RESET")!
const board = { ...arduinoUno, parts: arduinoUno.parts.filter(p => p !== reset) }
const cableSpace = -Math.min(0, ...board.parts.map(part => partBox(part)?.x ?? 0)) * GRID
const object = { id: "uno", def: board.id, x: 0, y: 0 }
const idle = new SimStore()
const noop = () => {}

function Uno() {
  const [pressed, setPressed] = useState(false)
  const detail = fieldDetail(GRID, 1, 1)
  const scale = GRID / MM_PER_CELL
  const part = buttonPackages.Uno
  const clearanceMm = .45
  const top = Math.max(reset.y * GRID, (part.height / 2 + clearanceMm) * scale)
  return (
    <div className="max-w-full overflow-auto p-5">
      <div className="mx-auto w-fit" style={{ paddingLeft: cableSpace }}>
        <div className="relative" style={{ width: board.width * GRID, height: board.height * GRID }}>
          <div inert>
            <ComponentView definition={board} object={object} grid={GRID} detail={detail} sim={idle}
              sheeted={false} selected={false} parts={{}} onBodyPointerDown={noop} onBodyPointerMove={noop}
              onBodyPointerUp={noop} onBodyContextMenu={noop} onPartChange={noop} />
            <PinLayer definition={board} objects={[object]} grid={GRID} detail={detail}
              selected={new Set()} contacts={new Map()} connected={() => false}
              onPinPointerDown={noop} onPinPointerMove={noop} onPinPointerUp={noop} />
          </div>
          <svg className="absolute overflow-visible" style={{ left: reset.x * GRID - part.width * scale / 2, top: top - part.height * scale / 2 }}
            width={part.width * scale} height={part.height * scale} viewBox={`${-part.width / 2} ${-part.height / 2} ${part.width} ${part.height}`}>
            <PushButton name={reset.label} part={part} pressed={pressed} tier="full" onPressChange={setPressed} />
          </svg>
        </div>
      </div>
    </div>
  )
}

export const ArduinoUno = meta.story({
  name: "Arduino Uno",
  parameters: { ...examples, layout: "padded" },
  render: () => <Uno />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const button = canvas.getByRole("button", { name: "RESET" })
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
