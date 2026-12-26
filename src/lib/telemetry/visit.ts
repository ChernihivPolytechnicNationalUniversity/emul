import { lastStage, measure, report, reportError } from "./report"
import { scrubUrl } from "./scrub"

const SLOWEST = 20

/** The files the page loaded so far: totals, and the slowest of its own by path. */
export function reportFiles(entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
  const own = entries.filter((e) => new URL(e.name).origin === location.origin)
  if (!own.length) return
  measure("load-files", {
    count: own.length,
    bytes: own.reduce((sum, e) => sum + e.transferSize, 0),
    cached: own.filter((e) => e.transferSize === 0 && e.decodedBodySize > 0).length,
    last: Math.round(Math.max(...own.map((e) => e.responseEnd))),
  })
  for (const e of [...own].sort((a, b) => b.duration - a.duration).slice(0, SLOWEST)) {
    const path = scrubUrl(new URL(e.name).pathname)
    measure("load-file", { start: Math.round(e.startTime), wait: Math.round(e.responseStart - e.startTime), download: Math.round(e.responseEnd - e.responseStart), ms: Math.round(e.duration), bytes: e.transferSize }, { path })
  }
}

const areaOf = (target: EventTarget | null) =>
  target instanceof Element ? (target.closest("[data-slot]")?.getAttribute("data-slot") ?? (target.closest("svg, canvas") ? "field" : "page")) : "page"

/** Files that did not arrive: a script or stylesheet, or a chunk a release has replaced under an open page. */
export function watchFiles() {
  window.addEventListener("vite:preloadError", (e) => reportError("chunk", (e as Event & { payload?: unknown }).payload ?? "did not load"))
  window.addEventListener(
    "error",
    (e) => {
      const el = e.target
      const url = el instanceof HTMLScriptElement || el instanceof HTMLImageElement ? el.src : el instanceof HTMLLinkElement ? el.href : ""
      if (url) reportError("file", `Did not load: ${scrubUrl(url)}`)
    },
    { capture: true },
  )
}

/** The first thing the visitor does, and each time they leave the page. */
export function watchVisit() {
  let acted: { at: number; area: string } | null = null
  const onAct = (e: Event) => {
    if (!e.isTrusted) return
    const now = performance.now()
    if (!acted) report("first-action", { how: e.type, area: areaOf(e.target), ms: Math.round(now), stage: lastStage() })
    acted = { at: now, area: areaOf(e.target) }
  }
  for (const type of ["pointerdown", "keydown", "wheel"]) window.addEventListener(type, onAct, { capture: true, passive: true })
  let shownAt = performance.now()
  // Capture: before Faro's own listener, which sends what is waiting when the page is hidden.
  document.addEventListener(
    "visibilitychange",
    () => {
      const now = performance.now()
      if (document.visibilityState === "visible") return void (shownAt = now)
      report("leave", { seen: Math.round((now - shownAt) / 1000), idle: acted ? Math.round((now - acted.at) / 1000) : -1, area: acted?.area ?? "none", stage: lastStage() })
    },
    { capture: true },
  )
}
