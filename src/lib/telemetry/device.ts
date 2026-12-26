/**
 * Device and browser facts that help explain why the simulator is slow, or reproduce a rendering bug.
 *
 *   collectInstant()        property reads only; call once before the first render
 *   collectDeferred()       waits for load + idle; GPU and wasm probes run in a worker
 *   startDeviceMonitor()    CPU pressure, timer lag, hidden time and battery during a session
 *   measureMemory()         whole-page memory including workers (Chromium)
 *
 * Nothing here throws or rejects, and nothing asks for a permission. A missing key means "the browser does not say".
 */

export type DeviceValue = string | number | boolean
export type DeviceInfo = Record<string, DeviceValue>

export interface DeferredOptions {
  /** Upper bound for the wait for an idle moment after the load event. Default 5000. */
  idleTimeoutMs?: number
  /** Skip the requestAnimationFrame sampling. Default false. */
  skipRefreshRate?: boolean
}

export interface DeviceMonitor {
  snapshot(): DeviceInfo
  stop(): void
}

// ---------------------------------------------------------------------------------------------------------------------
// Shapes TypeScript's DOM library lacks or has only in some versions

interface UaBrand {
  brand: string
  version: string
}

interface UaDataLike {
  brands?: UaBrand[]
  mobile?: boolean
  platform?: string
  getHighEntropyValues?(hints: string[]): Promise<Record<string, unknown>>
}

interface ConnectionLike {
  effectiveType?: string
  type?: string
  downlink?: number
  downlinkMax?: number
  rtt?: number
  saveData?: boolean
}

interface BatteryLike {
  charging: boolean
  level: number
  chargingTime: number
  dischargingTime: number
}

interface HeapLike {
  jsHeapSizeLimit?: number
  totalJSHeapSize?: number
  usedJSHeapSize?: number
}

interface AgentMemoryLike {
  bytes: number
  breakdown?: { bytes: number; attribution?: { scope?: string }[] }[]
}

interface AdapterLike {
  info?: Record<string, unknown>
  limits?: object
  features?: Iterable<string>
  isFallbackAdapter?: boolean
}

interface GpuLike {
  requestAdapter(): Promise<AdapterLike | null>
  getPreferredCanvasFormat?(): string
}

interface NavigatorLike {
  userAgent?: string
  platform?: string
  vendor?: string
  language?: string
  hardwareConcurrency?: number
  deviceMemory?: number
  cpuPerformance?: number
  maxTouchPoints?: number
  userAgentData?: UaDataLike
  connection?: ConnectionLike
  gpu?: GpuLike
  brave?: { isBrave?(): Promise<boolean> }
  storage?: { estimate?(): Promise<{ quota?: number; usage?: number }>; persisted?(): Promise<boolean> }
  getBattery?(): Promise<BatteryLike>
}

interface PressureRecordLike {
  state: string
  time: number
}

interface PressureObserverLike {
  observe(source: string, options?: { sampleInterval?: number }): Promise<void>
  disconnect(): void
}

type PressureObserverCtor = new (callback: (records: PressureRecordLike[]) => void) => PressureObserverLike

type WebGl = WebGLRenderingContext | WebGL2RenderingContext

interface WorkerScopeLike {
  onmessage: ((event: { data: unknown }) => void) | null
  postMessage(message: unknown): void
}

// ---------------------------------------------------------------------------------------------------------------------
// Guards

const root = globalThis as unknown as Record<string, unknown>

function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

function settle<T>(start: () => PromiseLike<T> | undefined, timeoutMs: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), timeoutMs)
    const finish = (value: T | undefined): void => {
      clearTimeout(timer)
      resolve(value)
    }
    try {
      const pending = start()
      if (pending) pending.then(finish, () => finish(undefined))
      else finish(undefined)
    } catch {
      finish(undefined)
    }
  })
}

