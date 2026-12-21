import { expect } from "storybook/test"
import { ChipIcon } from "@/schematic/icons"
import { icSymbol } from "@/schematic/ic-symbol"
import type { ComponentDef } from "@/schematic/types"
import { HD44780_A00 } from "@/sim/hd44780-a00"
import type { Screen } from "@/sim/screen"
import { SimStore } from "@/sim/sim-store"
import preview from "../../../.storybook/preview"
import { icCatalogue as catalogue } from "./ic-catalogue"
import { DEFAULT_PIN_NUMBERS } from "./package-number"
import { IcSymbol, type IcSymbolProps } from "./IcSymbol"


function example(custom: boolean, orientationDot: boolean): ComponentDef {
  return {
    id: "example", name: "Example", icon: ChipIcon, category: "power", prefix: "U",
    ...icSymbol({
      title: custom ? "PULSE" : "Logic", orientationDot,
      left: ["IN", { id: "EN", inverted: true, number: 2 }], right: ["OUT"],
      top: ["VDD"], bottom: ["GND"],
      content: custom ? {
        width: 3, height: 1.4,
        draw({ x, y, h }) {
          return { body: [{ type: "path", d: `M${x} ${y + h} h0.5 v-${h} h1 v${h} h1 v-${h} h0.5` }] }
        },
      } : undefined,
    }),
  }
}

function screenFor(id: string, lines: string[]): Screen {
  const cells = id.startsWith("lcd-")
  const width = cells ? 80 : 128
  const height = cells ? 16 : id.endsWith("-32") ? 32 : 64
  const scale = cells ? 1 : 2
  const pitch = cells ? 5 : 6
  const dots = Array.from({ length: width * height }, (_, i) => {
    const x = Math.floor(i % width / scale)
    const y = Math.floor(i / width / scale)
    const code = lines[Math.floor(y / 8)]?.charCodeAt(Math.floor(x / pitch))
    return x % pitch < 5 && (HD44780_A00[code * 8 + y % 8] & (1 << (4 - x % pitch))) ? 255 : 0
  })
  return {
    width, height, dots, version: 1, cell: cells ? { w: 5, h: 8 } : undefined,
    glass: cells ? "#15469a" : "#101727", ink: cells ? "#ffffff" : "#7dd3fc",
  }
}

type PlaygroundArgs = {
  model: string
  orientationDot: boolean
  lit: boolean
  firstLine: string
  secondLine: string
}

type PlaygroundProps = PlaygroundArgs & Omit<IcSymbolProps, "definition" | "sim"> & Partial<Pick<IcSymbolProps, "definition" | "sim">>

function sampleFrame(definition: ComponentDef, lines: string[]): SimStore {
  const sim = new SimStore()
  const palette = [0x8b5cf6, 0x3b82f6, 0x22d3ee, 0x10b981, 0xfacc15, 0xf97316, 0xf43f5e, 0xec4899]
  const pixels = definition.parts.filter(p => p.type === "pixel").map((_, i) => palette[i % palette.length])
  const screen = definition.parts.some(p => p.type === "screen") ? screenFor(definition.id, lines) : undefined
  const frame = { ...sim.viewOf(""), live: true, screen, pixels }
  sim.viewOf = () => frame
  return sim
}

function PlaygroundView({ model, orientationDot, lit, firstLine, secondLine, definition: given, sim: givenSim, ...options }: PlaygroundProps) {
  const definition = given ?? catalogue.find(d => d.id === model) ?? example(model === "custom", orientationDot)
  const sim = givenSim ?? (lit ? sampleFrame(definition, [firstLine, secondLine]) : undefined)
  return <IcSymbol {...options} definition={definition} sim={sim} />
}

