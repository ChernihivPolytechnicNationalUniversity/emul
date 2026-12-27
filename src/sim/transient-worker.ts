/// <reference lib="webworker" />
import { espChipById } from "@/mcu/esp8266/chip"
import { defIds, defsQueue, getMeta } from "@/schematic/registry"
import { loadEsp8266 } from "./core-host"
import { TransientRun, type TransientNews, type TransientSetup, type TransientState } from "./transient"

/** How long a run goes on between two reports to the page. */
const SLICE_MS = 100

export type FromTransient =
  /** The run starts: its curves' pins and wires that are not in the circuit, its boards that find no Wi-Fi. */
  | { t: "begun"; missing: string[]; offline: string[] }
  | { t: "news"; state: TransientState; news: TransientNews }
  | { t: "failed"; message: string }

const post = (msg: FromTransient, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer)
const failed = (e: unknown) => post({ t: "failed", message: e instanceof Error ? e.message : String(e) })

const inOrder = defsQueue(failed)

/** One setup, one run. It holds the thread until it is over: the page stops it by ending the worker. */
self.onmessage = (e: MessageEvent<TransientSetup>) => {
  const setup = e.data
  const ids = defIds(setup.circuit)
  const esp = ids.some((id) => espChipById(getMeta(id)?.chip ?? ""))
  inOrder(
    ids,
    () => {
      try {
        run(setup)
      } catch (error) {
        failed(error)
      }
    },
    esp ? loadEsp8266() : undefined,
  )
}

function run(setup: TransientSetup) {
  const analysis = new TransientRun(setup)
  post({ t: "begun", missing: analysis.missing, offline: analysis.offline })
  let state: TransientState
  do {
    state = analysis.advance(SLICE_MS)
    const news = analysis.news()
    post(
      { t: "news", state, news },
      news.curves.flatMap((c) => [c.t.buffer as ArrayBuffer, c.v.buffer as ArrayBuffer]),
    )
  } while (state === "running")
  analysis.dispose()
}
