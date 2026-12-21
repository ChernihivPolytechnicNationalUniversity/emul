import { useArgs } from "storybook/preview-api"
import { expect } from "storybook/test"
import { decodeSoonDrawing, encodeSoonDrawing } from "@/docs/soon-drawing"
import { controlsFor } from "@/docs/component-guides"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { soonColors, soonLayout, type SoonColor, type SoonShape, type SoonTier } from "@/schematic/soon"
import preview from "../../../.storybook/preview"
import { Soon } from "./Soon"
import { SoonEditor } from "./SoonEditor"

type Controls = {
  width: number
  height: number
  angle: number
  color: SoonColor
  drawing: string
  label: string
  zoom: number
  tier: "auto" | SoonTier
}

const defaults: Controls = { width: 16.3, height: 15.4, angle: 0, color: "Grey", drawing: "", label: "Ethernet", zoom: 100, tier: "auto" }
const dimension = { type: "number", min: .3, max: 60, step: .01 } as const
const examples = { controls: { disable: true } }
const positions = [
  { name: "Nucleo CN14", label: "Ethernet", width: 16.3, height: 15.4, angle: 0 },
  { name: "Netduino J9", label: "Ethernet", width: 14.6, height: 20.2, angle: 90 },
  { name: "Netduino J8", label: "microSD", width: 14.2, height: 15.9, angle: 0 },
  { name: "Open746I-C P15", label: "LCD", width: 23.5, height: 6.3, angle: 0 },
  { name: "Discovery CN4", label: "Audio", width: 8.3, height: 14.5, angle: 0 },
  { name: "Discovery U9", label: "Microphone", width: 4.7, height: 3.8, angle: 90 },
]

function Sample({ args }: { args: Controls }) {
  const px = GRID * args.zoom / 100 / MM_PER_CELL
  const area = { ...args, shapes: decodeSoonDrawing(args.drawing), pxPerMm: px, tier: args.tier === "auto" ? undefined : args.tier }
  const { span, depth } = soonLayout(area)
  const w = span + 4 / px, h = depth + 4 / px
  return <svg width={w * px} height={h * px} viewBox={[-w / 2, -h / 2, w, h].join(" ")}>
    <Soon {...area} />
  </svg>
}

function Preview(args: Controls) {
  return <Sample args={args} />
}

function Gallery({ items }: { items: { name: string; args: Controls }[] }) {
  return <div className="flex flex-wrap items-end justify-center gap-6 text-center text-xs text-foreground">
    {items.map(({ name, args }) => <figure key={name} className="grid justify-items-center gap-2">
      <div className="grid h-40 place-items-center"><Sample args={args} /></div>
      <figcaption>{name}</figcaption>
    </figure>)}
  </div>
}

const meta = preview.meta({
  title: "Field/Boards/Soon",
  component: Preview,
  parameters: { controls: controlsFor("Soon") },
  args: defaults,
  argTypes: {
    drawing: { table: { disable: true } },
    width: { name: "Width (mm)", description: "Set the horizontal span before rotation.", control: dimension },
    height: { name: "Height (mm)", description: "Set the vertical span before rotation.", control: dimension },
    angle: { name: "Angle (°)", description: "Turn the area around its centre.", control: "inline-radio", options: [0, 90, 180, 270] },
    color: { name: "Blur colour", description: "Choose the shade behind the clock and label.", control: "select", options: soonColors },
    label: { name: "Label", description: "Name the reserved area. Clear the name to keep only the status.", control: "text" },
    zoom: { name: "Field zoom (%)", description: "Scale the area with the field.", control: { type: "range", min: 10, max: 300, step: 1 } },
    tier: { name: "Detail", description: "Auto follows the field zoom.", control: "inline-radio", options: ["auto", "full", "simple", "silhouette"] },
  },
})

export const Playground = meta.story({
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole("img")).toHaveAttribute("data-soon", "Clock")
    await expect(canvasElement.querySelector("a,button,[tabindex],[data-pin],[data-pad]")).toBeNull()
  },
})

