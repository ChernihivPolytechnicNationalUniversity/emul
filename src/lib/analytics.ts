import { loadConfig } from "@/hooks/use-config"

export type EventData = Record<string, string | number | boolean>

type Payload = Record<string, unknown>
type Umami = { track: (event?: string | ((props: Payload) => Payload), data?: EventData) => void }

declare global {
  interface Window {
    umami?: Umami
  }
}

const SITE = "emul.digituni.org"

const ENTRY = new URL(location.href)

let pending: Array<(u: Umami) => void> | null = []

function enabled(): boolean {
  return import.meta.env.PROD && location.hostname === SITE && !navigator.webdriver
}

function run(call: (u: Umami) => void) {
  if (pending) pending.push(call)
  else if (window.umami) call(window.umami)
}

function entryUrl(): string {
  const path = ENTRY.pathname.startsWith("/s/") ? "/s" : ENTRY.pathname.startsWith("/r/") ? "/r" : ENTRY.pathname
  const keep = new URLSearchParams()
  for (const [k, v] of ENTRY.searchParams) if (k === "example" || k.startsWith("utm_")) keep.set(k, v)
  const query = keep.toString()
  return query ? `${path}?${query}` : path
}

export function entryKind(): "share" | "room" | "example" | "plain" {
  if (ENTRY.pathname.startsWith("/s/")) return "share"
  if (ENTRY.pathname.startsWith("/r/")) return "room"
  if (ENTRY.searchParams.has("example")) return "example"
  return "plain"
}

export function track(event: string, data?: EventData) {
  run((u) => u.track(event, data))
}

export function startAnalytics() {
  if (!enabled()) {
    pending = null
    return
  }
  run((u) => u.track((props) => ({ ...props, url: entryUrl(), title: "εmul" })))
  void loadConfig().then(({ analytics }) => {
    if (!analytics?.host || !analytics.websiteId) {
      pending = null
      return
    }
    const script = document.createElement("script")
    script.defer = true
    script.src = new URL("/script.js", analytics.host).href
    script.dataset.websiteId = analytics.websiteId
    script.dataset.autoTrack = "false"
    script.dataset.doNotTrack = "true"
    script.onload = () => {
      const queued = pending ?? []
      pending = null
      const u = window.umami
      if (u) for (const call of queued) call(u)
    }
    script.onerror = () => {
      pending = null
    }
    document.head.append(script)
  })
}
