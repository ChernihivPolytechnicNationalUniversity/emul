import { controlsFor } from "@/docs/component-guides"
import { externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { useComparison } from "@/docs/comparison"
import { useState } from "react"
import { useArgs, useEffect } from "storybook/preview-api"
import { expect } from "storybook/test"
import { open746ic } from "@/schematic/components/open746i-c"
import { GRID } from "@/schematic/grid"
import { jumperLegends, jumperPatterns, jumperTier, selectorWidth, type JumperPattern, type JumperTier } from "@/schematic/jumper"
import type { PinKind } from "@/schematic/types"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import preview from "../../../.storybook/preview"
import { Jumper, type JumperProps } from "./Jumper"
import { titles } from "./pin-controls"

const roles = ["None", "Digital", "Analog", "Power", "Ground", "NC", "Node"] as const
type Role = typeof roles[number]

type Controls = LabelControls & {
  pattern: JumperPattern
  pitch: number
  angle: number
  mirror: boolean
  initial: boolean
  leftCap: boolean
  rightCap: boolean
  inlineSecond: boolean
  post1: Role
  post2: Role
  post3: Role
  post4: Role
  pairPost1: Role
  pairPost2: Role
  rail: string
  leftName: string
  rightName: string
  postSize: number
  showSelectorLabels: boolean
  selectorFields: boolean
  selector1: string
  selector2: string
  selector3: string
  selector4: string
  selector5: string
  selector6: string
  selectorSize: number
  caption: string
  zoom: number
  detail: JumperTier | "auto"
}

const vbat = open746ic.pins.find(pin => pin.id === "VBAT")!
const vref = open746ic.pins.find(pin => pin.id === "VREF+")!
const names = Object.keys(jumperPatterns) as JumperPattern[]
const initial: Controls = {
  pattern: "Three posts", pitch: 2.54, angle: 0, mirror: false, initial: true,
  leftCap: true, rightCap: true, inlineSecond: true,
  post1: "None", post2: "None", post3: "None", post4: "None", pairPost1: "None", pairPost2: "None",
  rail: "", leftName: "", rightName: "", postSize: 1.016,
  showSelectorLabels: true, selectorFields: false, selectorSize: 1.016,
  selector1: "1", selector2: "2", selector3: "3", selector4: "4", selector5: "5", selector6: "6",
  ...labelDefaults, caption: "JP1", labelSize: 1.3, gap: .55, zoom: 100, detail: "auto",
}

function Sample({ pattern, fitted, size, pitchPx, pitch = 1, angle = 0, mirror, contacts, selected, onSelect, legends, selector, label, detail = "auto", onChange }: {
  pattern: JumperPattern
  fitted: number[]
  size: number
  pitchPx: number
  pitch?: number
  angle?: number
  mirror?: boolean
  contacts?: JumperProps["contacts"]
  selected?: string
  onSelect?: JumperProps["onSelect"]
  legends?: JumperProps["legends"]
  selector?: JumperProps["selector"]
  label?: PartLabelSpec
  detail?: Controls["detail"]
  onChange?: (positions: number[]) => void
}) {
  const tier = detail === "auto" ? jumperTier(pitchPx) : detail
  const { columns, rows } = jumperPatterns[pattern]
  const span = selector && tier !== "silhouette" ? selectorWidth(selector,pitch) : columns * pitch
  const layout = partLayout(span, rows * pitch, angle, tier === "full" ? label : undefined)
  if (legends && tier === "full") {
    const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180)
    for (const { x, y, text, size } of jumperLegends(legends, pitch, mirror)) {
      const end = y + Math.sign(y) * text.length * .65 * size
      for (const dx of [x - size * .6, x + size * .6]) for (const dy of [y, end]) {
        const u = c * dx - s * dy, v = s * dx + c * dy
        layout.left = Math.min(layout.left, u)
        layout.right = Math.max(layout.right, u)
        layout.top = Math.min(layout.top, v)
        layout.bottom = Math.max(layout.bottom, v)
      }
    }
  }
  const scale = pitchPx / pitch
  const width = Math.max(size, (layout.right - layout.left) * scale + 8)
  const height = Math.max(size, (layout.bottom - layout.top) * scale + 8)
  const x = (layout.left + layout.right - width / scale) / 2
  const y = (layout.top + layout.bottom - height / scale) / 2
  return <svg width={width} height={height} viewBox={[x,y,width / scale,height / scale].join(" ")} role={onChange ? "group" : "img"}
    aria-label={label?.text || pattern} className="block">
    <Jumper pattern={pattern} fitted={fitted} pitch={pitch} angle={angle} tier={tier} onChange={onChange}
      label={label} mirror={mirror} contacts={contacts} selected={selected} onSelect={onSelect} legends={legends} selector={selector} />
  </svg>
}

