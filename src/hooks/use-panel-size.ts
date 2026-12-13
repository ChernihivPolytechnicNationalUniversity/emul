import * as React from "react"

type Max = number | (() => number)
const limit = (max: Max) => (typeof max === "function" ? max() : max)
const clampTo = (px: number, min: number, max: Max) => Math.round(Math.min(Math.max(min, limit(max)), Math.max(min, px)))

/**
 * A panel's size the user drags, kept in this browser under `key`: what a `Splitter` needs, live
 * while dragging and saved on drop, stepped by the arrow keys, back to `initial` on a double click.
 * `grows`: which way of dragging makes the panel bigger — "back" for a panel on the right or at the
 * bottom (its handle is its left or top edge: dragging left or up grows it), "forward" otherwise.
 */
export function usePanelSize(o: { key: string; initial: number; min: number; max: Max; step?: number; grows?: "back" | "forward" }) {
  const { key, initial, min, max } = o
  const step = o.step ?? 16
  const sign = (o.grows ?? "back") === "back" ? -1 : 1
  const [size, setSize] = React.useState(() => clampTo(readSize(key) ?? initial, min, max))
  // The latest values for handlers that outlive a render (a drag in progress).
  const live = React.useRef({ size, max })
  React.useEffect(() => {
    live.current = { size, max }
  })
  const clamp = (px: number) => clampTo(px, min, live.current.max)
  const splitter = {
    value: size,
    min,
    max: typeof max === "function" ? undefined : max,
    start: () => live.current.size,
    onDrag: (moved: number, start: number) => setSize(clamp(start + sign * moved)),
    onDrop: (moved: number, start: number) => {
      const v = clamp(start + sign * moved)
      setSize(v)
      writeSize(key, v)
    },
    onCancel: () => setSize(clamp(readSize(key) ?? initial)),
    onStep: (d: 1 | -1) => {
      const v = clamp(live.current.size + d * step)
      setSize(v)
      writeSize(key, v)
    },
    onReset: () => {
      setSize(clamp(initial))
      writeSize(key, null)
    },
  }
  return { size, setSize, splitter }
}

function readSize(key: string): number | null {
  try {
    const raw = localStorage.getItem(key)
    const n = Number(raw)
    return raw !== null && Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

function writeSize(key: string, value: number | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, String(value))
  } catch {
    // Storage off: the size holds until the page reloads.
  }
}
