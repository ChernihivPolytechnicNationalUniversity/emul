import { partTier, type Tier } from "@/schematic/detail"
import { controlsFor } from "@/docs/component-guides"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { useComparison } from "@/docs/comparison"
import { useState } from "react"
import { expect } from "storybook/test"
import { open746ic } from "@/schematic/components/open746i-c"
import { GRID } from "@/schematic/grid"
import { jumperExtent, jumperPatterns, toggleJumper, type JumperPattern } from "@/schematic/jumper"
import type { HeaderRotation } from "@/schematic/pin-header"
import type { PinKind } from "@/schematic/types"
import { partLayout, readingFlip } from "@/schematic/part-label"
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
  viewRotation: HeaderRotation
  fitted: number[]
  contact: Role
  contactPost: number
  postLabels: string
  postLabelSize: number
  caption: string
  zoom: number
  tier: Tier | "auto"
}

const vbat = open746ic.pins.find(pin => pin.id === "VBAT")!
const vref = open746ic.pins.find(pin => pin.id === "VREF+")!
const names = Object.keys(jumperPatterns) as JumperPattern[]
const initial: Controls = {
  pattern: "Three posts", pitch: 2.54, angle: 0, mirror: false, viewRotation: 0, fitted: [1],
  contact: "None", contactPost: 3, postLabels: "", postLabelSize: 1.016,
  ...labelDefaults, caption: "JP1", labelSize: 1.3, gap: .55, zoom: 100, tier: "auto",
}

type SampleProps = Omit<JumperProps, "tier"> & { size: number; pitchPx: number; detail?: Controls["tier"] }

function Sample({ size, pitchPx, detail = "auto", ...part }: SampleProps) {
  const { pattern, pitch = 1, angle = 0, postLabels, postLabelSize, label, onChange, viewRotation = 0 } = part
  const tier = detail === "auto" ? partTier("Jumper", pitchPx) : detail
  const extent = jumperExtent(pattern, pitch, tier === "silhouette" ? undefined : postLabels, postLabelSize)
  const layout = partLayout(extent.width, extent.height, angle, tier === "full" ? label : undefined)
  const scale = pitchPx / pitch
  const turned = viewRotation % 180 !== 0
  const span = [(layout.right - layout.left) * scale + 8, (layout.bottom - layout.top) * scale + 8]
  const width = Math.max(size, span[turned ? 1 : 0])
  const height = Math.max(size, span[turned ? 0 : 1])
  const x = (layout.left + layout.right) / 2
  const y = (layout.top + layout.bottom) / 2
  return <svg width={width} height={height} viewBox={[-width / scale / 2,-height / scale / 2,width / scale,height / scale].join(" ")} role={onChange ? "group" : "img"}
    aria-label={label?.text || pattern} className="block">
    <g transform={`rotate(${viewRotation}) translate(${-x} ${-y})`}>
      <Jumper {...part} pitch={pitch} tier={tier} label={label && { ...label, angle: (label.angle ?? 0) + readingFlip((label.angle ?? 0) + viewRotation, { turn: viewRotation }) }} />
    </g>
  </svg>
}

function firstPositions(pattern: JumperPattern) {
  if (pattern === "Dual selector") return [1,3]
  return jumperPatterns[pattern].independent ? [1,2] : [1]
}

function initialPositions({ pattern, fitted }: Controls) {
  return fitted.filter(position => position <= jumperPatterns[pattern].choices.length)
    .reduce<number[]>((kept, position) => toggleJumper(pattern, kept, position), [])
}

function exposed({ contact, contactPost, postLabels }: Controls): JumperProps["contacts"] {
  const kind = (Object.keys(titles) as PinKind[]).find(key => titles[key] === contact)
  return kind && { [contactPost]: { id: postNames(postLabels)[contactPost - 1] || String(contactPost), kind } }
}

const postNames = (text = "") => text.split(",").map(name => name.trim())

function Interactive({ contacts, comparison, status, ...args }: Controls & { contacts?: JumperProps["contacts"]; comparison?: boolean; status?: (fitted: number[]) => string }) {
  const { pattern, pitch, angle, mirror, viewRotation, caption, zoom, tier: detail } = args
  const compare = useComparison() || comparison
  const [value, onChange] = useState(() => initialPositions(args))
  const [selected, onSelect] = useState<string>()
  const { columns, rows } = jumperPatterns[pattern]
  const postLabels = postNames(args.postLabels).slice(0, columns * rows)
  const common = {
    pattern, value, pitch, angle, mirror, viewRotation, selected, onSelect, onChange, postLabels, size: 216,
    postLabelSize: Math.min(5, Math.max(.25, args.postLabelSize || initial.postLabelSize)),
    contacts: contacts ?? exposed(args), label: externalLabel(caption, args),
  }
  const pitchPx = pitch * GRID * zoom / (100 * MM_PER_CELL)
  if (!compare) return <figure className="mx-auto w-fit"><Sample {...common} size={GRID} pitchPx={pitchPx} detail={detail} /></figure>
  return <section className="mx-auto flex flex-wrap items-center justify-center gap-3 p-3 text-center text-xs text-foreground">
    <figure className="max-w-full overflow-auto">
      <Sample {...common} pitchPx={Math.min(45, 26 * pitch)} detail="full" />
      <figcaption>Detail</figcaption>
    </figure>
    <figure className="max-w-full overflow-auto">
      <Sample {...common} pitchPx={pitchPx} detail={detail} />
      <figcaption>{zoom}% zoom</figcaption>
    </figure>
    {status && <output className="w-full text-muted-foreground">{status(value)}</output>}
  </section>
}

