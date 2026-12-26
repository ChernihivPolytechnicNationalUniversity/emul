import * as React from "react"
import { loadConfig } from "@/hooks/use-config"
import { watchDevice } from "./watch-device"
import { connect, drop } from "./report"

/**
 * How fast the page loads and the bench runs, for Grafana Faro. Never what is on the bench:
 * no schematic, code, firmware, names or links. Off without `telemetry.url` in /config.json, with
 * Do Not Track, and when the visitor turns it off in the Help menu.
 */
const SETTING = "emul.telemetry"

let allowed = readSetting()
const listeners = new Set<() => void>()

function readSetting(): boolean {
  try {
    return localStorage.getItem(SETTING) !== "off"
  } catch {
    return true
  }
}

const asksNotToBeTracked = () => navigator.doNotTrack === "1" || (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true

export async function startTelemetry(): Promise<void> {
  if (!allowed || asksNotToBeTracked()) return drop()
  const { telemetry, version } = await loadConfig()
  if (!telemetry?.url) return drop()
  try {
    const { openFaro } = await import("./faro")
    if (!allowed) return drop()
    connect(openFaro(telemetry, version))
    watchDevice()
  } catch {
    drop()
  }
}

/** Off takes effect at once, on from the next load of the page. */
export function setTelemetryAllowed(on: boolean) {
  allowed = on
  try {
    localStorage.setItem(SETTING, on ? "on" : "off")
  } catch {
    // Private mode or storage full: the choice holds for this page.
  }
  if (!on) drop()
  for (const l of listeners) l()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useTelemetryAllowed = () => React.useSyncExternalStore(subscribe, () => allowed)
