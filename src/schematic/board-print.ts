import { roundedBox } from "./pcb"
import type { SilkMark } from "./silkscreen"

type Placement = { x: number; y: number; angle: number; scale: number }

export function boardText(at: Placement, text: string, size: number, inverse: boolean): SilkMark {
  const width = (text.length * .65 + .9) * size
  const height = size * 1.45
  return {
    ...at, role: "legend",
    path: inverse ? roundedBox(width, height, 0, -width / 2, -height / 2) : undefined,
    texts: [{ text, x: 0, y: 0, size, inverse }],
  }
}

export function boardLine(at: Placement, length: number, stroke: number): SilkMark {
  return { ...at, role: "line", path: roundedBox(length, stroke, 0, -length / 2, -stroke / 2) }
}

export function boardLogo(at: Placement, height: number, image: { url: string; ratio: number }): SilkMark {
  return { ...at, role: "logo", height, image: { href: image.url, width: image.ratio * height } }
}
