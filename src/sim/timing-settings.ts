/**
 * The bench's timing (src/sim/timing.ts) as the user set it: fixed 20 µs steps or adaptive ones
 * at a precision, kept per browser like the sound settings.
 */
import * as React from "react"
import { DEFAULT_TIMING, PRECISIONS, type TimingSettings } from "./timing"

const SETTINGS_KEY = "emul.timing"

function load(): TimingSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null") as Partial<TimingSettings> | null
    if (!saved) return DEFAULT_TIMING
    const precision = Number.isInteger(saved.precision) && saved.precision! >= 0 && saved.precision! < PRECISIONS.length ? saved.precision! : DEFAULT_TIMING.precision
    return { mode: saved.mode === "adaptive" ? "adaptive" : "fixed", precision }
  } catch {
    return DEFAULT_TIMING
  }
}

class TimingStore {
  private settings: TimingSettings = typeof localStorage === "undefined" ? DEFAULT_TIMING : load()
  private readonly listeners = new Set<() => void>()

  current = () => this.settings

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  set(patch: Partial<TimingSettings>) {
    this.settings = { ...this.settings, ...patch }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
    } catch {
      // Private mode or storage full: the setting holds for this page.
    }
    for (const l of this.listeners) l()
  }
}

export const benchTiming = new TimingStore()

export function useTimingSettings(): TimingSettings {
  return React.useSyncExternalStore(benchTiming.subscribe, benchTiming.current, benchTiming.current)
}
