import type { DisplayFrame } from "@/sim/use-simulation"
import { screenCanvas, type Screen } from "@/sim/screen"
import { glowOf } from "./led-glow"

type Channels = readonly [number, number, number]

const channels = new Map<string, Channels>()

function channelsOf(css: string): Channels {
  const known = channels.get(css)
  if (known) return known
  const n = Number.parseInt(css.slice(1), 16)
  const rgb = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff] as const
  channels.set(css, rgb)
  return rgb
}

const blend = (from: Channels, to: Channels, share: number): Channels =>
  [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share, from[2] + (to[2] - from[2]) * share]

const cssOf = (rgb: Channels) => `rgb(${rgb.map(Math.round).join(" ")})`

function litColour(screen: Screen, backlight: number, layer: "glass" | "ink") {
  const lit = channelsOf(screen[layer])
  return screen.unlit ? blend(channelsOf(screen.unlit[layer]), lit, Math.min(1, glowOf(backlight))) : lit
}

export const glassColour = (screen: Screen, backlight: number) => cssOf(litColour(screen, backlight, "glass"))

function resize(canvas: HTMLCanvasElement, width: number, height: number) {
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

export function paintScreen(canvas: HTMLCanvasElement, screen: Screen | undefined, backlight: number) {
  const { width, height } = screen ? screenCanvas(screen) : { width: 1, height: 1 }
  resize(canvas, width, height)
  const context = canvas.getContext("2d")
  if (!context) return
  if (!screen) {
    context.clearRect(0, 0, width, height)
    return
  }
  const glass = litColour(screen, backlight, "glass")
  const ink = litColour(screen, backlight, "ink")
  const image = context.createImageData(width, height)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    data[i] = glass[0]
    data[i + 1] = glass[1]
    data[i + 2] = glass[2]
    data[i + 3] = 255
  }
  const cell = screen.cell ?? { w: screen.width, h: screen.height }
  const gap = screen.cell ? 1 : 0
  for (let y = 0; y < screen.height; y++) {
    const band = screen.bands?.filter((b) => b.from <= y).at(-1)
    const colour = band ? channelsOf(band.ink) : ink
    const row = (y + Math.floor(y / cell.h) * gap) * width
    for (let x = 0; x < screen.width; x++) {
      const share = screen.dots[y * screen.width + x] / 255
      if (!share) continue
      const [r, g, b] = blend(glass, colour, share)
      const at = (row + x + Math.floor(x / cell.w) * gap) * 4
      data[at] = r
      data[at + 1] = g
      data[at + 2] = b
    }
  }
  context.putImageData(image, 0, 0)
}

const shown = new WeakMap<HTMLCanvasElement, number>()

export function paintDisplay(canvas: HTMLCanvasElement, display: DisplayFrame | undefined) {
  const context = canvas.getContext("2d")
  if (!context) return
  if (!display?.frame) {
    if (shown.delete(canvas)) context.clearRect(0, 0, canvas.width, canvas.height)
    return
  }
  if (shown.get(canvas) === display.seq) return
  shown.set(canvas, display.seq)
  context.putImageData(new ImageData(display.frame as unknown as Uint8ClampedArray<ArrayBuffer>, display.width, display.height), 0, 0)
}
