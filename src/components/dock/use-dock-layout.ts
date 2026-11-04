import * as React from "react"
import { parseLayout, serializeLayout, type DockLayout } from "./dock-layout"

const KEY = "emul.dock.layout"
/** A drag changes the layout every frame; storage hears of it once the hand stops. */
const SAVE_DELAY_MS = 250

/** The dock's layout, kept in this browser for every circuit: a layout is the user's habit, not the schematic's. */
export function useDockLayout() {
  const [layout, setLayout] = React.useState<DockLayout>(() => parseLayout(read()))
  React.useEffect(() => {
    const timer = window.setTimeout(() => write(serializeLayout(layout)), SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [layout])
  // Another tab of the app changed it: follow, so the next save there does not undo this one.
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) setLayout(parseLayout(e.newValue))
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])
  return [layout, setLayout] as const
}

function read(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function write(value: string) {
  try {
    localStorage.setItem(KEY, value)
  } catch {
    // Storage off: the layout holds until the page reloads.
  }
}
