type EventData = Record<string, string | number | boolean>
type Umami = { track: (event?: string, data?: EventData) => void }

const SITE = "emul.digituni.org"
const lang = document.documentElement.lang || "en"
let pending: Array<(u: Umami) => void> | null = []

function enabled() {
  return import.meta.env.PROD && location.hostname === SITE && !navigator.webdriver
}

function run(call: (u: Umami) => void) {
  const umami = (window as unknown as { umami?: Umami }).umami
  if (pending) pending.push(call)
  else if (umami) call(umami)
}

export function track(event: string, data: EventData = {}) {
  run((u) => u.track(event, { lang, ...data }))
}

async function start() {
  if (!enabled()) {
    pending = null
    return
  }
  const config = await fetch("/config.json").then((r) => r.json()).catch(() => null)
  const analytics = config?.analytics as { host?: string; websiteId?: string } | undefined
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
    const u = (window as unknown as { umami?: Umami }).umami
    const queued = pending ?? []
    pending = null
    if (u) for (const call of queued) call(u)
  }
  script.onerror = () => {
    pending = null
  }
  document.head.append(script)
}

function wire() {
  run((u) => u.track())
  if (document.querySelector("[data-docs-404]")) track("docs-404", { path: location.pathname })

  document.addEventListener("click", (e) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>("[data-track]")
    if (!el) return
    const data: EventData = {}
    for (const [k, v] of Object.entries(el.dataset)) if (k.startsWith("track") && k !== "track" && v) data[k.slice(5).toLowerCase()] = v
    track(el.dataset.track!, data)
  })

  document.addEventListener("change", (e) => {
    const select = (e.target as Element | null)?.closest("starlight-lang-select select") as HTMLSelectElement | null
    if (select) track("docs-lang", { to: select.value.includes("/zh-cn/") ? "zh-CN" : "en" })
  })

  document.addEventListener("toggle", (e) => {
    const details = e.target as HTMLDetailsElement
    if (details.closest(".pinout") && details.open) track("docs-pinout-open", { part: details.closest<HTMLElement>("[data-part]")?.dataset.part ?? "" })
  }, true)

  let searchTimer: ReturnType<typeof setTimeout> | undefined
  document.addEventListener("input", (e) => {
    const input = e.target as HTMLInputElement
    if (!input.closest("site-search")) return
    clearTimeout(searchTimer)
    const query = input.value.trim().slice(0, 60)
    if (query.length < 2) return
    searchTimer = setTimeout(() => {
      const results = document.querySelectorAll("site-search .pagefind-ui__result").length
      track("docs-search", { query, results })
    }, 1200)
  })
}

wire()
void start()
