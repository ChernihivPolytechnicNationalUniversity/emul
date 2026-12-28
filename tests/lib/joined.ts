/** Things joined two by two: `find` gives one of the group a thing is in, the same for all of it. */
export function joined<T>() {
  const parent = new Map<T, T>()
  const find = (of: T): T => {
    let at = of
    for (let up = parent.get(at); up !== undefined && up !== at; up = parent.get(at)) {
      parent.set(at, parent.get(up) ?? up)
      at = up
    }
    return at
  }
  return { find, join: (a: T, b: T) => void parent.set(find(a), find(b)) }
}
