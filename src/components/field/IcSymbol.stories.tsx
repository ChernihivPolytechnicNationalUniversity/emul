import { expect } from "storybook/test"
import { ChipIcon } from "@/schematic/icons"
import { icSymbol } from "@/schematic/ic-symbol"
import type { ComponentDef } from "@/schematic/types"
import { SimStore } from "@/sim/sim-store"
import preview from "../../../.storybook/preview"
import { icCatalogue as catalogue } from "./ic-catalogue"
import { DEFAULT_PIN_NUMBERS } from "./package-number"
import { IcSymbol, type IcSymbolProps } from "./IcSymbol"
import { turnControl } from "./label-controls"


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

type PlaygroundArgs = {
  model: string
  orientationDot: boolean
  lit: boolean
}

type PlaygroundProps = PlaygroundArgs & Omit<IcSymbolProps, "definition" | "sim"> & Partial<Pick<IcSymbolProps, "definition" | "sim">>

function sampleFrame(definition: ComponentDef): SimStore {
  const sim = new SimStore()
  const palette = [0x8b5cf6, 0x3b82f6, 0x22d3ee, 0x10b981, 0xfacc15, 0xf97316, 0xf43f5e, 0xec4899]
  const pixels = definition.parts.filter(p => p.type === "pixel").map((_, i) => palette[i % palette.length])
  const frame = { ...sim.viewOf(""), live: true, pixels }
  sim.viewOf = () => frame
  return sim
}

function PlaygroundView({ model, orientationDot, lit, definition: given, sim: givenSim, ...options }: PlaygroundProps) {
  const definition = given ?? catalogue.find(d => d.id === model) ?? example(model === "custom", orientationDot)
  const sim = givenSim ?? (lit ? sampleFrame(definition) : undefined)
  return <IcSymbol {...options} definition={definition} sim={sim} />
}

const meta = preview.meta({
  title: "Field/Symbols/IcSymbol",
  component: PlaygroundView,
  args: {
    model: "mt3608", numbers: DEFAULT_PIN_NUMBERS, orientationDot: false, wires: "none",
    rotation: 0, mirror: false, zoom: 1.5, textScale: 1,
    lit: true,
  },
  argTypes: {
    numbers: { name: "Pin numbers", control: "boolean", description: "Show pin numbers where the model defines them." },
    mirror: { name: "Mirror", control: "boolean", description: "Reflect the package without renumbering." },
    model: { name: "Model",
      control: "select", options: [...catalogue.map(d => d.id), "minimal", "custom"],
      description: "Part whose definition is drawn, or one of the two built-in examples",
    },
    lit: { name: "Sample frame", control: "boolean", description: "Feeds a sample frame to the pixels" },
    definition: { table: { disable: true } },
    props: { table: { disable: true } },
    sim: { table: { disable: true } },
    wires: { name: "Wires", description: "Show how wires leave the package.", control: "inline-radio", options: ["none", "outward", "parallel", "mixed"] },
    rotation: { ...turnControl, description: "Turn the body and its contacts together." },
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
export const Custom = meta.story({ name: "Custom artwork", argTypes: { orientationDot: { ...artwork.orientationDot, table: { disable: false } } }, args: { model: "custom", orientationDot: true, wires: "outward" } })
