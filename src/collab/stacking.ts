type Placed = { readonly id: string; readonly z: number }

export const isBelow = (a: Placed, b: Placed) => a.z < b.z || (a.z === b.z && a.id < b.id)

function longestInOrder(items: readonly Placed[]): Placed[] {
  const ends: number[] = []
  const under = new Int32Array(items.length)
  items.forEach((item, i) => {
    let lo = 0
    let hi = ends.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (isBelow(items[ends[mid]], item)) lo = mid + 1
      else hi = mid
    }
    under[i] = lo ? ends[lo - 1] : -1
    ends[lo] = i
  })
  const out: Placed[] = []
  for (let i = ends.at(-1) ?? -1; i >= 0; i = under[i]) out.push(items[i])
  return out.reverse()
}

function between(low: number | undefined, high: number | undefined, count: number): number[] | null {
  const at = (i: number) => {
    if (low === undefined) return high === undefined ? i : high - count + i
    return high === undefined ? low + 1 + i : low + ((high - low) * (i + 1)) / (count + 1)
  }
  const places = Array.from({ length: count }, (_, i) => at(i))
  const inOrder = [...(low === undefined ? [] : [low]), ...places, ...(high === undefined ? [] : [high])]
  return inOrder.every((z, i) => !i || inOrder[i - 1] < z) ? places : null
}

export function placesFor(ids: readonly string[], placeBefore: (id: string) => number | undefined): Map<string, number> {
  const known = ids.flatMap((id) => {
    const z = placeBefore(id)
    return z === undefined ? [] : [{ id, z }]
  })
  const kept = known.every((item, i) => !i || isBelow(known[i - 1], item)) ? known : longestInOrder(known)
  const places = new Map(kept.map(({ id, z }) => [id, z]))
  if (places.size === ids.length) return places
  let low: number | undefined
  let moving: string[] = []
  const put = (high?: number) => {
    const found = between(low, high, moving.length)
    found?.forEach((z, i) => places.set(moving[i], z))
    moving = []
    return found !== null
  }
  for (const id of ids) {
    const z = places.get(id)
    if (z === undefined) moving.push(id)
    else {
      if (moving.length && !put(z)) return new Map(ids.map((each, i) => [each, i]))
      low = z
    }
  }
  put()
  return places
}