/** Stores the value a getter returns, unless it is absent, empty, NaN or infinite. */
function put(out: DeviceInfo, key: string, read: () => unknown): void {
  const value = attempt(read)
  if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) out[key] = value
  else if (typeof value === "string" && value !== "") out[key] = value
}

const nav = (): NavigatorLike => (attempt(() => root.navigator) ?? {}) as NavigatorLike

const now = (): number => performance.now()

const round = (value: number, digits = 2): number => Number(value.toFixed(digits))

function quantile(sorted: readonly number[], q: number): number | undefined {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
}

const ascending = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b)

const isWorkerScope = typeof document === "undefined"

// ---------------------------------------------------------------------------------------------------------------------
// User agent string

// Order matters: every Chromium browser also says "Chrome", and every one of them says "Safari".
const BROWSERS: readonly (readonly [string, RegExp])[] = [
  ["edge", /(?:Edg|EdgA|EdgiOS)\/([\d.]+)/],
  ["opera", /(?:OPR|OPT|OPX)\/([\d.]+)/],
  ["samsung", /SamsungBrowser\/([\d.]+)/],
  ["yandex", /YaBrowser\/([\d.]+)/],
  ["vivaldi", /Vivaldi\/([\d.]+)/],
  ["firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
  ["chrome", /(?:Chrome|CriOS|HeadlessChrome)\/([\d.]+)/],
  ["safari", /Version\/([\d.]+).*Safari\//],
]

/** Exported for tests and for server-side reuse on the User-Agent header. */
export function parseUserAgent(ua: string, maxTouchPoints = 0): DeviceInfo {
  const out: DeviceInfo = {}
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(ua)?.[1]
    if (version === undefined) continue
    out["browser.name"] = name
    out["browser.version"] = version
    put(out, "browser.major", () => Number.parseInt(version, 10))
    break
  }

  // iPadOS asks for desktop sites by default and then calls itself a Mac; no Mac has a touch screen.
  const iPadAsMac = /Macintosh/.test(ua) && maxTouchPoints > 1
  const ios = /iPhone|iPad|iPod/.test(ua) || iPadAsMac
  if (ios) {
    out["os.name"] = "ios"
    put(out, "os.version_ua", () => /OS (\d+(?:_\d+)*) like Mac/.exec(ua)?.[1]?.replaceAll("_", "."))
  } else if (/Android/.test(ua)) {
    out["os.name"] = "android"
    put(out, "os.version_ua", () => /Android ([\d.]+)/.exec(ua)?.[1])
  } else if (/Windows/.test(ua)) {
    out["os.name"] = "windows"
    put(out, "os.version_ua", () => /Windows NT ([\d.]+)/.exec(ua)?.[1])
  } else if (/CrOS/.test(ua)) out["os.name"] = "chromeos"
  else if (/Macintosh/.test(ua)) {
    out["os.name"] = "macos"
    put(out, "os.version_ua", () => /Mac OS X (\d+(?:[._]\d+)*)/.exec(ua)?.[1]?.replaceAll("_", "."))
  } else if (/Linux|X11/.test(ua)) out["os.name"] = "linux"

  // Chrome and Firefox on iOS run on WebKit and say CriOS/FxiOS; "Chrome/" and "Firefox/" mean their own engines.
  if (/Firefox\//.test(ua) && !ios) out["browser.engine"] = "gecko"
  else if (/Chrome\//.test(ua)) out["browser.engine"] = "blink"
  else if (/AppleWebKit\//.test(ua)) out["browser.engine"] = "webkit"
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Instant part

const FLAGS: readonly (readonly [string, string])[] = [
  ["pref.reduced_motion", "(prefers-reduced-motion: reduce)"],
  ["pref.reduced_transparency", "(prefers-reduced-transparency: reduce)"],
  ["pref.dark", "(prefers-color-scheme: dark)"],
  ["pref.more_contrast", "(prefers-contrast: more)"],
  ["pref.forced_colors", "(forced-colors: active)"],
  ["input.any_coarse", "(any-pointer: coarse)"],
  ["input.any_fine", "(any-pointer: fine)"],
  ["input.hover", "(hover: hover)"],
  ["screen.hdr", "(dynamic-range: high)"],
]

function firstMatch(feature: string, values: readonly string[]): string | undefined {
  return values.find((value) => matchMedia(`(${feature}: ${value})`).matches)
}

/** Property reads only. Call it before the first render: innerWidth and matchMedia flush pending layout. */
export function collectInstant(): DeviceInfo {
  const out: DeviceInfo = {}
  const n = nav()

  const ua = attempt(() => n.userAgent) ?? ""
  put(out, "ua.string", () => ua)
  Object.assign(out, attempt(() => parseUserAgent(ua, n.maxTouchPoints ?? 0)))
  put(out, "ua.platform_legacy", () => n.platform)
  put(out, "ua.brands", () => n.userAgentData?.brands?.map((b) => `${b.brand} ${b.version}`).join(", "))
  put(out, "ua.mobile", () => n.userAgentData?.mobile)
  put(out, "os.platform", () => n.userAgentData?.platform)
  put(out, "locale.language", () => n.language)

  put(out, "cpu.cores", () => n.hardwareConcurrency)
  put(out, "cpu.tier", () => n.cpuPerformance)
  put(out, "mem.device_gb", () => n.deviceMemory)
  const heap = attempt(() => (performance as unknown as { memory?: HeapLike }).memory)
  put(out, "mem.js_heap_limit", () => heap?.jsHeapSizeLimit)

  put(out, "screen.width", () => screen.width)
  put(out, "screen.height", () => screen.height)
  put(out, "screen.avail_width", () => screen.availWidth)
  put(out, "screen.avail_height", () => screen.availHeight)
  put(out, "screen.color_depth", () => screen.colorDepth)
  put(out, "screen.orientation", () => screen.orientation.type)
  put(out, "screen.extended", () => (screen as unknown as { isExtended?: boolean }).isExtended)
  put(out, "screen.gamut", () => firstMatch("color-gamut", ["rec2020", "p3", "srgb"]))
  put(out, "screen.update", () => firstMatch("update", ["fast", "slow", "none"]))
  put(out, "window.dpr", () => devicePixelRatio)
  put(out, "window.inner_width", () => innerWidth)
  put(out, "window.inner_height", () => innerHeight)
  put(out, "window.outer_width", () => outerWidth)
  put(out, "window.outer_height", () => outerHeight)
  put(out, "window.pinch_scale", () => visualViewport?.scale)

  put(out, "input.pointer", () => firstMatch("pointer", ["fine", "coarse", "none"]))
  put(out, "input.touch_points", () => n.maxTouchPoints)
  for (const [key, query] of FLAGS) {
    // An unknown media feature parses as "not all", which must not be reported as a real "false".
    put(out, key, () => {
      const list = matchMedia(query)
      return list.media === "not all" ? undefined : list.matches
    })
  }

  put(out, "page.isolated", () => root.crossOriginIsolated)
  put(out, "page.secure", () => root.isSecureContext)
  put(out, "page.visible", () => document.visibilityState === "visible")
  put(out, "page.focused", () => document.hasFocus())
  put(out, "page.was_discarded", () => (document as unknown as { wasDiscarded?: boolean }).wasDiscarded)
  put(out, "page.sw_controlled", () => !!navigator.serviceWorker?.controller)
  put(out, "page.webdriver", () => navigator.webdriver)

  put(out, "api.shared_array_buffer", () => typeof SharedArrayBuffer === "function")
  put(out, "api.wasm", () => typeof WebAssembly === "object")
  put(out, "api.offscreen_canvas", () => typeof OffscreenCanvas === "function")
  put(out, "api.webgpu", () => !!n.gpu)
  put(out, "api.compute_pressure", () => typeof root.PressureObserver === "function")
  put(out, "api.js_profiler", () => typeof root.Profiler === "function")

  readConnection(out, n)
  return out
}

function readConnection(out: DeviceInfo, n: NavigatorLike): void {
  const c = attempt(() => n.connection)
  put(out, "net.effective_type", () => c?.effectiveType)
  put(out, "net.type", () => c?.type)
  put(out, "net.downlink_mbps", () => c?.downlink)
  put(out, "net.downlink_max_mbps", () => c?.downlinkMax)
  put(out, "net.rtt_ms", () => c?.rtt)
  put(out, "net.save_data", () => c?.saveData)
}

// ---------------------------------------------------------------------------------------------------------------------
// Deferred part

/** Waits for load and an idle moment, then collects everything that is asynchronous or costs time. */
export async function collectDeferred(options: DeferredOptions = {}): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  try {
    await afterLoadAndIdle(options.idleTimeoutMs ?? 5000)
    const parts = await Promise.all([
      readHighEntropyUa(),
      readBattery(),
      readStorage(),
      readBrave(),
      runInWorker(8000),
    ])
    Object.assign(out, ...parts)
    // After the GPU probes, which would otherwise stretch the measured frames.
    if (!options.skipRefreshRate) Object.assign(out, await measureRefreshRate())

    // Safari 16.4 has OffscreenCanvas without WebGL, and a worker can be blocked: only then pay on the main thread.
    if (out["webgl.available"] !== true) {
      await idle(2000)
      Object.assign(out, attempt(() => probeWebGl(() => document.createElement("canvas"))))
    }
    readNavigationTiming(out)
    judgeSoftwareRendering(out)
  } catch {
    // Partial data is still useful.
  }
  return out
}

function idle(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    // Safari ships requestIdleCallback behind a flag only.
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: timeoutMs })
    else setTimeout(resolve, Math.min(timeoutMs, 1000))
  })
}