function firstPositions(pattern: JumperPattern) {
  if (pattern === "Dual selector") return [1,3]
  return jumperPatterns[pattern].independent ? [1,2] : [1]
}

function initialPositions(args: Controls) {
  if (args.pattern === "Double") return [args.leftCap, args.rightCap].flatMap((on, i) => on ? [i + 1] : [])
  if (args.pattern === "Inline") return [args.initial, args.inlineSecond].flatMap((on, i) => on ? [i + 1] : [])
  return args.initial ? firstPositions(args.pattern) : []
}

function assignedContacts(args: Controls): JumperProps["contacts"] {
  const selected = args.pattern === "Double" ? [args.post1, args.post2, args.post3, args.post4] :
    args.pattern === "Pair" ? [args.pairPost1, args.pairPost2] : []
  const contacts: Record<number, { id: string; kind: PinKind }> = {}
  selected.forEach((role, index) => {
    const kind = (Object.keys(titles) as PinKind[]).find(key => titles[key] === role)
    const name = index === 2 ? args.leftName : index === 3 ? args.rightName : ""
    if (kind) contacts[index + 1] = { id: name?.trim() || String(index + 1), kind }
  })
  return contacts
}

function Interactive(args: Controls & { battery?: boolean; comparison?: boolean }) {
  const { pattern, pitch, angle, mirror, caption, zoom, detail, battery } = args
  const compare = useComparison() || battery || args.comparison
  const [fitted, setFitted] = useState(() => initialPositions(args))
  const [selected, onSelect] = useState<string>()
  const print = externalLabel(caption, args)
  const contacts = battery ? { 2: vbat } : assignedContacts(args)
  const legends = pattern === "Double" ? {
    rail: args.rail?.trim(), left: args.leftName?.trim(), right: args.rightName?.trim(), size: args.postSize,
  } : undefined
  const selector: JumperProps["selector"] = pattern === "Dual selector" && args.showSelectorLabels && args.selectorFields ? {
    posts: [args.selector1, args.selector2, args.selector3, args.selector4, args.selector5, args.selector6],
    size: Math.min(5, Math.max(.25, args.selectorSize || initial.selectorSize)),
  } : undefined
  const common = { pattern, fitted, pitch, angle, mirror, contacts, selected, onSelect, legends, selector, label: print, onChange: setFitted, size: 216 }
  if (!compare) return <figure className="mx-auto w-fit"><Sample {...common} size={GRID} pitchPx={pitch * GRID * zoom / (100 * MM_PER_CELL)} detail={detail} /></figure>
  return <section className="mx-auto flex flex-wrap items-center justify-center gap-3 p-3 text-center text-xs text-foreground">
    <figure className="max-w-full overflow-auto">
      <Sample {...common} pitchPx={Math.min(45, 26 * pitch)} detail="full" />
      <figcaption>Detail</figcaption>
    </figure>
    <figure className="max-w-full overflow-auto">
      <Sample {...common} pitchPx={pitch * GRID * zoom / (100 * MM_PER_CELL)} detail={detail} />
      <figcaption>{zoom}% zoom</figcaption>
    </figure>
    {battery && <output className="w-full text-muted-foreground">{fitted.length ? "VBAT connected to 3.3 V" : "VBAT contact exposed"}</output>}
  </section>
}

function Preview(args: Controls) {
  return <Interactive key={args.pattern + initialPositions(args).join("-")} {...args} />
}

