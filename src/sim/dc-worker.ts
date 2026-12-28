/// <reference lib="webworker" />
import { defIds, defsQueue } from "@/schematic/registry"
import { frequencyResponse, type AcResponse, type AcSetup } from "./ac"
import { operatingPoint, SweepRun, type DcBench, type OperatingPoint, type SweepNews, type SweepSetup } from "./dc"

/** How long a sweep goes on between two reports to the page. */
const SLICE_MS = 100

export type ToDc = { t: "point"; bench: DcBench } | { t: "sweep"; setup: SweepSetup } | { t: "ac"; setup: AcSetup }

export type FromDc =
  | { t: "point"; point: OperatingPoint }
  /** The sweep starts: its curves' pins and wires that are not in the circuit, its sources that stand still. */
  | { t: "begun"; missing: string[]; stilled: string[] }
  | { t: "news"; state: "running" | "done"; news: SweepNews }
  | { t: "ac"; response: AcResponse }
  | { t: "failed"; message: string }

const post = (msg: FromDc, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer)
const failed = (e: unknown) => post({ t: "failed", message: e instanceof Error ? e.message : String(e) })

const inOrder = defsQueue(failed)

/** One analysis after another; a sweep holds the thread until it is over, and the page stops it by ending the worker. */
self.onmessage = (e: MessageEvent<ToDc>) => {
  const msg = e.data
  const { circuit } = msg.t === "point" ? msg.bench : msg.setup
  inOrder(defIds(circuit), () => {
    try {
      if (msg.t === "point") post({ t: "point", point: operatingPoint(msg.bench) })
      else if (msg.t === "ac") post({ t: "ac", response: frequencyResponse(msg.setup) })
      else sweep(msg.setup)
    } catch (error) {
      failed(error)
    }
  })
}

function sweep(setup: SweepSetup) {
  const run = new SweepRun(setup)
  post({ t: "begun", missing: run.missing, stilled: run.stilled })
  let state: "running" | "done"
  do {
    state = run.advance(SLICE_MS)
    const news = run.news()
    post(
      { t: "news", state, news },
      news.curves.flatMap((c) => [c.t.buffer as ArrayBuffer, c.v.buffer as ArrayBuffer]),
    )
  } while (state === "running")
  run.dispose()
}
