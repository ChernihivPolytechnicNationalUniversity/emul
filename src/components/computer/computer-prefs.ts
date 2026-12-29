import * as React from "react"
import { LINE_ENDINGS, type LineEnding } from "./sources"

export type StreamView = "text" | "hex" | "both"

export type ComputerPrefs = {
  view: StreamView
  stamps: boolean
  eol: LineEnding
  input: "text" | "hex"
  /** Open the boards' ports as the simulation starts, whichever tab is shown: a closed port loses what the board says first. */
  autoOpen: boolean
  /** Assert DTR and RTS on opening (an OS and every IDE do by default; an Uno or a Nano resets). */
  dtrOnOpen: boolean
}
const PREFS_KEY = "emul.computer.prefs"
const DEFAULT_PREFS: ComputerPrefs = { view: "text", stamps: true, eol: "crlf", input: "text", autoOpen: true, dtrOnOpen: true }

export function useComputerPrefs(): [ComputerPrefs, (p: Partial<ComputerPrefs>) => void] {
  const [prefs, setPrefs] = React.useState<ComputerPrefs>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<ComputerPrefs> | null
      return { ...DEFAULT_PREFS, ...(raw && typeof raw === "object" ? sanitize(raw) : {}) }
    } catch {
      return DEFAULT_PREFS
    }
  })
  const update = React.useCallback((p: Partial<ComputerPrefs>) => {
    setPrefs((was) => {
      const next = { ...was, ...p }
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      } catch {
        // Storage off: the choice holds until the page reloads.
      }
      return next
    })
  }, [])
  return [prefs, update]
}

function sanitize(raw: Partial<ComputerPrefs>): Partial<ComputerPrefs> {
  const out: Partial<ComputerPrefs> = {}
  if (raw.view === "text" || raw.view === "hex" || raw.view === "both") out.view = raw.view
  if (typeof raw.stamps === "boolean") out.stamps = raw.stamps
  if (LINE_ENDINGS.some((e) => e.value === raw.eol)) out.eol = raw.eol
  if (raw.input === "text" || raw.input === "hex") out.input = raw.input
  if (typeof raw.autoOpen === "boolean") out.autoOpen = raw.autoOpen
  if (typeof raw.dtrOnOpen === "boolean") out.dtrOnOpen = raw.dtrOnOpen
  return out
}
