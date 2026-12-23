import { roundedBox } from "./pcb"
import type { SilkMark } from "./silkscreen"

const CAP_HEIGHT_EM = .75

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

export type BracketSpec = { text: string; size: number; length: number; stroke: number; arm: number; gap: number; flip?: boolean }

export function boardBracket(at: Placement, { text, size, length, stroke, arm, gap, flip }: BracketSpec): SilkMark {
  const side = flip ? -1 : 1
  const half = length / 2, inner = half - stroke, back = side * stroke / 2, tip = -side * arm
  return {
    ...at, role: "legend", group: true,
    path: `M${-half} ${back}H${half}V${tip}H${inner}V${-back}H${-inner}V${tip}H${-half}Z`,
    texts: [{ text, x: 0, y: side * (stroke / 2 + gap + CAP_HEIGHT_EM * size / 2), size }],
  }
}

export function boardLogo(at: Placement, height: number, image: { url: string; ratio: number }): SilkMark {
  return { ...at, role: "logo", height, image: { href: image.url, width: image.ratio * height } }
}
