import { roundedBox } from "./pcb"
import { CAP_HEIGHT_EM, type SilkMark } from "./silkscreen"

type Placement = { x: number; y: number; angle: number; scale: number }

export type TextAnchor = "start" | "middle" | "end"

export function boardText(at: Placement, text: string, size: number, inverse: boolean, anchor?: TextAnchor): SilkMark {
  const width = (text.length * .65 + .9) * size
  const height = size * 1.45
  const margin = .45 * size
  const left = { start: -margin, middle: -width / 2, end: margin - width }[anchor ?? "middle"]
  return {
    ...at, role: "legend",
    path: inverse ? roundedBox(width, height, 0, left, -height / 2) : undefined,
    texts: [{ text, x: 0, y: 0, size, inverse, ...anchor && { anchor } }],
  }
}

export function boardLine(at: Placement, length: number, stroke: number): SilkMark {
  return { ...at, role: "line", path: roundedBox(length, stroke, 0, -length / 2, -stroke / 2) }
}

export type BracketSpec = { text: string; size: number; length: number; stroke: number; arm: number; gap: number; flip?: boolean; shift?: number; lastArm?: number }

export function boardBracket(at: Placement, { text, size, length, stroke, arm, gap, flip, shift = 0, lastArm = arm }: BracketSpec): SilkMark {
  const side = flip ? -1 : 1
  const half = length / 2, inner = half - stroke, back = side * stroke / 2, tip = -side * arm, lastTip = -side * lastArm
  return {
    ...at, role: "legend", group: true,
    path: `M${-half} ${back}H${half}V${lastTip}H${inner}V${-back}H${-inner}V${tip}H${-half}Z`,
    texts: [{ text, x: shift, y: side * (stroke / 2 + gap + CAP_HEIGHT_EM * size / 2), size }],
  }
}

export function boardLogo(at: Placement, height: number, image: { url: string; ratio: number }): SilkMark {
  return { ...at, role: "logo", height, image: { href: image.url, width: image.ratio * height } }
}
