import { posted, type Bench } from "@/sim/bench"
import { RunThread } from "@/sim/run-thread"
import type { TransientSetup } from "@/sim/transient"
import type { FromTransient } from "@/sim/transient-worker"
import { curvesOf, type GraphChannel } from "./channels"
import { TransientStore } from "./graph-store"
import { useRuns } from "./use-runs"

function open() {
  const store = new TransientStore()
  const thread = new RunThread<TransientSetup, FromTransient>(
    "transient-worker",
    () => new Worker(new URL("../../sim/transient-worker.ts", import.meta.url), { type: "module" }),
    (msg) => (msg.t === "news" ? store.take(msg.news, msg.state) : store.begun(msg)),
    (message) => store.fail(message),
  )
  return { store, thread }
}

/** The circuit over time from power-on. */
export function useTransient(bench: Bench) {
  const { store, thread, setRan, ...runs } = useRuns(open, bench)
  /** Run the bench as it is now from power-on. */
  const run = (channels: readonly GraphChannel[]) => {
    if (store.running) thread.end()
    store.begin(store.until, channels)
    setRan({ bench })
    thread.post({ ...posted(bench), curves: curvesOf(channels), end: store.end })
  }
  return { store, run, ...runs }
}
