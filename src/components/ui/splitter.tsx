import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * An edge to drag (WAI-ARIA window splitter): a panel's side edge for its width, or its top
 * edge for its height. The arrow keys step it, a double click puts it back, Escape mid-drag
 * lets go without a change. Every resizable panel uses this one, so they all behave alike.
 */
export function Splitter({ orientation, label, value, min, max, className, start, onDrag, onDrop, onCancel, onStep, onReset }: {
  /** "vertical": a vertical bar between side-by-side panes (it sets a width); "horizontal": a horizontal bar (a height). */
  orientation: "vertical" | "horizontal"
  label: string
  value: number
  min?: number
  max?: number
  className?: string
  /** The size when the drag starts. */
  start: () => number
  /** Pixels moved since the press (right or down positive), and the size at the press. */
  onDrag: (moved: number, start: number) => void
  onDrop: (moved: number, start: number) => void
  onCancel: () => void
  /** A key: +1 grows the panel the splitter belongs to (Left / Up), -1 shrinks it. */
  onStep: (direction: 1 | -1) => void
  onReset: () => void
}) {
  const drag = React.useRef<{ at: number; size: number } | null>(null)
  const across = (e: React.PointerEvent) => (orientation === "vertical" ? e.clientX : e.clientY)
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      className={cn("touch-none outline-hidden after:absolute after:bg-transparent after:transition-colors hover:after:bg-ring focus-visible:after:bg-ring", orientation === "vertical" ? "cursor-col-resize" : "cursor-row-resize", className)}
      onPointerDown={(e) => {
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { at: across(e), size: start() }
      }}
      onPointerMove={(e) => drag.current && onDrag(across(e) - drag.current.at, drag.current.size)}
      onPointerUp={(e) => {
        if (!drag.current) return
        const { at, size } = drag.current
        drag.current = null
        onDrop(across(e) - at, size)
      }}
      onPointerCancel={() => {
        drag.current = null
        onCancel()
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key === "Escape" && drag.current) {
          drag.current = null
          return onCancel()
        }
        const grow = orientation === "vertical" ? { ArrowLeft: 1, ArrowRight: -1 } : { ArrowUp: 1, ArrowDown: -1 }
        const d = grow[e.key as keyof typeof grow]
        if (!d) return
        e.preventDefault()
        e.stopPropagation()
        onStep(d as 1 | -1)
      }}
    />
  )
}
