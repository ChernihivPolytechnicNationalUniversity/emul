import { readable, readingFlip, type BoardView } from "./part-label.ts"

export const jumperPatterns = {
  Pair: { columns: 2, rows: 1, choices: [[1,2]], independent: false },
  "Three posts": { columns: 3, rows: 1, choices: [[1,2],[2,3]], independent: false },
  Inline: { columns: 4, rows: 1, choices: [[1,2],[3,4]], independent: true },
  Double: { columns: 2, rows: 2, choices: [[1,3],[2,4]], independent: true },
  "Dual selector": { columns: 2, rows: 3, choices: [[1,3],[3,5],[2,4],[4,6]], independent: true },
  "Power block": { columns: 3, rows: 2, choices: [[1,4],[2,5],[3,6]], independent: false },
} as const

export type JumperPattern = keyof typeof jumperPatterns
export type PostLabels = readonly string[]

const lane = .7
export const POST_NAME_MM = 1.1

export function postLegends(pattern: JumperPattern, labels: PostLabels, pitch: number, size: number, mirror = false, angle = 0, view: BoardView = {}) {
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("Invalid post label size")
  const { columns, rows } = jumperPatterns[pattern]
  if (labels.length > columns * rows) throw new RangeError("Too many post labels")
  const beside = columns === 2 && pattern !== "Double"
  const font = Math.min(size, pitch / 1.2)
  const turn = beside ? 0 : 90
  const printed = turn + readable(angle)
  const flip = (readable(angle) + readingFlip((view.turn ?? 0) + angle + printed, view)) % 360
  return jumperLayout(pattern, [], pitch).posts.flatMap(({ x, y }, i) => {
    const text = labels[i]?.trim()
    if (!text) return []
    const pair = !beside && i % columns === 0 && labels[i + 1]?.trim() === text
    if (!beside && i % columns && labels[i - 1]?.trim() === text) return []
    const side = mirror ? -1 : 1
    const first = beside ? x * side < 0 : rows > 1 && y < 0
    const reach = beside ? pitch * 1.2 : pitch * (rows / 2 - .5 + lane)
    return [{
      post: i + 1, text, size: font, angle: turn + flip,
      x: beside ? (first ? -reach : reach) : side * (x + (pair ? pitch / 2 : 0)),
      y: beside ? y : first ? -reach : reach,
      anchor: first !== !!flip ? "end" as const : "start" as const,
    }]
  })
}

export function jumperExtent(pattern: JumperPattern, pitch: number, labels: PostLabels = [], size = 1) {
  const { columns, rows } = jumperPatterns[pattern]
  let width = columns * pitch, height = rows * pitch
  for (const { x, y, text, size: font, angle } of postLegends(pattern, labels, pitch, size)) {
    const length = text.length * .65 * font
    if (angle % 180) height = Math.max(height, 2 * (Math.abs(y) + length))
    else width = Math.max(width, 2 * (Math.abs(x) + length))
  }
  return { width, height }
}

export function toggleJumper(pattern: JumperPattern, fitted: readonly number[], position: number) {
  if (fitted.includes(position)) return fitted.filter(n => n !== position)
  const { independent, choices } = jumperPatterns[pattern]
  const pair = choices[position - 1]
  if (!pair) throw new RangeError("Invalid jumper position")
  const free = independent ? fitted.filter(n => !choices[n - 1].some(post => post === pair[0] || post === pair[1])) : []
  return [...free, position].sort((a, b) => a - b)
}

export function seatedCaps(pattern: JumperPattern, wanted: readonly number[]) {
  const { choices, independent } = jumperPatterns[pattern]
  const taken = new Set<number>()
  return wanted.filter(position => {
    const posts = choices[position - 1]
    if (!posts || (independent ? posts.some(post => taken.has(post)) : taken.size > 0)) return false
    for (const post of posts) taken.add(post)
    return true
  })
}

export function jumperLayout(pattern: JumperPattern, fitted: readonly number[], pitch = 2.54) {
  const { columns, rows, choices, independent } = jumperPatterns[pattern]
  if (!Number.isFinite(pitch) || pitch <= 0) throw new RangeError("Invalid jumper pitch")
  if (new Set(fitted).size !== fitted.length || (!independent && fitted.length > 1)) throw new Error("Conflicting jumper positions")
  const pairs = fitted.map(position => {
    if (!Number.isInteger(position) || position < 1 || position > choices.length) throw new RangeError("Invalid jumper position")
    return choices[position - 1]
  })
  const posts = Array.from({ length: rows * columns }, (_, i) => ({
    x: (i % columns - (columns - 1) / 2) * pitch,
    y: (Math.floor(i / columns) - (rows - 1) / 2) * pitch,
  }))
  if (new Set(pairs.flat()).size !== pairs.length * 2) throw new Error("Overlapping caps")
  return { posts, pairs }
}
