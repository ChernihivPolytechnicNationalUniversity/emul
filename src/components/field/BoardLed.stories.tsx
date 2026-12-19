import { useLayoutEffect, useRef, useState } from "react"
import { expect, waitFor } from "storybook/test"
import { boardLed, boardLedColors, type BoardLedColor, type BoardLedSpec } from "@/schematic/board-led"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { partKey, type PartState, type PlacedObject } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { SimStore } from "@/sim/sim-store"
import { GRID } from "@/schematic/grid"
import { LED_RATED_AMPS, ledLight, ledTechnology } from "@/sim/led-light"
import preview from "../../../.storybook/preview"
import { ComponentView, Part } from "./ComponentView"
import { fieldDetail } from "./detail"
import { useThemeName } from "./field-palette"
import { PinLayer } from "./PinLayer"
import { boardLedTiers, type BoardLedTier } from "./board-led-detail"

const nanoLength = 41 * MM_PER_CELL / 75
const colors = Object.keys(boardLedColors) as BoardLedColor[]
const levels = [0, 1, 5, 10, 25, 50, 75, 90, 100]
const maxCurrent = LED_RATED_AMPS * 1000

type Example = Pick<BoardLedSpec, "color" | "label" | "lengthMm" | "angle"> & { brightness: number; tier: BoardLedTier }

type Controls = Omit<Example, "tier"> & {
  active: boolean
  drive: "level" | "current"
  current: number
  vf: number
  zoom: number
  tier: "auto" | BoardLedTier
}

function reading({ active, drive, current, vf, zoom, tier, ...led }: Controls) {
  const light = drive === "current" ? ledLight(Math.min(maxCurrent, Math.max(0, current)) / 1000, vf) : null
  const brightness = active ? Math.min(100, Math.max(0, light ? light.level * 100 : led.brightness)) : 0
  const cellPx = GRID * zoom / 100
  const detail = tier === "auto" ? fieldDetail(cellPx, 1, 1).ledTier : tier
  return { light, cellPx, props: { ...led, brightness, tier: detail } }
}

function Sample({ led, size, scale }: { led: Example; size: number; scale: number }) {
  const span = size / scale
  const { brightness, tier, ...spec } = led
  const part = boardLed({ ...spec, id: "LED", x: 0, y: 0, label: spec.label ?? "" })
  return (
    <svg width={size} height={size} className="overflow-visible" viewBox={`${-span / 2} ${-span / 2} ${span} ${span}`} role="img"
      aria-label={`${led.label || "LED"}, ${led.color}, ${+led.brightness.toFixed(2)}%, ${led.tier}`}>
      <Part part={part} g={(cells) => cells * MM_PER_CELL} level={brightness / 100} ledTier={tier}
        state={{}} mirror={false} textScale={1} partText={() => undefined} />
    </svg>
  )
}

function Preview(args: Controls) {
  const { light, cellPx, props } = reading(args)
  return (
    <div className="flex flex-wrap items-center justify-center gap-8 bg-card p-4 text-center text-xs text-card-foreground tabular-nums">
      <figure className="grid justify-items-center">
        <Sample led={props} size={216} scale={Math.min(46, 94 / (props.lengthMm ?? 2))} />
        <figcaption className="font-medium capitalize">{props.color.replace("-", " ")} · {args.active ? `${+props.brightness.toFixed(2)}%` : "Off"}</figcaption>
        {light && <div className="mt-1 text-muted-foreground">{ledTechnology(args.vf)} · {args.current} mA · {args.active ? +light.mcd.toFixed(3) : 0} mcd</div>}
      </figure>
      <figure className="grid justify-items-center">
        <Sample led={props} size={216} scale={cellPx / MM_PER_CELL} />
        <figcaption className="capitalize">{props.tier} · {args.zoom}% zoom</figcaption>
        {light && <div className="mt-1 text-muted-foreground">{+cellPx.toFixed(2)} px per cell</div>}
      </figure>
    </div>
  )
}

