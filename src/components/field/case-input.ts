import type { SVGProps } from "react"

export function caseInput(toggle: (() => void) | undefined, keyboard = true): SVGProps<SVGGElement> {
  const focusable = keyboard && !!toggle
  return {
    className: focusable ? "case-control cursor-pointer select-none touch-manipulation" : "cursor-pointer",
    tabIndex: focusable ? 0 : undefined,
    onPointerDown(event) {
      event.stopPropagation()
      if (focusable) event.currentTarget.dataset.pointerFocus = ""
    },
    onBlur(event) {
      delete event.currentTarget.dataset.pointerFocus
    },
    onClick(event) {
      event.stopPropagation()
      toggle?.()
    },
    onKeyDown(event) {
      if (!focusable) return
      delete event.currentTarget.dataset.pointerFocus
      if (event.key !== "Enter" && event.key !== " ") return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) toggle()
    },
  }
}
