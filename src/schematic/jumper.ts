export const jumperPatterns = {
  Pair: { columns: 2, rows: 1, choices: [[1,2]], independent: false },
  "Three posts": { columns: 3, rows: 1, choices: [[1,2],[2,3]], independent: false },
  Inline: { columns: 4, rows: 1, choices: [[1,2],[3,4]], independent: true },
  Double: { columns: 2, rows: 2, choices: [[1,3],[2,4]], independent: true },
  "Dual selector": { columns: 2, rows: 3, choices: [[1,3],[3,5],[2,4],[4,6]], independent: true },
  "Power block": { columns: 3, rows: 2, choices: [[1,4],[2,5],[3,6]], independent: false },
} as const

export type JumperPattern = keyof typeof jumperPatterns
export type JumperTier = "full" | "simple" | "silhouette"
export type JumperLegends = { rail: string; left: string; right: string; size: number }

export function jumperLegends(legends: JumperLegends, pitch: number, mirror = false) {
  const size = Math.min(legends.size, pitch / 1.2)
  const dx = (mirror ? -1 : 1) * pitch / 2
  const start = pitch * (1 / 2 + 1.8 / 2.54)
  return [
    { text: legends.rail, x: 0, y: -start, anchor: "end" as const },
    { text: legends.left, x: -dx, y: start, anchor: "start" as const },
    { text: legends.right, x: dx, y: start, anchor: "start" as const },
  ].filter(item => item.text).map(item => ({ ...item, size }))
}

export function jumperTier(pitchPx: number): JumperTier {
  return pitchPx < 5 ? "silhouette" : pitchPx < 13 ? "simple" : "full"
}

export function toggleJumper(pattern: JumperPattern, fitted: readonly number[], position: number) {
  if (fitted.includes(position)) return fitted.filter(n => n !== position)
  const { independent, choices } = jumperPatterns[pattern]
  const pair = choices[position - 1]
  if (!pair) throw new RangeError("Invalid jumper position")
  const free = independent ? fitted.filter(n => !choices[n - 1].some(post => post === pair[0] || post === pair[1])) : []
  return [...free, position].sort((a, b) => a - b)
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