async function afterLoadAndIdle(timeoutMs: number): Promise<void> {
  if (document.readyState !== "complete") {
    await new Promise<void>((resolve) => addEventListener("load", () => resolve(), { once: true }))
  }
  await idle(timeoutMs)
}

const HIGH_ENTROPY = [
  "architecture",
  "bitness",
  "formFactors",
  "fullVersionList",
  "model",
  "platformVersion",
  "uaFullVersion",
  "wow64",
]

async function readHighEntropyUa(): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  const data = attempt(() => nav().userAgentData)
  const values = await settle(() => data?.getHighEntropyValues?.(HIGH_ENTROPY), 3000)
  if (!values) return out
  put(out, "cpu.architecture", () => values.architecture)
  put(out, "cpu.bitness", () => values.bitness)
  put(out, "ua.wow64", () => values.wow64)
  put(out, "ua.full_version", () => values.uaFullVersion)
  put(out, "ua.form_factors", () => (values.formFactors as string[]).join(", "))
  put(out, "ua.full_version_list", () =>
    (values.fullVersionList as UaBrand[]).map((b) => `${b.brand} ${b.version}`).join(", "),
  )
  put(out, "device.model", () => values.model)
  put(out, "os.version", () => values.platformVersion)
  put(out, "os.name_detail", () => {
    if (data?.platform !== "Windows") return undefined
    const major = Number.parseInt(String(values.platformVersion), 10)
    if (major >= 14) return "Windows 11"
    return major > 0 ? "Windows 10" : "Windows 8.1 or older"
  })
  return out
}

