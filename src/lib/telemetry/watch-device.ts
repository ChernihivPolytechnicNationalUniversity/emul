import { collectDeferred, collectInstant, measureMemory, startDeviceMonitor } from "./device"
import { report } from "./report"

/** After the first seconds of the simulation, which are what is being measured. */
const DETAILS_AFTER_MS = 15_000
const LOAD_EVERY_MS = 30_000

/** Country and Cloudflare site the page came through; the address in the same answer is left out. */
async function reportRoute() {
  const res = await fetch("/cdn-cgi/trace").catch(() => null)
  if (!res?.ok || !res.headers.get("content-type")?.startsWith("text/plain")) return
  const trace = new Map((await res.text()).split("\n").map((line) => line.split("=", 2) as [string, string]))
  report("route", { country: trace.get("loc") ?? "", edge: trace.get("colo") ?? "", http: trace.get("http") ?? "" })
}

/** What the visitor's machine is, and how busy it is while the page is open. */
export function watchDevice() {
  report("device", collectInstant())
  void reportRoute()
  const monitor = startDeviceMonitor()
  const load = () => report("device-load", monitor.snapshot())
  setInterval(() => document.visibilityState === "visible" && load(), LOAD_EVERY_MS)
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && load(), { capture: true })
  setTimeout(() => {
    void collectDeferred().then((details) => report("device-details", details))
    void measureMemory().then((memory) => Object.keys(memory).length && report("device-memory", memory))
  }, DETAILS_AFTER_MS)
}
