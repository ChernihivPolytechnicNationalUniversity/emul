import { controlsFor } from "@/docs/component-guides"
import { useArgs } from "storybook/preview-api"
import { expect, waitFor } from "storybook/test"
import preview from "../../../.storybook/preview"
import { BoardAssembly, Example, type Settings } from "@/docs/BoardAssembly"
import { boardSources } from "@/schematic/boards/model"
import { turnControl } from "./label-controls"

const offset = { type: "number", min: -2000, max: 2000, step: 1 } as const

function Preview(args: Settings) {
  const [, update] = useArgs()
  return <BoardAssembly {...args} onRotate={rotation => update({ rotation })} />
}

const meta = preview.meta({
  title: "Field/Assemblies/BoardAssembly",
  component: Preview,
  parameters: { controls: controlsFor("BoardAssembly") },
  render: Preview,
  args: { model: "arduino-uno", rotation: 0, detail: "Focus", zoom: 0, x: 0, y: 0 },
  argTypes: {
    model: { name: "Board", options: boardSources.map(b => b.id), description: "Choose a board and its processor.",
      control: { type: "select", labels: Object.fromEntries(boardSources.map(b => [b.id,b.name])) } },
    rotation: { ...turnControl, description: "Turn the board clockwise with its contacts and cables." },
    detail: { name: "Detail", options: ["Focus","All parts"], control: "inline-radio", description: "Hide small background parts as you zoom out or keep every part visible." },
    zoom: { name: "Field zoom (%)", control: { type: "range", min: 0, max: 600, step: 5 }, description: "Set the starting scale. Zero fits the board in the preview." },
    x: { name: "Horizontal offset (px)", control: offset, description: "Move right with a positive value or left with a negative one." },
    y: { name: "Vertical offset (px)", control: offset, description: "Move down with a positive value or up with a negative one." },
  },
  play: async ({ globals, canvasElement }) => {
    if (!globals.exercise) return
    await waitFor(() => expect(canvasElement.querySelector("[data-pcb]")).toBeInTheDocument())
    await expect(canvasElement.querySelector("[data-header]")).toBeInTheDocument()
    await expect(canvasElement.querySelector("[data-push-button]")).toBeInTheDocument()
  },
})

export const Playground = meta.story({})

const example = { layout: "padded" as const, controls: { disable: true } }
export const ArduinoUno = meta.story({ name: "Arduino Uno", parameters: example, render: () => <Example model="arduino-uno" /> })
export const ArduinoNano = meta.story({ name: "Arduino Nano", parameters: example, render: () => <Example model="arduino-nano" /> })
export const WeactBlackpill = meta.story({ name: "WeAct Black Pill", parameters: example, render: () => <Example model="weact-blackpill-f411" /> })
export const Stm32f4Discovery = meta.story({ name: "STM32F4 Discovery", parameters: example, render: () => <Example model="stm32f4-discovery" /> })
export const NucleoF429zi = meta.story({ name: "Nucleo-F429ZI", parameters: example, render: () => <Example model="nucleo-f429zi" /> })
export const NucleoL476rg = meta.story({ name: "Nucleo-L476RG", parameters: example, render: () => <Example model="nucleo-l476rg" /> })
export const OlimexStm32H405 = meta.story({ name: "Olimex STM32-H405", parameters: example, render: () => <Example model="olimex-stm32-h405" /> })
export const OlimexStm32E407 = meta.story({ name: "Olimex STM32-E407", parameters: example, render: () => <Example model="olimex-stm32-e407" /> })
export const NetduinoPlus2 = meta.story({ name: "Netduino Plus 2", parameters: example, render: () => <Example model="netduino-plus-2" /> })
export const Open746iC = meta.story({ name: "Open746I-C", parameters: example, render: () => <Example model="open746i-c" /> })
export const NodemcuDevkit = meta.story({ name: "NodeMCU DevKit 1.0", parameters: example, render: () => <Example model="nodemcu-devkit" /> })
export const NodemcuV3 = meta.story({ name: "NodeMCU V3", parameters: example, render: () => <Example model="nodemcu-v3" /> })
export const M0sDock = meta.story({ name: "Sipeed M0S Dock", parameters: example, render: () => <Example model="m0s-dock" /> })
export const Pico2 = meta.story({ name: "Raspberry Pi Pico 2", parameters: example, render: () => <Example model="pico-2" /> })
export const Pico2W = meta.story({ name: "Raspberry Pi Pico 2 W", parameters: example, render: () => <Example model="pico-2-w" /> })
export const D1Mini = meta.story({ name: "LOLIN D1 mini", parameters: example, render: () => <Example model="d1-mini" /> })
export const D1R1 = meta.story({ name: "WeMos D1 R1", parameters: example, render: () => <Example model="d1-r1" /> })
export const D1R2 = meta.story({ name: "WeMos D1 R2", parameters: example, render: () => <Example model="d1-r2" /> })
