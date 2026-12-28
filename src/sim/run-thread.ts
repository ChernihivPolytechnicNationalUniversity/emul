import { reportError } from "@/lib/telemetry/report"

type Failed = { t: "failed"; message: string }

/**
 * A worker thread for the analyses of the bench, one run after another. It is kept for the next one,
 * with the part files it has loaded; to stop a run is to end it, since none pauses to listen.
 */
export class RunThread<To, From extends { t: string }> {
  private worker: Worker | null = null
  private readonly name: string
  private readonly open: () => Worker
  private readonly take: (msg: Exclude<From, Failed>) => void
  private readonly failed: (message: string) => void

  /** `name`: what it is called in an error report. `failed`: a run broke off, and the thread is gone. */
  constructor(name: string, open: () => Worker, take: (msg: Exclude<From, Failed>) => void, failed: (message: string) => void) {
    this.name = name
    this.open = open
    this.take = take
    this.failed = failed
  }

  post(msg: To) {
    let w = this.worker
    if (!w) {
      w = this.worker = this.open()
      w.onerror = (e) => {
        e.preventDefault()
        this.fail(e.message || "did not load")
      }
      w.onmessage = (e: MessageEvent<From | Failed>) => {
        if (e.data.t === "failed") this.fail((e.data as Failed).message)
        else this.take(e.data as Exclude<From, Failed>)
      }
    }
    w.postMessage(msg)
  }

  end() {
    const w = this.worker
    this.worker = null
    if (!w) return
    // What it has posted by now belongs to the run being thrown away.
    w.onmessage = null
    w.terminate()
  }

  private fail(message: string) {
    this.end()
    reportError(this.name, message)
    this.failed(message)
  }
}