function putBattery(out: DeviceInfo, battery: BatteryLike): void {
  put(out, "battery.charging", () => battery.charging)
  put(out, "battery.level", () => battery.level)
  put(out, "battery.charging_time_s", () => battery.chargingTime)
  put(out, "battery.discharging_time_s", () => battery.dischargingTime)
}

async function readBattery(): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  const battery = await settle(() => nav().getBattery?.(), 3000)
  if (battery) putBattery(out, battery)
  return out
}

async function readStorage(): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  const storage = attempt(() => nav().storage)
  const [estimate, persisted] = await Promise.all([
    settle(() => storage?.estimate?.(), 3000),
    settle(() => storage?.persisted?.(), 3000),
  ])
  put(out, "storage.quota_bytes", () => estimate?.quota)
  put(out, "storage.usage_bytes", () => estimate?.usage)
  put(out, "storage.persisted", () => persisted)
  return out
}

async function readBrave(): Promise<DeviceInfo> {
  // Brave randomizes cores and memory per site and session, so its rows must be separable.
  return (await settle(() => nav().brave?.isBrave?.(), 1000)) === true ? { "browser.brave": true } : {}
}

/** The only network facts Firefox and Safari give; they describe the page's own load. */
function readNavigationTiming(out: DeviceInfo): void {
  const entry = attempt(() => performance.getEntriesByType("navigation")[0]) as PerformanceNavigationTiming | undefined
  if (!entry) return
  put(out, "net.protocol", () => entry.nextHopProtocol)
  // Zero means a reused connection or a cached document, not a fast network.
  put(out, "net.connect_ms", () => {
    const end = entry.secureConnectionStart > 0 ? entry.secureConnectionStart : entry.connectEnd
    return round(end - entry.connectStart) || undefined
  })
  put(out, "net.ttfb_ms", () => round(entry.responseStart - entry.requestStart) || undefined)
  put(out, "net.measured_mbps", () => {
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[]
    let best: PerformanceResourceTiming | undefined
    for (const r of resources) {
      if (r.transferSize > 100_000 && r.transferSize > (best?.transferSize ?? 0)) best = r
    }
    const ms = best ? best.responseEnd - best.responseStart : 0
    return best && ms >= 5 ? round((best.transferSize * 8) / 1000 / ms) : undefined
  })
}

