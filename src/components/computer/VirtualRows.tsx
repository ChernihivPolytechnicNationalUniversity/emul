import * as React from "react"
import { cn } from "@/lib/utils"

/** Rows drawn past the visible ones, so a fast scroll does not show blanks. */
const OVERSCAN = 12

/**
 * A long list of fixed-height rows with only the visible ones in the DOM. It follows the newest
 * row while the user is at the bottom, and stays put once they scroll up to read (as every serial
 * monitor does); scrolling back to the bottom follows again.
 */
export function VirtualRows({ count, rowHeight, row, version, label, className }: {
  count: number
  rowHeight: number
  row: (index: number) => React.ReactNode
  /** Bumps when rows change in place (the last one grew), not only in number. */
  version: number
  label: string
  className?: string
}) {
  const box = React.useRef<HTMLDivElement>(null)
  const [view, setView] = React.useState({ top: 0, height: 0 })
  const follow = React.useRef(true)

  React.useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight
      setView({ top: el.scrollTop, height: el.clientHeight })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // New rows: stay on the newest if that is where the user was.
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el || !follow.current) return
    el.scrollTop = el.scrollHeight
    setView({ top: el.scrollTop, height: el.clientHeight })
  }, [count, version])

  const first = Math.max(0, Math.floor(view.top / rowHeight) - OVERSCAN)
  const last = Math.min(count, Math.ceil((view.top + view.height) / rowHeight) + OVERSCAN)
  const items: React.ReactNode[] = []
  for (let i = first; i < last; i++)
    items.push(
      <div key={i} role="listitem" style={{ position: "absolute", top: i * rowHeight, left: 0, right: 0 }}>
        {row(i)}
      </div>,
    )
  return (
    <div
      ref={box}
      role="list"
      aria-label={label}
      tabIndex={0}
      className={cn("relative overflow-auto outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", className)}
      onScroll={(e) => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < rowHeight
        setView({ top: el.scrollTop, height: el.clientHeight })
      }}
    >
      <div style={{ height: count * rowHeight, position: "relative" }}>{items}</div>
    </div>
  )
}
