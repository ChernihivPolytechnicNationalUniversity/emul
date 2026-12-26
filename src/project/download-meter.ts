import { percent, type Progress } from "./download"

export type DownloadReading = { percent: number; detail: string }

const WINDOW_MS = 5_000
const TICK_MS = 500
const SETTLE_MS = 1_000

const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1e3))} KB`)
const span = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s` : `${Math.max(1, Math.round(seconds))} s`)

export class DownloadMeter {
  private samples: { at: number; received: number }[] = []
  private last: Progress = { received: 0, total: 0 }

  add(p: Progress, at: number) {
    if (p.received < this.last.received) this.samples = []
    this.last = p
    this.samples.push({ at, received: p.received })
  }

  read(now: number): DownloadReading {
    while (this.samples.length > 1 && this.samples[1]!.at <= now - WINDOW_MS) this.samples.shift()
    const { received, total } = this.last
    const parts = [`${size(received)} of ${size(total)}`]
    const first = this.samples[0]
    const elapsed = first ? now - first.at : 0
    if (first && received < total && elapsed >= SETTLE_MS) {
      const speed = ((received - first.received) / elapsed) * 1000
      if (speed > 0) parts.push(`${size(speed)}/s`, `${span(Math.ceil((total - received) / speed))} left`)
      else if (elapsed >= WINDOW_MS) parts.push("Waiting for the connection…")
    }
    return { percent: percent(this.last), detail: parts.join(" · ") }
  }
}

export function meterDownload(report: (r: DownloadReading) => void): { onProgress: (p: Progress) => void; stop: () => void } {
  const meter = new DownloadMeter()
  let timer: ReturnType<typeof setInterval> | undefined
  const tell = () => report(meter.read(performance.now()))
  return {
    onProgress: (p) => {
      meter.add(p, performance.now())
      if (timer !== undefined) return
      tell()
      timer = setInterval(tell, TICK_MS)
    },
    stop: () => clearInterval(timer),
  }
}
