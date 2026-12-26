export type FrameSecond = { fps: number; longest: number; blocked: number; script: string }

type LongFrame = PerformanceEntry & { blockingDuration?: number; scripts?: { duration: number; sourceURL: string; sourceCharPosition: number; invokerType: string }[] }

/** The script a long frame spent most in: its file and place, which a build's source map turns into a name. */
export function slowestScript(scripts: LongFrame["scripts"] = []): string {
  const worst = scripts.reduce<(typeof scripts)[number] | null>((a, s) => (!a || s.duration > a.duration ? s : a), null)
  if (!worst) return ""
  const file = worst.sourceURL.split(/[?#]/)[0].split("/").pop()
  return file ? `${file}:${worst.sourceCharPosition}` : worst.invokerType
}

/** Counts the page's frames while it runs, and what held the long ones up. */
export class FrameMeter {
  private frames = 0
  private longest = 0
  private blocked = 0
  private script = { ms: 0, name: "" }
  private last: number | null = null
  private since = performance.now()
  private request = 0
  private readonly observer: PerformanceObserver | null = null

  constructor() {
    const kind = ["long-animation-frame", "longtask"].find((t) => globalThis.PerformanceObserver?.supportedEntryTypes?.includes(t))
    if (kind) {
      this.observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries() as LongFrame[]) {
          const ms = e.blockingDuration ?? Math.max(0, e.duration - 50)
          this.blocked += ms
          if (ms > this.script.ms) this.script = { ms, name: slowestScript(e.scripts) }
        }
      })
      this.observer.observe({ type: kind })
    }
    this.request = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    if (this.last !== null) this.longest = Math.max(this.longest, now - this.last)
    this.last = now
    this.frames++
    this.request = requestAnimationFrame(this.frame)
  }

  take(): FrameSecond {
    const now = performance.now()
    const second = { fps: Math.round((this.frames * 1000) / Math.max(1, now - this.since)), longest: Math.round(this.longest), blocked: Math.round(this.blocked), script: this.script.name }
    this.since = now
    this.frames = this.longest = this.blocked = 0
    this.script = { ms: 0, name: "" }
    return second
  }

  stop() {
    cancelAnimationFrame(this.request)
    this.observer?.disconnect()
  }
}