const example = `import { boardLed } from "@/schematic/board-led"

const parts = [
  boardLed({ id: "PWR", x: 3, y: 5, color: "green" }),
  boardLed({ id: "RXLED", label: "RX", x: 4, y: 5, color: "red", angle: 90, lengthMm: 2 }),
]`

const meta = preview.meta({
  title: "Field/BoardLed",
  component: Preview,
  parameters: {
    docs: { description: { component: [
      "Add an SMD indicator to a board’s `parts` array. Coordinates use the same grid cells as the other parts. Connect its `id` to the matching LED in the electrical model. The field supplies the live level (0–1) and selects the detail.",
      "```ts\n" + example + "\n```",
      "The label defaults to the ID. Use `printed: true` for existing silkscreen. Body length defaults to 0.7 cells (1.778 mm), angle to 0° from vertical. Optional `pin` and `mcu` preserve the board connections.",
      "The 26 × 41 housing, 17 × 23 lens, circular halo (radius 24), light falloff and off-state tint are fixed. Only the inner light is blurred. The colour control leaves the electrical model unchanged.",
      "The left view magnifies the selected detail. The right view uses field zoom. Full starts at 12 px per cell and Simple at 5. Below 5 only the silhouette remains. Pass the previous tier to `boardLedTier` for 10% hysteresis during continuous zoom.",
    ].join("\n\n") } },
  },
  args: {
    color: "green", lengthMm: nanoLength, angle: 0, label: "PWR",
    active: true, drive: "level", brightness: 100, current: 1, vf: 2.1, zoom: 100, tier: "auto",
  },
  argTypes: {
    color: { name: "Emission colour", options: colors, control: "select" },
    angle: { name: "Package angle (°)", control: { type: "number", step: 0.01 }, description: "Clockwise from vertical. Angles wrap at 360°." },
    lengthMm: { name: "Body length (mm)", control: { type: "number", min: 0.5, max: 4, step: 0.01 } },
    label: { name: "Label", control: "text", description: "Leave empty for a board without a printed legend." },
    active: { name: "On", control: "boolean" },
    drive: { name: "Drive", options: ["level", "current"], control: { type: "inline-radio", labels: { level: "Brightness", current: "Current" } } },
    brightness: { name: "Brightness (%)", control: { type: "range", min: 0, max: 100, step: 1 }, if: { arg: "drive", eq: "level" } },
    current: { name: "Current (mA)", control: { type: "range", min: 0, max: maxCurrent, step: 0.01 }, if: { arg: "drive", eq: "current" } },
    vf: { name: "Forward voltage (V)", control: { type: "number", min: 1.6, max: 3.6, step: 0.01 }, if: { arg: "drive", eq: "current" },
      description: "Steady current preview using εmul’s LED model. Below 2.4 V uses AlGaInP, otherwise InGaN." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 10, max: 300, step: 1 } },
    tier: { name: "Detail", options: ["auto", ...boardLedTiers.map((tier) => tier.name)], control: "inline-radio" },
  },
})

export const Playground = meta.story({
  parameters: { docs: { source: { code: example, language: "typescript" } } },
  play: async ({ canvasElement, args }) => {
    const { props } = reading(args)
    const leds = canvasElement.querySelectorAll(".board-led")
    await expect(leds).toHaveLength(2)
    for (const led of leds) {
      await expect(led).toHaveAttribute("data-tier", props.tier)
      await expect(led.querySelector("text")?.textContent ?? "").toBe(props.tier === "full" ? props.label ?? "" : "")
    }
  },
})

export const Current = meta.story({
  args: { drive: "current" },
  play: async ({ canvasElement, args }) => {
    if (args.drive === "current" && args.active && args.current === 1 && args.vf === 2.1) {
      await expect(canvasElement).toHaveTextContent("22.58%")
      await expect(canvasElement).toHaveTextContent("4.08 mcd")
    }
  },
})

