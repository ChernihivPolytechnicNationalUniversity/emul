import { partTier, type Tier } from "@/schematic/detail"
import { controlsFor } from "@/docs/component-guides"
import { BoardPreview } from "@/docs/BoardAssembly"
import { angleControl, detailControl, externalLabel, labelDefaults, labelPlacement, labelText, labelToggle, type LabelControls } from "./label-controls"
import { partLayout, type PartLabelSpec } from "@/schematic/part-label"
import { PartLabel } from "./PartLabel"
import { useLayoutEffect, useRef } from "react"
import { expect, waitFor } from "storybook/test"
import { casesOf } from "@/schematic/part-standard"
import { smdLed, smdLedColors, type SmdLedColor, type SmdLedSpec } from "@/schematic/smd-led"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { GRID } from "@/schematic/grid"
import { LED_RATED_AMPS, ledLight } from "@/sim/led-light"
import preview from "../../../.storybook/preview"
import { caseControl, whenCustom } from "./case-controls"
import { SmdLed } from "./SmdLed"
import { ledHaloRadius, ledUnit } from "./smd-led-detail"
import { useThemeName } from "./field-palette"

const colors = Object.keys(smdLedColors) as SmdLedColor[]
const levels = [0, 1, 5, 10, 25, 50, 75, 90, 100]
const ledBudgets: { name: Tier; budget: number }[] = [
  { name: "full", budget: 20 }, { name: "simple", budget: 6 }, { name: "silhouette", budget: 3 },
]
const maxCurrent = LED_RATED_AMPS * 1000
const lit = { arg: "active" }

type Example = Pick<SmdLedSpec, "color" | "label" | "lengthMm" | "widthMm" | "angle"> & { brightness: number; tier: Tier }

type Controls = {
  current: number
  vf: number
  active: boolean
} & Omit<Example, "tier"> & LabelControls & {
  package: string
  zoom: number
  tier: "auto" | Tier
}

function reading({ active, brightness, zoom, tier, color, angle, label, package: name, ...custom }: Controls) {
  const cellPx = GRID * zoom / 100
  const detail = tier === "auto" ? partTier("SmdLed", cellPx) : tier
  const level = active ? Math.min(100, Math.max(0, brightness)) : 0
  const { width: widthMm, height: lengthMm } = casesOf("SmdLed")[name] ?? { width: custom.widthMm, height: custom.lengthMm }
  return { cellPx, props: { color, angle, label, lengthMm, widthMm, brightness: level, tier: detail } }
}

function Sample({ led, size, scale, caption }: { led: Example; size: number; scale: number; caption?: PartLabelSpec }) {
  const { brightness, tier, ...spec } = led
  const part = smdLed({ ...spec, id: "LED", x: 0, y: 0, label: caption ? "" : spec.label ?? "" })
  const { widthMm, lengthMm } = part.smd
  const haloRadius = ledHaloRadius(scale * MM_PER_CELL, ledUnit(lengthMm))
  const { print, left, top, right, bottom } = partLayout(widthMm, lengthMm, led.angle ?? 0, tier === "full" ? caption : undefined)
  const width = Math.max(size, (right - left) * scale + 8)
  const height = Math.max(size, (bottom - top) * scale + 8)
  return (
    <svg width={width} height={height} className="overflow-visible" viewBox={[(left + right - width / scale) / 2, (top + bottom - height / scale) / 2, width / scale, height / scale].join(" ")} role="img"
      aria-label={`${led.label || "LED"}, ${led.color}, ${+led.brightness.toFixed(2)}%, ${led.tier}`}>
      <SmdLed part={part} g={(cells) => cells * MM_PER_CELL} level={brightness / 100} tier={tier} haloRadius={haloRadius} partText={() => undefined} />
      <PartLabel print={print} />
    </svg>
  )
}