const rotation = { type: "range", min: -180, max: 180, step: 1 } as const
const double = { arg: "pattern", eq: "Double" }
const selectorLabel = (post: number) => ({
  name: "Post " + post + " label", if: { arg: "selectorFields" }, control: "text" as const,
  description: "Name post " + post + " or leave it blank to hide its name.",
})
const post = (number: number, pair = false) => ({
  name: (pair ? "Pair post " : "Post ") + number,
  if: pair ? { arg: "pattern", eq: "Pair" } : double,
  control: "select" as const, options: [...roles],
  description: "Show this contact when the cap is off. None keeps a plain metal post.",
})
const meta = preview.meta({
  title: "Field/Contacts/Jumper",
  component: Preview,
  parameters: { controls: controlsFor("Jumper") },
  args: initial,
  decorators: [(Story, { args }) => {
    const [, update] = useArgs()
    const selectorFields = args.pattern === "Dual selector" && args.showSelectorLabels
    useEffect(() => {
      if (args.selectorFields !== selectorFields) update({ selectorFields })
    }, [args.selectorFields, selectorFields, update])
    return <Story />
  }],
  argTypes: {
    pattern: { name: "Post layout", description: "Choose the post arrangement and the pairs that a cap can join.", options: names, control: "select" },
    pitch: { name: "Pitch (mm)", description: "Set the distance between neighbouring post centres.", control: { type: "range", min: .4, max: 5.08, step: .01 } },
    angle: { name: "Angle (°)", description: "Rotate the bank around its centre.", control: rotation },
    mirror: { name: "Mirror", description: "Reverse the columns before rotation.", control: "boolean" },
    initial: { name: "Start fitted", if: { arg: "pattern", neq: "Double" }, description: "Start on the first pair of each selector. Inline has a separate second cap.", control: "boolean" },
    leftCap: { name: "Left cap", if: double, description: "Start with posts 1 and 3 joined.", control: "boolean" },
    rightCap: { name: "Right cap", if: double, description: "Start with posts 2 and 4 joined.", control: "boolean" },
    inlineSecond: { name: "Second cap", if: { arg: "pattern", eq: "Inline" }, description: "Start with posts 3 and 4 joined.", control: "boolean" },
    post1: post(1), post2: post(2), post3: post(3), post4: post(4), pairPost1: post(1, true), pairPost2: post(2, true),
    rail: { name: "Rail label", if: double, description: "Print the common rail above both columns.", control: "text" },
    leftName: { name: "Left label", if: double, description: "Print the signal below post 3.", control: "text" },
    rightName: { name: "Right label", if: double, description: "Print the signal below post 4.", control: "text" },
    postSize: { name: "Post label size (mm)", if: double, description: "Size all three labels within the post spacing.", control: { type: "number", min: .25, max: 5, step: .001 } },
    selectorFields: { table: { disable: true } },
    showSelectorLabels: { name: "Show post labels", if: { arg: "pattern", eq: "Dual selector" }, control: "boolean",
      description: "Hide the six names together and keep their settings." },
    selector1: selectorLabel(1), selector2: selectorLabel(2), selector3: selectorLabel(3),
    selector4: selectorLabel(4), selector5: selectorLabel(5), selector6: selectorLabel(6),
    selectorSize: { name: "Selector label size (mm)", if: { arg: "selectorFields" },
      description: "Size all six names within the row spacing.", control: { type: "number", min: .25, max: 5, step: .001 } },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the posts and cap together.", control: { type: "range", min: 10, max: 200, step: 1 } },
    detail: { name: "Detail", description: "Follow the field zoom or keep one drawing.", options: ["auto","full","simple","silhouette"], control: "inline-radio" },
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, canvasElement, userEvent, args }) => {
    if (!globals.exercise) return
    const [a,b] = jumperPatterns[args.pattern].choices[0]
    const field = canvas.getByRole("button", { name: "Posts " + a + "–" + b })
    const caps = () => canvasElement.querySelectorAll("[data-shunt]")
    const start = initialPositions(args)
    const count = start.length
    await userEvent.click(field)
    await expect(caps()).toHaveLength(start.includes(1) ? count - 1 : count + 1)
    await userEvent.click(field)
    await expect(caps()).toHaveLength(count)
    await userEvent.unhover(field)
    field.blur()
  },
})

