import type { Point } from "./oriented-box.ts"

const parameters: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7, Z: 0 }
const arcSteps = 8
const curveSteps = 8

function arcPoints(from: Point, to: Point, radius: number, large: boolean, clockwise: boolean): Point[] {
  const dx = to.x - from.x, dy = to.y - from.y
  const chord = Math.hypot(dx, dy)
  if (!chord) return []
  const r = Math.max(radius, chord / 2)
  const rise = Math.sqrt(Math.max(0, r * r - chord * chord / 4)) * (large === clockwise ? -1 : 1)
  const centre = { x: (from.x + to.x) / 2 - rise * dy / chord, y: (from.y + to.y) / 2 + rise * dx / chord }
  const start = Math.atan2(from.y - centre.y, from.x - centre.x)
  let sweep = Math.atan2(to.y - centre.y, to.x - centre.x) - start
  if (clockwise && sweep < 0) sweep += 2 * Math.PI
  if (!clockwise && sweep > 0) sweep -= 2 * Math.PI
  return Array.from({ length: arcSteps }, (_, i) => {
    const angle = start + sweep * (i + 1) / arcSteps
    return { x: centre.x + r * Math.cos(angle), y: centre.y + r * Math.sin(angle) }
  })
}

function cubicPoints(from: Point, first: Point, second: Point, to: Point): Point[] {
  return Array.from({ length: curveSteps }, (_, i) => {
    const t = (i + 1) / curveSteps, left = 1 - t
    const at = (axis: "x" | "y") => left ** 3 * from[axis] + 3 * left * left * t * first[axis] + 3 * left * t * t * second[axis] + t ** 3 * to[axis]
    return { x: at("x"), y: at("y") }
  })
}

function curvePoints(from: Point, control: Point, to: Point): Point[] {
  return Array.from({ length: curveSteps }, (_, i) => {
    const t = (i + 1) / curveSteps, left = 1 - t
    return {
      x: left * left * from.x + 2 * left * t * control.x + t * t * to.x,
      y: left * left * from.y + 2 * left * t * control.y + t * t * to.y,
    }
  })
}

export const outlinePoints = (path: string): Point[] => outlinePieces(path).flat()

export function outlinePieces(path: string): Point[][] {
  const pieces: Point[][] = []
  let at = { x: 0, y: 0 }
  let start = at
  for (const [, letter, rest] of path.matchAll(/([a-df-z])((?:[^a-z]|e(?=[-+]?\d))*)/gi)) {
    const command = letter.toUpperCase()
    const count = parameters[command]
    if (count === undefined) throw new Error("Unsupported outline command " + letter)
    const values = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    if (count ? !values.length || values.length % count : values.length) throw new Error("Malformed outline near " + letter + rest)
    const relative = letter !== command
    if (command === "M") pieces.push([])
    if (command === "Z") at = start
    const points = pieces.at(-1)
    if (!points) throw new Error("An outline must start with M")
    for (let i = 0; i < values.length; i += count) {
      const args = values.slice(i, i + count)
      const to = command === "H" ? { x: args[0] + (relative ? at.x : 0), y: at.y }
        : command === "V" ? { x: at.x, y: args[0] + (relative ? at.y : 0) }
        : { x: args[count - 2] + (relative ? at.x : 0), y: args[count - 1] + (relative ? at.y : 0) }
      if (command === "A") {
        if (args[0] !== args[1]) throw new Error("Only circular arcs are supported")
        points.push(...arcPoints(at, to, args[0], args[3] === 1, args[4] === 1))
      } else if (command === "C") {
        const control = (n: number) => ({ x: args[n] + (relative ? at.x : 0), y: args[n + 1] + (relative ? at.y : 0) })
        points.push(...cubicPoints(at, control(0), control(2), to))
      } else if (command === "Q") {
        const control = { x: args[0] + (relative ? at.x : 0), y: args[1] + (relative ? at.y : 0) }
        points.push(...curvePoints(at, control, to))
      } else points.push(to)
      at = to
      if (command === "M" && !i) start = to
    }
  }
  return pieces
}