function Preview(args: Controls) {
  const current = args.active ? Math.min(maxCurrent, Math.max(0, args.current)) : 0
  const light = ledLight(current / 1000, args.vf)
  const { cellPx, props } = reading({ ...args, current, brightness: light.level * 100 })
  return <Sample led={args.showLabel ? props : { ...props, label: "" }} caption={externalLabel(args.label, args)} size={GRID} scale={cellPx / MM_PER_CELL} />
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
  parameters: { controls: { include: [...controlsFor("SmdLed").include!, "Brightness (%)"] } },
  args: {
    active: true, current: 5, vf: 2.1, color: "green", package: "0805", lengthMm: 2, widthMm: 1.25, angle: 0,
    ...labelDefaults, label: "PWR", brightness: 100, zoom: 100, tier: "auto",
  },
  argTypes: {
    active: { name: "On", description: "Switch off without losing the current setting.", control: "boolean" },
    current: { if: lit, name: "Current (mA)", description: "Sets the brightness of the lamp.", control: { type: "range", min: 0, max: maxCurrent, step: 0.01 } },
    vf: { if: lit, name: "Forward voltage (V)", description: "Used with current to calculate light output.", control: { type: "number", min: 1.6, max: 3.6, step: 0.01 } },
    color: { name: "Emission colour", description: "Change the lens tint and emitted light.", options: colors, control: "select" },
    angle: { name: "Angle (°)", description: "Turn the package in place.", control: angleControl },
    package: caseControl("SmdLed"),
    lengthMm: { ...whenCustom, name: "Body length (mm)", description: "Measure from terminal to terminal.", control: { type: "number", min: 0.5, max: 4, step: 0.01 } },
    widthMm: { ...whenCustom, name: "Body width (mm)", description: "Widen the case and its lens together.", control: { type: "number", min: 0.3, max: 4, step: 0.01 } },
    showLabel: labelToggle, label: labelText, ...labelPlacement,
    brightness: { table: { disable: true } },
    zoom: { name: "Field zoom (%)", description: "Scale the LED body and its label together.", control: { type: "range", min: 10, max: 300, step: 1 } },
    tier: detailControl,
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
    brightness: { if: lit, name: "Brightness (%)", table: { disable: false }, control: { type: "range", min: 0, max: 100, step: 1 } },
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
      const opacity = Number(getComputedStyle(halo).opacity)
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
  render: () => <Strip samples={[0, 37.5, 90, 180, 270, 315].map((angle) => [`${angle}°`, { angle, label: "L", lengthMm: 1.6 }])} />,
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
  const tier = partTier("SmdLed", cellPx)
  const led = { color: "green", label: "PWR", tier, brightness: 100 } as const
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
      node.setAttribute("opacity", style.opacity)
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
      <Sample led={led} size={112} scale={25} />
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
      {[100, 20, 10].map((zoom) => <DetailRow key={zoom} zoom={zoom} />)}
    </div>
  ),
  play: async ({ canvasElement }) => {
    let previous = Infinity
    for (const { name, budget } of ledBudgets) {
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

export const ArduinoNano = meta.story({
  args: { zoom: 0 },
  argTypes: { zoom: { description: "Zero fits the entire assembly.", control: { type: "range", min: 0, max: 300, step: 5 } } },
  parameters: { controls: { include: ["Field zoom (%)"] } },
  render: ({ zoom }) => <BoardPreview model="arduino-nano" zoom={zoom} lit="PWR" />,
  play: async ({ globals, canvasElement, userEvent, args }) => {
    if (!globals.exercise) return
    await waitFor(() => expect(canvasElement.querySelectorAll("[data-led]")).toHaveLength(4))
    const lamps = [...canvasElement.querySelectorAll<SVGElement>("[data-led]")]
    await expect(lamps.map((lamp) => lamp.dataset.led)).toEqual(["L", "PWR", "RXLED", "TXLED"])
    const view = canvasElement.querySelector<HTMLElement>("[data-board-view]")!
    const tier = partTier("SmdLed", GRID * new DOMMatrix(getComputedStyle(view).transform).a)
    if (!args.zoom) {
      const frame = view.closest("[data-zoom]")!.getBoundingClientRect()
      for (const layer of ["[data-face]", "[data-pins]"]) {
        const box = view.querySelector(layer)!.getBoundingClientRect()
        await expect(box.top).toBeGreaterThanOrEqual(frame.top)
        await expect(box.bottom).toBeLessThanOrEqual(frame.bottom)
      }
    }
    for (const lamp of lamps) await expect(lamp.dataset.tier).toBe(tier)
    const power = lamps[1]
    const glow = () => Number(getComputedStyle(power).getPropertyValue("--led-glow"))
    await expect(glow()).toBeCloseTo(1)
    await userEvent.click(power)
    await expect(glow()).toBe(0)
    await userEvent.click(power)
    await expect(glow()).toBeCloseTo(1)
  },
})