const comparison = { controls: { disable: true } }

function Strip({ samples }: { samples: [string, Partial<Example>][] }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-y-3 bg-card p-3 text-xs text-card-foreground tabular-nums">
      {samples.map(([name, props]) => (
        <figure key={name} className="grid justify-items-center">
          <Sample led={{ color: "green", lengthMm: 2, brightness: 100, tier: "full", ...props }} size={80} scale={22} />
          <figcaption className="capitalize">{name}</figcaption>
        </figure>
      ))}
    </div>
  )
}

export const Brightness = meta.story({
  parameters: comparison,
  render: () => <Strip samples={levels.map((brightness) => [`${brightness}%`, { brightness }])} />,
  play: async ({ canvasElement }) => {
    const halos = [...canvasElement.querySelectorAll("circle")]
    await expect(halos).toHaveLength(levels.length)
    let previous = -1
    for (const halo of halos) {
      const opacity = Number(getComputedStyle(halo.parentElement!).opacity)
      await expect(halo).toHaveAttribute("r", "24")
      await expect(opacity).toBeGreaterThan(previous)
      previous = opacity
    }
    await expect(previous).toBeCloseTo(0.26)
  },
})

export const Palette = meta.story({
  parameters: comparison,
  render: () => <Strip samples={colors.map((color) => [color.replace("-", " "), { color }])} />,
  play: async ({ canvasElement }) => {
    const lenses = canvasElement.querySelectorAll('[fill="var(--led-lens)"]')
    await expect(new Set([...lenses].map((lens) => getComputedStyle(lens).fill)).size).toBe(11)
  },
})

export const Orientation = meta.story({
  parameters: comparison,
  render: () => <Strip samples={[0, 37.5, 90, 180, 270, 315].map((angle) => [`${angle}°`, { angle, label: "L", lengthMm: 1.55 }])} />,
  play: async ({ canvasElement }) => {
    const labels = canvasElement.querySelectorAll("text")
    await expect(labels).toHaveLength(6)
    for (const label of labels) {
      const transform = label.getCTM()!
      await expect(transform.b).toBeCloseTo(0)
      await expect(transform.a).toBeGreaterThan(0)
    }
  },
})

function DetailRow({ zoom }: { zoom: number }) {
  const cellPx = GRID * zoom / 100
  const tier = fieldDetail(cellPx, 1, 1).ledTier
  const led = { color: "green", label: "PWR", lengthMm: nanoLength, tier, brightness: 100 } as const
  const row = useRef<HTMLDivElement>(null)
  const theme = useThemeName()
  useLayoutEffect(() => {
    const svg = row.current!.querySelector("svg")!
    const canvas = row.current!.querySelector("canvas")!
    const copy = svg.cloneNode(true) as SVGSVGElement
    const nodes = svg.querySelectorAll("*")
    copy.querySelectorAll("*").forEach((node, i) => {
      const style = getComputedStyle(nodes[i])
      node.setAttribute("fill", style.fill)
      node.setAttribute("stroke", style.stroke)
      if (node.localName === "text") node.setAttribute("font-family", style.fontFamily)
    })
    const image = new Image()
    delete canvas.dataset.ready
    image.onload = () => {
      const context = canvas.getContext("2d")!
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0)
      canvas.dataset.ready = "true"
    }
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(copy))
    return () => { image.onload = null }
  }, [tier, theme])
  return (
    <div ref={row} data-detail={tier} className="grid grid-cols-4 items-center justify-items-center border-t">
      <span className="capitalize">{tier} · {zoom}%</span>
      <Sample led={led} size={112} scale={36} />
      <canvas width={112} height={112} aria-label={`${tier} LED on canvas`} />
      <Sample led={led} size={112} scale={cellPx / MM_PER_CELL} />
    </div>
  )
}

