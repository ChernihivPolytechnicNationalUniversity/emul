import * as React from "react"

/**
 * An element's content box, followed with a ResizeObserver: what a canvas drawn on demand needs
 * to redraw when its panel is resized while nothing else changes.
 */
export function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect
      if (!box) return
      setSize((s) => (s.width === box.width && s.height === box.height ? s : { width: box.width, height: box.height }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}
