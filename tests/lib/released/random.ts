export type Random = {
  next: () => number
  below: (n: number) => number
  between: (from: number, to: number) => number
  chance: (p: number) => boolean
  pick: <T>(list: readonly T[]) => T
}

export function randomFrom(seed: number): Random {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  const below = (n: number) => Math.floor(next() * n)
  return { next, below, between: (from, to) => from + below(to - from + 1), chance: (p) => next() < p, pick: (list) => list[below(list.length)] }
}

export function idsFrom(random: Random): () => string {
  const hex = (n: number) => Array.from({ length: n }, () => random.below(16).toString(16)).join("")
  return () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
}