/** Frame period of requestAnimationFrame. 30 Hz on a 60 Hz screen means a power saver or an overloaded page. */
function measureRefreshRate(): Promise<DeviceInfo> {
  return new Promise((resolve) => {
    const deltas: number[] = []
    let last = -1
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      const sorted = ascending(deltas)
      const median = quantile(sorted, 0.5)
      if (sorted.length < 10 || !median) return resolve({})
      const out: DeviceInfo = {}
      put(out, "screen.refresh_hz", () => round(1000 / median, 1))
      put(out, "screen.frame_ms_p50", () => round(median))
      put(out, "screen.frame_ms_p95", () => round(quantile(sorted, 0.95) ?? median))
      resolve(out)
    }
    // A hidden page gets no frames at all.
    const timer = setTimeout(finish, 1500)
    const frame = (time: number): void => {
      if (done) return
      if (last >= 0 && time > last) deltas.push(time - last)
      last = time
      if (deltas.length >= 40) finish()
      else requestAnimationFrame(frame)
    }
    if (attempt(() => requestAnimationFrame(frame)) === undefined) finish()
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Worker: this same module, started under a reserved name

const WORKER_NAME = "device-probe"

function runInWorker(timeoutMs: number): Promise<DeviceInfo> {
  return new Promise((resolve) => {
    let worker: Worker | undefined
    const finish = (info: DeviceInfo): void => {
      clearTimeout(timer)
      attempt(() => worker?.terminate())
      resolve(info)
    }
    const timer = setTimeout(() => finish({}), timeoutMs)
    try {
      // Bundlers look for this exact expression, with literal options.
      worker = new Worker(new URL("./device.ts", import.meta.url), { type: "module", name: "device-probe" })
      worker.onmessage = (event: MessageEvent<DeviceInfo>) => finish(event.data)
      worker.onerror = (event) => {
        attempt(() => event.preventDefault())
        finish({})
      }
      worker.postMessage("probe")
    } catch {
      finish({})
    }
  })
}

// Any other worker that imports this module keeps its own message handler.
if (isWorkerScope && attempt(() => root.name) === WORKER_NAME) {
  const scope = globalThis as unknown as WorkerScopeLike
  scope.onmessage = () => {
    probeInWorker().then(
      (info) => scope.postMessage(info),
      () => scope.postMessage({}),
    )
  }
}

async function probeInWorker(): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  put(out, "timer.now_resolution_us", measureTimerResolution)
  Object.assign(out, attempt(probeWasm))
  if (typeof OffscreenCanvas === "function") {
    Object.assign(out, attempt(() => probeWebGl(() => new OffscreenCanvas(1, 1))))
  }
  Object.assign(out, await probeWebGpu())
  return out
}

/** Smallest observed step. Jitter in Firefox and Safari can make it look finer than the nominal resolution. */
function measureTimerResolution(): number | undefined {
  const start = now()
  let previous = start
  let smallest = Number.POSITIVE_INFINITY
  while (previous - start < 5) {
    const current = now()
    if (current > previous) {
      smallest = Math.min(smallest, current - previous)
      previous = current
    }
  }
  return round(smallest * 1000, 2)
}

const WASM_HEADER = [0, 97, 115, 109, 1, 0, 0, 0]
const WASM_FEATURES: readonly (readonly [string, readonly number[]])[] = [
  ["simd", [1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]],
  [
    "relaxed_simd",
    [1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11],
  ],
  [
    "threads",
    [1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1, 10, 11, 1, 9, 0, 65, 0, 254, 16, 2, 0, 26, 11],
  ],
  ["memory64", [5, 3, 1, 4, 1]],
  ["tail_call", [1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 6, 1, 4, 0, 18, 0, 11]],
  ["gc", [1, 5, 1, 95, 1, 120, 0]],
]

function probeWasm(): DeviceInfo {
  const out: DeviceInfo = {}
  if (typeof WebAssembly !== "object") return out
  for (const [name, body] of WASM_FEATURES) {
    put(out, `wasm.${name}`, () => WebAssembly.validate(new Uint8Array([...WASM_HEADER, ...body])))
  }
  return out
}

type CanvasLike = HTMLCanvasElement | OffscreenCanvas

function openWebGl(canvas: CanvasLike, strict: boolean): WebGl | null {
  const attributes = { failIfMajorPerformanceCaveat: strict }
  const open = (type: string): WebGl | null => (canvas as HTMLCanvasElement).getContext(type, attributes) as WebGl | null
  return open("webgl2") ?? open("webgl")
}

function probeWebGl(createCanvas: () => CanvasLike): DeviceInfo {
  const out: DeviceInfo = {}
  let gl = openWebGl(createCanvas(), true)
  if (!gl) {
    gl = openWebGl(createCanvas(), false)
    // Only "true" is evidence: Firefox ignores the attribute by default.
    if (gl) out["webgl.performance_caveat"] = true
  }
  out["webgl.available"] = gl !== null
  if (!gl) return out

  const context = gl
  const read = (parameter: number): unknown => context.getParameter(parameter)
  put(out, "webgl.version", () => read(context.VERSION))
  put(out, "webgl.max_texture_size", () => read(context.MAX_TEXTURE_SIZE))
  put(out, "webgl.max_renderbuffer_size", () => read(context.MAX_RENDERBUFFER_SIZE))
  put(out, "webgl.max_viewport", () => Array.from(read(context.MAX_VIEWPORT_DIMS) as Int32Array).join("x"))
  put(out, "webgl.antialias", () => context.getContextAttributes()?.antialias)

  // Firefox already gives the GPU name in RENDERER and warns in the console about the extension.
  const plain = attempt(() => read(context.RENDERER))
  if (typeof plain === "string" && plain !== "" && plain !== "WebKit WebGL") {
    out["gpu.renderer"] = plain
    put(out, "gpu.vendor", () => read(context.VENDOR))
  } else {
    const debug = attempt(() => context.getExtension("WEBGL_debug_renderer_info"))
    if (debug) {
      put(out, "gpu.renderer", () => read(debug.UNMASKED_RENDERER_WEBGL))
      put(out, "gpu.vendor", () => read(debug.UNMASKED_VENDOR_WEBGL))
    }
  }
  attempt(() => context.getExtension("WEBGL_lose_context")?.loseContext())
  return out
}

async function probeWebGpu(): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  const gpu = attempt(() => nav().gpu)
  if (!gpu) return out
  // A page can expose navigator.gpu and still have no adapter (blocklisted driver, no hardware acceleration).
  const adapter = await settle(() => gpu.requestAdapter(), 4000)
  out["webgpu.available"] = !!adapter
  if (!adapter) return out
  const info = attempt(() => adapter.info)
  for (const field of ["vendor", "architecture", "device", "description"]) {
    put(out, `webgpu.${field}`, () => info?.[field])
  }
  put(out, "webgpu.subgroup_min", () => info?.subgroupMinSize)
  put(out, "webgpu.subgroup_max", () => info?.subgroupMaxSize)
  // The flag moved from the adapter to its info.
  put(out, "webgpu.fallback", () => info?.isFallbackAdapter ?? adapter.isFallbackAdapter)
  put(out, "webgpu.features", () => ascendingText(adapter.features ?? []))
  put(out, "webgpu.canvas_format", () => gpu.getPreferredCanvasFormat?.())
  attempt(() => {
    const limits = adapter.limits as Record<string, unknown> | undefined
    // Limits are prototype getters, so Object.keys() sees nothing.
    for (const name in limits) put(out, `webgpu.limit.${name}`, () => limits[name])
  })
  return out
}