function Preview(args: Controls) {
  return <Interactive key={args.pattern + initialPositions(args).join("-")} {...args} />
}

const meta = preview.meta({
  title: "Field/Contacts/Jumper",
  component: Preview,
  parameters: { controls: controlsFor("Jumper") },
  args: initial,
  argTypes: {
    pattern: { name: "Post layout", description: "Choose the post arrangement and the pairs that a cap can join.", options: names, control: "select" },
    pitch: { name: "Pitch (mm)", description: "Set the distance between neighbouring post centres.", control: { type: "range", min: .4, max: 5.08, step: .01 } },
    angle: { name: "Angle (°)", description: "Rotate the bank around its centre.", control: angleControl },
    mirror: { name: "Mirror", description: "Reverse the columns before rotation.", control: "boolean" },
    viewRotation: { name: "Board rotation (°)", description: "Turn the board with the part. Post names stay readable.", options: [0, 90, 180, 270], control: "inline-radio" },
    fitted: { name: "Fitted caps", description: "Start with these positions covered, counted in the order of the post pairs. A cap that needs a covered post replaces the earlier one.", options: [1, 2, 3, 4], control: "inline-check" },
    contact: { name: "Exposed contact", description: "Turn one post into a wire contact while no cap covers it.", options: [...roles], control: "select" },
    contactPost: { name: "Contact post", if: { arg: "contact", neq: "None" }, description: "Choose which post carries the contact.", options: [1, 2, 3, 4, 5, 6], control: "inline-radio" },
    postLabels: { name: "Post labels", description: "List the post names in order, separated by commas. An empty place leaves its post unnamed.", control: "text" },
    postLabelSize: { name: "Post label size (mm)", if: { arg: "postLabels", truthy: true }, description: "Size every post name within the post spacing.", control: { type: "number", min: .25, max: 5, step: .001 } },
    showLabel: labelToggle, caption: labelText, ...labelPlacement,
    zoom: { name: "Field zoom (%)", description: "Scale the posts and cap together.", control: { type: "range", min: 10, max: 200, step: 1 } },
    tier: detailControl,
  },
})

export const Playground = meta.story({
  play: async ({ globals, canvas, canvasElement, userEvent, args }) => {
    if (!globals.exercise) return
    const [a,b] = jumperPatterns[args.pattern].choices[0]
    const field = canvas.getByRole("button", { name: ["Posts " + a + "–" + b, externalLabel(args.caption, args)?.text].filter(Boolean).join(", ") })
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
    <Sample pattern={pattern} value={fitted} onChange={setFitted} size={146} pitchPx={33} />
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
  render: args => <Interactive key={args.pattern + args.fitted} {...args} comparison />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    for (const pair of ["2–5","3–6","1–4"]) {
      const button = canvas.getAllByRole("button", { name: RegExp("^Posts " + pair) })[0]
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
  render: () => <Interactive {...initial} pattern="Pair" caption="VBAT" contacts={{ 2: vbat }} comparison
    status={fitted => fitted.length ? "VBAT connected to 3.3 V" : "VBAT contact exposed"} />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    const button = canvas.getAllByRole("button", { name: /^Posts 1–2/ })[0]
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
    pattern: "Double", fitted: ["VBATJ", "VREFJ"].flatMap((id, i) => supplied(id) ? [i + 1] : []),
    caption: "POWER JMP", side: "right", labelAngle: 90, labelSize: 1.143, gap: .7, zoom: 160,
    postLabels: ["3.3V", "3.3V", vbat.id, vref.id].join(", "),
  },
  render: args => <Interactive key={args.pattern + args.fitted} {...args} contacts={{ 3: vbat, 4: vref }} />,
  play: async ({ globals, canvas, canvasElement, userEvent }) => {
    if (!globals.exercise) return
    for (const [name, pin] of [["2–4", vref], ["1–3", vbat]] as const) {
      const button = canvas.getByRole("button", { name: RegExp("^Posts " + name) })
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
      {[1, 0].map(position => <Sample key={position} pattern="Three posts" value={position ? [position] : []} size={125} pitchPx={GRID * zoom / 100} />)}
      <figcaption>{zoom}%</figcaption>
    </figure>)}
  </div>,
})
