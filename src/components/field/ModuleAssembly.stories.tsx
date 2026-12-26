import { controlsFor } from "@/docs/component-guides"
import { useArgs } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardAssembly, Example, type Settings } from "@/docs/BoardAssembly"
import { moduleSources } from "@/schematic/boards/model"
import { turnControl } from "./label-controls"

const offset = { type: "number", min: -2000, max: 2000, step: 1 } as const

function Preview(args: Settings) {
  const [, update] = useArgs()
  return <BoardAssembly {...args} onRotate={rotation => update({ rotation })} />
}

const meta = preview.meta({
  title: "Field/Assemblies/ModuleAssembly",
  component: Preview,
  parameters: { controls: controlsFor("ModuleAssembly") },
  render: Preview,
  args: { model: "usb-uart-cp2102", rotation: 0, detail: "Focus", zoom: 0, x: 0, y: 0 },
  argTypes: {
    model: { name: "Module", options: moduleSources.map(m => m.id), description: "Choose a breakout module.",
      control: { type: "select", labels: Object.fromEntries(moduleSources.map(m => [m.id,m.name])) } },
    rotation: { ...turnControl, description: "Turn the module clockwise with its contacts and cables." },
    detail: { name: "Detail", options: ["Focus","All parts"], control: "inline-radio", description: "Hide small background parts as you zoom out or keep every part visible." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 0, max: 600, step: 5 }, description: "Set the starting scale. Zero fits the module in the preview." },
    x: { name: "Horizontal offset (px)", control: offset, description: "Move right with a positive value or left with a negative one." },
    y: { name: "Vertical offset (px)", control: offset, description: "Move down with a positive value or up with a negative one." },
  },
  play: async ({ globals, canvasElement }) => {
    if (!globals.exercise) return
    await waitFor(() => expect(canvasElement.querySelector("[data-pcb]")).toBeInTheDocument())
    await expect(canvasElement.querySelector("[data-header],[data-part=Pin]")).toBeInTheDocument()
  },
})

export const Playground = meta.story({})

const example = { layout: "padded" as const, controls: { disable: true } }
export const CP2102 = meta.story({ name: "CP2102", parameters: example, render: () => <Example model="usb-uart-cp2102" /> })
export const CH341A = meta.story({ name: "CH341A", parameters: example, render: () => <Example model="usb-i2c-spi-ch341a" /> })
export const CH340G = meta.story({ name: "CH340G", parameters: example, render: () => <Example model="usb-uart-ch340g" /> })
export const FT232RL = meta.story({ name: "FT232RL", parameters: example, render: () => <Example model="usb-uart-ft232rl" /> })
export const HCSR04 = meta.story({ name: "HC-SR04", parameters: example, render: () => <Example model="hc-sr04" /> })
export const HCSR04P = meta.story({ name: "HC-SR04P", parameters: example, render: () => <Example model="hc-sr04p" /> })
export const RCWL1601 = meta.story({ name: "RCWL-1601", parameters: example, render: () => <Example model="rcwl-1601" /> })
export const FC22 = meta.story({ name: "FC-22", parameters: example, render: () => <Example model="fc22-mq-2" /> })
export const FC22MQ3 = meta.story({ name: "FC-22 MQ-3", parameters: example, render: () => <Example model="fc22-mq-3" /> })
export const FC22MQ9 = meta.story({ name: "FC-22 MQ-9", parameters: example, render: () => <Example model="fc22-mq-9" /> })
export const WaveshareGas = meta.story({ name: "Waveshare gas sensor", parameters: example, render: () => <Example model="waveshare-mq-2" /> })
export const WaveshareGasMQ3 = meta.story({ name: "Waveshare gas sensor MQ-3", parameters: example, render: () => <Example model="waveshare-mq-3" /> })
export const GravityGas = meta.story({ name: "Gravity gas sensor", parameters: example, render: () => <Example model="gravity-mq-2" /> })
export const GravityGasRed = meta.story({ name: "Gravity gas sensor MQ-7B", parameters: example, render: () => <Example model="gravity-mq-7b" /> })
export const GravityGasMQ9B = meta.story({ name: "Gravity gas sensor MQ-9B", parameters: example, render: () => <Example model="gravity-mq-9b" /> })
export const GroveGas = meta.story({ name: "Grove gas sensor", parameters: example, render: () => <Example model="grove-mq-2" /> })
export const GroveGasRed = meta.story({ name: "Grove gas sensor MQ-3", parameters: example, render: () => <Example model="grove-mq-3" /> })
export const KS0040 = meta.story({ name: "Keyestudio KS0040", parameters: example, render: () => <Example model="ks0040" /> })
export const PING = meta.story({ name: "PING)))", parameters: example, render: () => <Example model="parallax-ping" /> })
export const LCD7F = meta.story({ name: "7inch LCD (F)", parameters: example, render: () => <Example model="lcd7-f" /> })
export const LCD1602 = meta.story({ name: "LCD 1602", parameters: example, render: () => <Example model="lcd-1602" /> })
export const LCD1602I2C = meta.story({ name: "LCD 1602 I²C", parameters: example, render: () => <Example model="lcd-1602-i2c" /> })
export const OLEDI2C = meta.story({ name: "OLED 0.96 I²C", parameters: example, render: () => <Example model="oled-ssd1306-i2c" /> })
export const OLEDI2C32 = meta.story({ name: "OLED 0.91 I²C", parameters: example, render: () => <Example model="oled-ssd1306-i2c-32" /> })
export const OLEDSPI = meta.story({ name: "OLED 0.96 SPI", parameters: example, render: () => <Example model="oled-ssd1306-spi" /> })
export const LXLCBST = meta.story({ name: "LX-LCBST", parameters: example, render: () => <Example model="lx-lcbst" /> })
export const KY040 = meta.story({ name: "KY-040", parameters: example, render: () => <Example model="ky-040" /> })
export const US100 = meta.story({ name: "US-100", parameters: example, render: () => <Example model="us-100" /> })
export const LEDStick8 = meta.story({ name: "LED stick ×8", parameters: example, render: () => <Example model="led-stick-8" /> })
export const LEDRing12 = meta.story({ name: "LED ring ×12", parameters: example, render: () => <Example model="led-ring-12" /> })
export const LEDRing16 = meta.story({ name: "LED ring ×16", parameters: example, render: () => <Example model="led-ring-16" /> })
export const LEDRing24 = meta.story({ name: "LED ring ×24", parameters: example, render: () => <Example model="led-ring-24" /> })
export const LEDMatrix8x8 = meta.story({ name: "LED matrix 8×8", parameters: example, render: () => <Example model="led-matrix-8x8" /> })
export const LogicAnalyser = meta.story({ name: "Logic analyser", parameters: example, render: () => <Example model="logic-analyser-8ch" /> })
export const Keypad4x4 = meta.story({ name: "Keypad 4×4", parameters: example, render: () => <Example model="keypad-4x4" /> })
export const JSNSR04T = meta.story({ name: "JSN-SR04T", parameters: example, render: () => <Example model="jsn-sr04t" /> })
