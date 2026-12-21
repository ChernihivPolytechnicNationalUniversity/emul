import { externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { useLayoutEffect, useRef, useState } from "react"
import { expect, waitFor } from "storybook/test"
import { smdLed, smdLedColors, isSmdLed, LED_WIDTH_RATIO, type SmdLedColor, type SmdLedSpec } from "@/schematic/smd-led"
import { arduinoNano } from "@/schematic/components/arduino-nano"
import { partKey, type PartState, type PlacedObject } from "@/schematic/types"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { SimStore } from "@/sim/sim-store"
import { GRID } from "@/schematic/grid"
import { LED_RATED_AMPS, ledLight } from "@/sim/led-light"
import preview from "../../../.storybook/preview"
import { ComponentView, Part } from "./ComponentView"
import { fieldDetail } from "./detail"
import { useThemeName } from "./field-palette"
import { PinLayer } from "./PinLayer"
import { smdLedTiers, type SmdLedTier } from "./smd-led-detail"

const nanoLength = 41 * MM_PER_CELL / 75
const colors = Object.keys(smdLedColors) as SmdLedColor[]
const levels = [0, 1, 5, 10, 25, 50, 75, 90, 100]
const maxCurrent = LED_RATED_AMPS * 1000

type Example = Pick<SmdLedSpec, "color" | "label" | "lengthMm" | "angle"> & { brightness: number; tier: SmdLedTier }

type Controls = {
  current: number
  vf: number
  active: boolean
} & Omit<Example, "tier"> & LabelControls & {
  zoom: number
  tier: "auto" | SmdLedTier
}

function reading({ active, brightness, zoom, tier, color, angle, label, lengthMm }: Controls) {
  const cellPx = GRID * zoom / 100
  const detail = tier === "auto" ? fieldDetail(cellPx, 1, 1).ledTier : tier
  const level = active ? Math.min(100, Math.max(0, brightness)) : 0
  return { cellPx, props: { color, angle, label, lengthMm, brightness: level, tier: detail } }
}

function Sample({ led, size, scale, caption }: { led: Example; size: number; scale: number; caption?: PartLabelSpec }) {
  const length = led.lengthMm ?? 2
  const { print, left, top, right, bottom } = partLayout(length * LED_WIDTH_RATIO, length, led.angle ?? 0, led.tier === "full" ? caption : undefined)
  const width = Math.max(size, (right - left) * scale + 8)
  const height = Math.max(size, (bottom - top) * scale + 8)
  const { brightness, tier, ...spec } = led
  const part = smdLed({ ...spec, id: "LED", x: 0, y: 0, label: caption ? "" : spec.label ?? "" })
  return (
    <svg width={width} height={height} className="overflow-visible" viewBox={[(left + right - width / scale) / 2, (top + bottom - height / scale) / 2, width / scale, height / scale].join(" ")} role="img"
      aria-label={`${led.label || "LED"}, ${led.color}, ${+led.brightness.toFixed(2)}%, ${led.tier}`}>
      <Part part={part} g={(cells) => cells * MM_PER_CELL} level={brightness / 100} ledTier={tier}
        state={{}} mirror={false} textScale={1} partText={() => undefined} />
      <PartLabel print={print} />
    </svg>
  )
}

function Preview(args: Controls) {
  const current = args.active ? Math.min(maxCurrent, Math.max(0, args.current)) : 0
  const light = ledLight(current / 1000, args.vf)
  const { cellPx, props } = reading({ ...args, current, brightness: light.level * 100 })
  return <Sample led={props} caption={externalLabel(args.label, args)} size={GRID} scale={cellPx / MM_PER_CELL} />
}

function renderPreview(args: Controls, mcd?: number, compare = true) {
  const caption = externalLabel(args.label, args)
  const { cellPx, props } = reading(args)
  return (
    <div className="flex flex-wrap items-center justify-center gap-8 bg-card p-4 text-center text-xs text-card-foreground tabular-nums">
      {compare && <figure className="grid max-w-full justify-items-center overflow-auto">
        <Sample led={props} caption={caption} size={216} scale={Math.min(46, 94 / (props.lengthMm ?? 2))} />
        <figcaption>Detail</figcaption>
      </figure>}
      <figure className="grid max-w-full justify-items-center overflow-auto">
        <Sample led={props} caption={caption} size={216} scale={cellPx / MM_PER_CELL} />
        <figcaption className="font-medium capitalize">{props.color.replace("-", " ")} {args.active ? `${+props.brightness.toFixed(2)}%` : "Off"}</figcaption>
        {mcd !== undefined && <div data-current="" className="mt-1 text-muted-foreground">{args.current} mA, {+mcd.toFixed(3)} mcd</div>}
        <div className="capitalize">{props.tier} ({args.zoom}% zoom)</div>
        {mcd !== undefined && <div className="mt-1 text-muted-foreground">{+cellPx.toFixed(2)} px per cell</div>}
      </figure>
    </div>
  )
}

const meta = preview.meta({
  title: "Field/Indicators/SmdLed",
  component: Preview,
  args: {
    ...labelDefaults, current: 5, vf: 2.1, color: "green", lengthMm: nanoLength, angle: 0, label: "PWR",
    active: true, brightness: 100, zoom: 100, tier: "auto",
  },
  argTypes: {
    current: { name: "Current (mA)", description: "Sets the brightness while the LED is on.", control: { type: "range", min: 0, max: maxCurrent, step: 0.01 } },
    vf: { name: "Forward voltage (V)", description: "Used with current to calculate light output.", control: { type: "number", min: 1.6, max: 3.6, step: 0.01 } },
    color: { name: "Emission colour", description: "Change the lens tint and emitted light.", options: colors, control: "select" },
    angle: { name: "Package angle (°)", description: "Turn the package in place.", control: { type: "number", step: 0.01 } },
    lengthMm: { name: "Body length (mm)", description: "Resize the package around its centre.", control: { type: "number", min: 0.5, max: 4, step: 0.01 } },
    showLabel: labelToggle, label: labelText, ...labelPlacement,
    active: { name: "On", description: "Switch off without losing the current setting.", control: "boolean" },
    brightness: { table: { disable: true } },
    zoom: { name: "Field zoom (%)", description: "Scale the LED body and its label together.", control: { type: "range", min: 10, max: 300, step: 1 } },
    tier: { name: "Detail", description: "Auto follows the field zoom.", options: ["auto", ...smdLedTiers.map((tier) => tier.name)], control: "inline-radio" },
  },
})

export const Playground = meta.story({
  args: { zoom: 300 },
  play: async ({ canvasElement, args }) => {
    const { props } = reading(args)
    if (args.active && args.current === 5 && args.vf === 2.1) {
      await expect(canvasElement.querySelector("svg")).toHaveAccessibleName(/51.96%/)
    }
    const leds = canvasElement.querySelectorAll(".smd-led")
    await expect(leds).toHaveLength(1)
    for (const led of leds) {
      await expect(led).toHaveAttribute("data-tier", props.tier)
      await expect(led.closest("svg")?.querySelector("text")?.textContent ?? "").toBe(props.tier === "full" ? props.label ?? "" : "")
    }
  },
})

export const Current = meta.story({
  args: { current: 1, zoom: 100 },
  render: args => {
    const current = args.active ? args.current : 0
    const light = ledLight(current / 1000, args.vf)
    return renderPreview({ ...args, current, brightness: light.level * 100 }, light.mcd)
  },
  play: async ({ canvasElement, args }) => {
    await expect(canvasElement).toHaveTextContent("mcd")
    if (args.active && args.current === 1 && args.vf === 2.1) {
      await expect(canvasElement).toHaveTextContent("22.58%")
      await expect(canvasElement.querySelector("[data-current]")).toHaveTextContent(/^1 mA, 4\.08 mcd$/)
    }
  },
})

const comparison = { controls: { disable: true } }

function Strip({ samples }: { samples: [string, Partial<Example>][] }) {
  return (
    <div data-strip="" className="mx-auto flex max-w-3xl flex-wrap justify-center gap-y-3 bg-card p-3 text-xs text-card-foreground tabular-nums">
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
  name: "Manual brightness",
  argTypes: {
    current: { table: { disable: true } },
    vf: { table: { disable: true } },
    brightness: { name: "Brightness (%)", table: { disable: false }, control: { type: "range", min: 0, max: 100, step: 1 } },
  },
  render: (args) => (
    <>
      {renderPreview(args)}
      <Strip samples={levels.map((brightness) => [`${brightness}%`, { color: args.color, brightness }])} />
    </>
  ),
  play: async ({ canvasElement, args }) => {
    await expect(canvasElement).not.toHaveTextContent("mcd")
    await expect(canvasElement.querySelector("figcaption.font-medium")).toHaveTextContent(args.active ? `${+reading(args).props.brightness.toFixed(2)}%` : "Off")
    const halos = canvasElement.querySelectorAll("[data-strip] circle")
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
      <span className="capitalize">{tier} ({zoom}%)</span>
      <Sample led={led} size={112} scale={36} />
      <canvas width={112} height={112} aria-label={`${tier} LED on canvas`} />
      <Sample led={led} size={112} scale={cellPx / MM_PER_CELL} />
    </div>
  )
}

export const Detail = meta.story({
  name: "Zoom",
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
    for (const { name, budget } of smdLedTiers) {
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
    if (part.type !== "led" || isSmdLed(part)) return part
    const color = colors.find((key) => smdLedColors[key] === part.color)
    if (!color) throw new Error(`Unknown Nano LED colour for ${part.id}`)
    return smdLed({ ...part, color, lengthMm: nanoLength })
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
  parameters: { controls: { include: ["Field zoom (%)"] } },
  render: ({ zoom }) => <div className="p-8"><Nano zoom={zoom} /></div>,
  play: async ({ globals, canvasElement, userEvent, args }) => {
    if (!globals.exercise) return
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