export const Detail = meta.story({
  parameters: comparison,
  render: () => (
    <div className="mx-auto max-w-2xl bg-card p-3 text-xs text-card-foreground tabular-nums">
      <div className="grid grid-cols-4 justify-items-center pb-2 font-medium">
        <span>Detail</span><span>SVG</span><span>Canvas</span><span>Field size</span>
      </div>
      {[100, 25, 10].map((zoom) => <DetailRow key={zoom} zoom={zoom} />)}
    </div>
  ),
  play: async ({ canvasElement }) => {
    let previous = Infinity
    for (const { name, budget } of boardLedTiers) {
      const row = canvasElement.querySelector(`[data-detail="${name}"]`)!
      const svg = row.querySelector("svg")!
      const cost = svg.querySelectorAll("*").length + svg.querySelectorAll("text").length
      await expect(cost).toBeLessThanOrEqual(budget)
      await expect(cost).toBeLessThan(previous)
      previous = cost
      const canvas = row.querySelector("canvas")!
      await waitFor(() => expect(canvas.dataset.ready).toBe("true"))
      const [red, green, blue, alpha] = canvas.getContext("2d")!.getImageData(56, 56, 1, 1).data
      await expect(alpha).toBe(255)
      await expect(green).toBeGreaterThan(Math.max(red, blue))
    }
  },
})

const nano = {
  ...arduinoNano,
  parts: arduinoNano.parts.map((part) => {
    if (part.type !== "led") return part
    const color = colors.find((key) => boardLedColors[key] === part.color)
    if (!color) throw new Error(`Unknown Nano LED colour for ${part.id}`)
    return boardLed({ ...part, color, lengthMm: nanoLength })
  }),
}
const object: PlacedObject = { id: "nano", def: nano.id, x: 0, y: 0 }
const idle = new SimStore()
const noop = () => {}

function Nano({ zoom }: { zoom: number }) {
  const grid = GRID * zoom / 100
  const detail = fieldDetail(grid, 1, 1)
  const [parts, setParts] = useState<Record<string, PartState>>({ [partKey(object.id, "PWR")]: { on: true } })
  return (
    <div className="relative mx-auto" style={{ width: nano.width * grid, height: nano.height * grid }}>
      <ComponentView definition={nano} object={object} grid={grid} detail={detail} sim={idle}
        sheeted={false} selected={false} parts={parts} onBodyPointerDown={noop} onBodyPointerMove={noop}
        onBodyPointerUp={noop} onBodyContextMenu={noop} onPartChange={(id, part, patch) => {
          setParts((current) => ({ ...current, [partKey(id, part)]: patch }))
        }} />
      <PinLayer definition={nano} objects={[object]} grid={grid} detail={detail}
        selected={new Set()} contacts={new Map()} connected={() => false}
        onPinPointerDown={noop} onPinPointerMove={noop} onPinPointerUp={noop} />
    </div>
  )
}

export const ArduinoNano = meta.story({
  args: { zoom: 125 },
  parameters: {
    controls: { include: ["zoom"] },
    docs: { description: { story: "The four original LED positions, IDs, colours and printed labels on a copy of the Nano definition. Click an indicator to toggle it." } },
  },
  render: ({ zoom }) => <div className="p-8"><Nano zoom={zoom} /></div>,
  play: async ({ canvasElement, userEvent, args }) => {
    const lamps = [...canvasElement.querySelectorAll<SVGElement>("[data-led]")]
    await expect(lamps.map((lamp) => lamp.dataset.led)).toEqual(["L", "PWR", "RXLED", "TXLED"])
    const tier = fieldDetail(GRID, args.zoom / 100, 1).ledTier
    for (const lamp of lamps) await expect(lamp.dataset.tier).toBe(tier)
    const power = lamps[1]
    const glow = () => Number(power.style.getPropertyValue("--led-glow"))
    await expect(glow()).toBeCloseTo(1)
    await userEvent.click(power)
    await expect(glow()).toBe(0)
    await userEvent.click(power)
    await expect(glow()).toBeCloseTo(1)
  },
})
