export type PartLabelSpec = {
  text: string
  size: number
  side: "top" | "right" | "bottom" | "left"
  gap: number
  offset: number
  angle: number
}

export function rotatedSize(width: number, height: number, angle: number) {
  const radians = angle * Math.PI / 180
  const c = Math.abs(Math.cos(radians))
  const s = Math.abs(Math.sin(radians))
  return { width: c * width + s * height, height: s * width + c * height }
}

export function partLayout(width: number, height: number, angle: number, label?: PartLabelSpec) {
  const body = rotatedSize(width, height, angle)
  const bounds = { left: -body.width / 2, right: body.width / 2, top: -body.height / 2, bottom: body.height / 2 }
  if (!label?.text) return { ...bounds, print: null }
  const text = rotatedSize(label.text.length * .65 * label.size, 1.2 * label.size, label.angle)
  const dx = (body.width + text.width) / 2 + label.gap
  const dy = (body.height + text.height) / 2 + label.gap
  const [x, y] = {
    top: [label.offset, -dy], bottom: [label.offset, dy],
    left: [-dx, label.offset], right: [dx, label.offset],
  }[label.side]
  return {
    left: Math.min(bounds.left, x - text.width / 2), right: Math.max(bounds.right, x + text.width / 2),
    top: Math.min(bounds.top, y - text.height / 2), bottom: Math.max(bounds.bottom, y + text.height / 2),
    print: { ...label, x, y },
  }
}

export type CasePrint = {
  first: string
  second?: string
  angle?: number
  scale?: number
  x?: number
  y?: number
}

export const printScale = 95

export function printLines({ first, second }: CasePrint) {
  return [first, second ?? ""].map(text => text.trim()).filter(Boolean)
}

export function readable(angle: number) {
  const turn = ((angle % 360) + 360) % 360
  return turn >= 90 - 1e-6 && turn < 270 - 1e-6 ? 180 : 0
}

export type BoardView = { turn?: number; mirror?: boolean }

export function readingFlip(shown: number, { turn, mirror }: BoardView) {
  return turn || mirror ? readable(shown) : 0
}

export const levelPrintShare = .6

export const signedTurn = (angle: number) => ((angle + 180) % 360 + 360) % 360 - 180

const screenAngle = (angle: number) => {
  const turn = ((angle + 90) % 180 + 180) % 180
  return (turn > 180 - 1e-6 ? 0 : turn) - 90
}

export function uprightAngle(turn: number, sizeAt: (angle: number) => number) {
  const level = { shown: 0, size: sizeAt(signedTurn(-turn)) }
  const along = [0, 90].map(quarter => screenAngle(turn + quarter)).map(shown => ({ shown, size: sizeAt(signedTurn(shown - turn)) }))
  const best = along.reduce((a, b) => b.size > a.size + 1e-9 ? b : a, level)
  return signedTurn((level.size >= levelPrintShare * best.size ? level : best).shown - turn)
}