const ascendingText = (values: Iterable<string>): string => [...values].sort().join(",")

const SOFTWARE_RENDERER =
  /swiftshader|llvmpipe|softpipe|swrast|lavapipe|basic render|\bwarp\b|software (?:renderer|rasterizer|adapter)/i

function judgeSoftwareRendering(out: DeviceInfo): void {
  const names = [out["gpu.renderer"], out["webgpu.description"], out["webgpu.device"]].join(" ")
  if (SOFTWARE_RENDERER.test(names) || out["webgl.performance_caveat"] === true || out["webgpu.fallback"] === true) {
    out["gpu.software"] = true
  } else if (/ANGLE|NVIDIA|GeForce|AMD|Radeon|Intel|Adreno|Mali|Apple M\d/i.test(names)) {
    out["gpu.software"] = false
  }
  // "Apple GPU", "Brave" and empty names prove nothing: the key stays absent.
}

// ---------------------------------------------------------------------------------------------------------------------
// Session monitor

const PRESSURE_STATES = ["nominal", "fair", "serious", "critical"] as const

/** Cheap observers for a running simulation. Read snapshot() when a slow stretch is reported. */
export function startDeviceMonitor(): DeviceMonitor {
  const startedAt = now()
  let stopped = false
  const cleanups: (() => void)[] = []

  const stateMs = new Map<string, number>()
  let pressure: PressureRecordLike | undefined
  let observer: PressureObserverLike | undefined
  const closePressure = (until: number): void => {
    if (!pressure) return
    stateMs.set(pressure.state, (stateMs.get(pressure.state) ?? 0) + Math.max(0, until - pressure.time))
    pressure = { state: pressure.state, time: Math.max(until, pressure.time) }
  }
  attempt(() => {
    const Ctor = root.PressureObserver as PressureObserverCtor | undefined
    if (!Ctor) return
    observer = new Ctor((records) => {
      for (const record of records) {
        closePressure(record.time)
        pressure = { state: record.state, time: record.time }
      }
    })
    observer.observe("cpu", { sampleInterval: 2000 }).catch(() => undefined)
    cleanups.push(() => observer?.disconnect())
  })

  let battery: BatteryLike | undefined
  void settle(() => nav().getBattery?.(), 3000).then((value) => {
    battery = value
  })

  let hiddenMs = 0
  let hiddenSince = attempt(() => document.hidden) ? startedAt : -1
  attempt(() => {
    const onVisibility = (): void => {
      if (document.hidden) hiddenSince = now()
      else if (hiddenSince >= 0) {
        hiddenMs += now() - hiddenSince
        hiddenSince = -1
      }
      // The first tick after a switch mixes both modes.
      lastTick = -1
    }
    document.addEventListener("visibilitychange", onVisibility)
    cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility))
  })

  const PERIOD = 1000
  let lastTick = -1
  let ticks = 0
  let lagSum = 0
  let lagMax = 0
  let hiddenPeriodMax = 0
  const interval = setInterval(() => {
    const time = now()
    if (lastTick >= 0) {
      const lag = Math.max(0, time - lastTick - PERIOD)
      if (hiddenSince >= 0) hiddenPeriodMax = Math.max(hiddenPeriodMax, time - lastTick)
      else {
        ticks++
        lagSum += lag
        lagMax = Math.max(lagMax, lag)
      }
    }
    lastTick = time
  }, PERIOD)
  cleanups.push(() => clearInterval(interval))

  const read = (): DeviceInfo => {
    const out: DeviceInfo = {}
    const time = now()
    put(out, "monitor.duration_ms", () => Math.round(time - startedAt))
    put(out, "page.hidden_ms", () => Math.round(hiddenMs + (hiddenSince >= 0 ? time - hiddenSince : 0)))
    if (ticks > 0) {
      out["timer.lag_ms_avg"] = round(lagSum / ticks)
      out["timer.lag_ms_max"] = round(lagMax)
    }
    if (hiddenPeriodMax > 0) out["timer.hidden_period_ms_max"] = Math.round(hiddenPeriodMax)
    if (pressure) {
      closePressure(time)
      out["pressure.cpu"] = pressure.state
      const total = [...stateMs.values()].reduce((sum, ms) => sum + ms, 0)
      if (total > 0) {
        for (const state of PRESSURE_STATES) out[`pressure.cpu_share_${state}`] = round((stateMs.get(state) ?? 0) / total)
      }
    }
    if (battery) putBattery(out, battery)
    const heap = attempt(() => (performance as unknown as { memory?: HeapLike }).memory)
    put(out, "mem.js_heap_used", () => heap?.usedJSHeapSize)
    put(out, "mem.js_heap_total", () => heap?.totalJSHeapSize)
    attempt(() => readConnection(out, nav()))
    return out
  }

  let final: DeviceInfo | undefined
  return {
    snapshot: () => final ?? attempt(read) ?? {},
    stop: () => {
      if (stopped) return
      final = attempt(read) ?? {}
      stopped = true
      for (const cleanup of cleanups) attempt(cleanup)
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Memory

/** Resolves only after a garbage collection, which can take tens of seconds: do not wait for it before sending. */
export async function measureMemory(timeoutMs = 60_000): Promise<DeviceInfo> {
  const out: DeviceInfo = {}
  const measure = (performance as unknown as { measureUserAgentSpecificMemory?(): Promise<AgentMemoryLike> })
  const result = await settle(() => measure.measureUserAgentSpecificMemory?.(), timeoutMs)
  put(out, "mem.page_bytes", () => result?.bytes)
  put(out, "mem.page_worker_bytes", () =>
    result?.breakdown?.reduce(
      (sum, part) => sum + (part.attribution?.some((a) => a.scope === "DedicatedWorkerGlobalScope") ? part.bytes : 0),
      0,
    ),
  )
  return out
}