const stLink: SoonShape[] = [
  { kind: "Rectangle", x1: 1, y1: 0, x2: 7, y2: 12, color: "Black" },
  { kind: "Rectangle", x1: 1, y1: 71, x2: 7, y2: 98, color: "Black" },
  { kind: "Rectangle", x1: 12, y1: 14, x2: 18, y2: 98, color: "Black" },
  { kind: "Line", x1: 30, y1: 4, x2: 30, y2: 33, color: "Light grey" },
  { kind: "Rectangle", x1: 35, y1: 0, x2: 42, y2: 39, color: "Light grey" },
  { kind: "Line", x1: 47, y1: 4, x2: 47, y2: 33, color: "Light grey" },
  { kind: "Rectangle", x1: 35, y1: 70, x2: 42, y2: 98, color: "Black" },
  { kind: "Rectangle", x1: 70, y1: 34, x2: 87, y2: 72, color: "Black" },
  { kind: "Line", x1: 74, y1: 53, x2: 83, y2: 53 },
]

export const Editor = meta.story({
  name: "Shape editor",
  parameters: { layout: "padded", controls: { exclude: ["zoom", "tier"] } },
  args: { width: 44.2, height: 20.1, label: "", drawing: encodeSoonDrawing(stLink) },
  render: function Edit(args) {
    const [, update] = useArgs()
    return <article className="ref-page ref-example">
      <h1>Shape editor</h1>
      <p className="ref-intro">Sketch a reserved area with rectangles, ellipses and lines. The example follows the Nucleo ST-LINK layout.</p>
      <SoonEditor width={args.width} height={args.height} angle={args.angle} label={args.label}
        color={args.color} initialShapes={decodeSoonDrawing(args.drawing)} onChange={shapes => update({ drawing: encodeSoonDrawing(shapes) })} />
    </article>
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-soon]")).toHaveLength(1)
    await expect(canvasElement.querySelectorAll("[data-soon] [filter]")).toHaveLength(1)
  },
})

export const Colours = meta.story({
  parameters: examples,
  render: () => <Gallery items={soonColors.map(color => ({ name: color, args: { ...defaults, color } }))} />,
  play: async ({ canvasElement }) => {
    const samples = Array.from(canvasElement.querySelectorAll("[data-blur]"))
    await expect(samples.map(node => node.getAttribute("data-blur"))).toEqual(soonColors)
    await expect(new Set(samples.map(node => getComputedStyle(node).fill)).size).toBe(soonColors.length)
    await expect(canvasElement.querySelector("[filter] :is(text, [data-badge], [data-clock])")).toBeNull()
  },
})

export const Labels = meta.story({
  parameters: examples,
  render: () => <Gallery items={[
    { name: "With label", args: defaults },
    { name: "Without label", args: { ...defaults, label: "" } },
    { name: "Long label", args: { ...defaults, label: "Ethernet connector" } },
  ]} />,
  play: async ({ canvas, canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-soon="Clock"] [data-badge]')).toHaveLength(3)
    await expect(canvas.getByRole("img", { name: "Ethernet, drawing pending" })).toHaveTextContent("Ethernet")
    await expect(canvas.getByRole("img", { name: "Drawing pending" })).toHaveTextContent(/^soon$/)
    await expect(canvas.getByRole("img", { name: "Ethernet connector, drawing pending" })).toHaveTextContent(/…$/)
  },
})

export const Placements = meta.story({
  parameters: examples,
  render: () => <Gallery items={positions.map(({ name, ...area }) => ({ name, args: { ...defaults, ...area } }))} />,
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("img")).toHaveLength(6)
    await expect(canvas.getByRole("img", { name: /Microphone/ }).querySelector("text")).toBeNull()
  },
})

export const Zoom = meta.story({
  parameters: examples,
  render: () => <Gallery items={[100, 25, 10].map(zoom => ({ name: zoom + "%", args: { ...defaults, zoom } }))} />,
  play: async ({ canvasElement }) => {
    const states = Array.from(canvasElement.querySelectorAll("[data-soon]"), node => node.getAttribute("data-tier"))
    await expect(states).toEqual(["full", "simple", "silhouette"])
  },
})