const meta = preview.meta({
  title: "Field/Symbols/IcSymbol",
  component: PlaygroundView,
  args: {
    model: "mt3608", numbers: DEFAULT_PIN_NUMBERS, orientationDot: false, wires: "none",
    rotation: 0, mirror: false, zoom: 1.5, textScale: 1,
    lit: true, firstLine: "Temperature", secondLine: "24.8 C",
  },
  argTypes: {
    numbers: { name: "Pin numbers", control: "boolean", description: "Show pin numbers where the model defines them." },
    mirror: { name: "Mirror", control: "boolean", description: "Reflect the package without renumbering." },
    model: { name: "Model",
      control: "select", options: [...catalogue.map(d => d.id), "minimal", "custom"],
      description: "Part whose definition is drawn, or one of the two built-in examples",
    },
    lit: { name: "Sample frame", control: "boolean", description: "Feeds a sample frame to the pixels and the display" },
    firstLine: { name: "First line", control: "text", if: { arg: "lit" }, description: "First line of text on a lit display" },
    secondLine: { name: "Second line", control: "text", if: { arg: "lit" }, description: "Second line of text on a lit display" },
    definition: { table: { disable: true } },
    props: { table: { disable: true } },
    sim: { table: { disable: true } },
    wires: { name: "Wires", description: "Show how wires leave the package.", control: "inline-radio", options: ["none", "outward", "parallel", "mixed"] },
    rotation: { name: "Rotation (°)", description: "Turn the body and its contacts together.", control: "inline-radio", options: [0, 90, 180, 270] },
    zoom: { name: "Zoom", description: "Scale the complete symbol.", control: { type: "range", min: 0.5, max: 3, step: 0.25 } },
    textScale: { name: "Text scale", description: "Enlarge text up to the package limit.", control: { type: "range", min: 0.7, max: 2, step: 0.1 } },
    orientationDot: { table: { disable: true } },
  },
})

export const Playground = meta.story({})
const artwork = { orientationDot: { name: "Orientation dot", control: "boolean", description: "Mark the first corner." } } as const
export const Minimal = meta.story({
  argTypes: { orientationDot: { ...artwork.orientationDot, table: { disable: false } } },
  args: { model: "minimal" },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-pin="GND"]')).toBeInTheDocument()
    await expect(canvasElement.querySelector("[data-pin-number]")).toBeNull()
  },
})
export const Centre = meta.story({ name: "Centred label", args: { model: "dw03", zoom: 2 } })
export const Wired = meta.story({
  args: { model: "hc595", numbers: true, wires: "outward" },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-pin-number="QHS"]')).toHaveTextContent("9")
    await expect(canvasElement.querySelector('[data-overbar="OE"]')).toBeInTheDocument()
  },
})
export const Connections = meta.story({
  args: { model: "mt3608", numbers: true, wires: "mixed" },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-pin="IN"] [data-marker]')).toBeInTheDocument()
    await expect(canvasElement.querySelector('[data-pin="EN"] [data-marker]')).toHaveAttribute("stroke", "var(--wire-black)")
    await expect(canvasElement.querySelectorAll("[data-marker]")).toHaveLength(5)
    await expect(canvasElement.querySelector('[data-pin-number="EN"]')).toHaveTextContent("4")
  },
})
export const Microcontroller = meta.story({ args: { model: "stm32f411ce", zoom: 0.75 } })
export const Pixel = meta.story({ name: "LED pixel", args: { model: "ws2812b", zoom: 2 } })
export const Ring = meta.story({ name: "LED ring", args: { model: "led-ring-16" } })
export const Matrix = meta.story({ name: "LED matrix", args: { model: "led-matrix-8x8" } })
export const Lcd = meta.story({ name: "LCD", args: { model: "lcd-1602" } })
export const Oled = meta.story({ name: "OLED", args: { model: "oled-ssd1306-i2c" } })
export const EdgeHeader = meta.story({
  name: "Edge header",
  args: { model: "oled-ssd1306-spi", zoom: 1.75 },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("[data-pin]")).toHaveLength(7)
    await expect(canvasElement.querySelectorAll("[data-overbar]")).toHaveLength(2)
  },
})
export const Custom = meta.story({ name: "Custom artwork", argTypes: { orientationDot: { ...artwork.orientationDot, table: { disable: false } } }, args: { model: "custom", orientationDot: true, wires: "outward" } })