export const Comparison = meta.story({ name: "Scale comparison" })

function Layout({ pattern }: { pattern: JumperPattern }) {
  const [fitted, setFitted] = useState(() => firstPositions(pattern))
  const { rows, columns } = jumperPatterns[pattern]
  return <figure>
    <Sample pattern={pattern} fitted={fitted} onChange={setFitted} size={146} pitchPx={33} />
    <figcaption>{pattern} ({rows} × {columns})</figcaption>
  </figure>
}

const examples = { controls: { disable: true } }
export const Layouts = meta.story({
  name: "Post layouts",
  parameters: examples,
  render: () => <div className="flex flex-wrap justify-center gap-3 p-3 text-center text-xs">
    {names.map(pattern => <Layout key={pattern} pattern={pattern} />)}
  </div>,
})

export const Power = meta.story({
  name: "Power selector",
  args: { pattern: "Power block" },
  render: args => <Interactive key={args.pattern + args.initial} {...args} comparison />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    for (const pair of ["2–5","3–6","1–4"]) {
      const button = canvas.getAllByRole("button", { name: "Posts " + pair })[0]
      await userEvent.click(button)
      await expect(canvasElement.querySelectorAll("[data-shunt]")).toHaveLength(2)
      await expect(canvasElement.querySelector("[data-shunt]")).toHaveAttribute("data-shunt", pair.replace("–", "-"))
      await userEvent.unhover(button)
      button.blur()
    }
  },
})

export const Battery = meta.story({
  name: "Open746I-C VBAT",
  parameters: examples,
  render: () => <Interactive {...initial} pattern="Pair" caption="VBAT" battery />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const button = canvas.getAllByRole("button", { name: "Posts 1–2" })[0]
    await expect(canvasElement.querySelector("[data-pin]")).toBeNull()
    button.focus()
    await userEvent.keyboard("[Space]")
    await expect(canvasElement.querySelectorAll('[data-pin="VBAT"]')).toHaveLength(2)
    await userEvent.keyboard("[Enter]")
    await expect(canvasElement.querySelector("[data-pin]")).toBeNull()
    button.blur()
  },
})

const supplied = (id: string) => {
  const part = open746ic.parts.find(item => item.id === id)
  return part?.type === "switch" && !!part.initial?.on
}

export const PowerJmp = meta.story({
  name: "Open746I-C POWER JMP",
  args: {
    pattern: "Double", leftCap: supplied("VBATJ"), rightCap: supplied("VREFJ"),
    post3: titles[vbat.kind] as Role, post4: titles[vref.kind] as Role,
    caption: "POWER JMP", side: "right", labelAngle: 90, labelSize: 1.143, gap: .7, zoom: 160,
    rail: "3.3V", leftName: vbat.id, rightName: vref.id,
  },
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    for (const [name, pin] of [["2–4", vref], ["1–3", vbat]] as const) {
      const button = canvas.getByRole("button", { name: "Posts " + name })
      await userEvent.click(button)
      await expect(canvasElement.querySelectorAll("[data-pin]")).toHaveLength(1)
      await expect(canvasElement.querySelector("[data-pin]")).toHaveAttribute("data-pin", pin.id)
      await userEvent.keyboard("[Enter]")
      await expect(canvasElement.querySelector("[data-pin]")).toBeNull()
      await userEvent.unhover(button)
      button.blur()
    }
  },
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <div className="flex flex-wrap justify-center gap-3 text-center text-xs tabular-nums">
    {[10, 20, 40, 70, 100, 160].map(zoom => <figure key={zoom}>
      {[1, 0].map(position => <Sample key={position} pattern="Three posts" fitted={position ? [position] : []} size={125} pitchPx={GRID * zoom / 100} />)}
      <figcaption>{zoom}%</figcaption>
    </figure>)}
  </div>,
})
