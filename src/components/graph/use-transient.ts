import * as React from "react"
import { reportError } from "@/lib/telemetry/report"
import type { Circuit } from "@/schematic/circuit"
import type { PartState, PlacedObject } from "@/schematic/types"
import { sameTopology } from "@/sim/topology"
import type { TransientSetup } from "@/sim/transient"
import type { FromTransient } from "@/sim/transient-worker"
import type { GraphChannel } from "./channels"
import { GraphStore } from "./graph-store"

type Bench = { circuit: Circuit; parts: Record<string, PartState> }

/** What a program was built from is on the board with it: one that is only there again with its debug information (use-debug-images.ts) is the same. */
function sameProps(a: PlacedObject["props"] = {}, b: PlacedObject["props"] = {}): boolean {
  if (a === b) return true
  const program = !!a.firmwareBuild && a.firmwareBuild === b.firmwareBuild
  return Object.keys({ ...a, ...b }).every((k) => a[k] === b[k] || k === "firmwareDebug" || (k === "firmwareData" && program))
}

/** A value set back or a button let go again leaves the bench as it was. */
export const sameBench = (a: Bench, b: Bench) => sameTopology(a.circuit, b.circuit, sameProps) && (a.parts === b.parts || JSON.stringify(a.parts) === JSON.stringify(b.parts))

/**
 * The graph's runs, each on a worker thread beside the bench's. A worker is kept for the next run,
 * with the part files it has loaded; stopping one ends it, since a run never pauses to listen.
 */
export function useTransient({ circuit, parts }: Bench) {
  const [store] = React.useState(() => new GraphStore())
  const worker = React.useRef<Worker | null>(null)
  /** The bench as it was when the last run began. */
  const [ran, setRan] = React.useState<Bench | null>(null)

  const end = React.useCallback(() => {
    const w = worker.current
    worker.current = null
    if (!w) return
    // What it has posted by now belongs to the run being thrown away.
    w.onmessage = null
    w.terminate()
  }, [])
  React.useEffect(() => end, [end])

  const stop = React.useCallback(() => {
    if (!store.running) return
    end()
    store.stopped()
  }, [store, end])

  /** Another bench is on the field: the run of the last one goes. */
  const clear = React.useCallback(() => {
    if (store.running) end()
    setRan(null)
    store.clear()
  }, [store, end])

  /** Run the bench as it is now from power-on. */
  const run = (channels: readonly GraphChannel[]) => {
    if (store.running) end()
    const curves = [...new Map(channels.map((c) => [c.curve, { id: c.curve, of: c.of }])).values()]
    const w = (worker.current ??= open(store, end))
    store.begin(store.until, channels.filter((c) => c.turned).map((c) => c.curve))
    setRan({ circuit, parts })
    const library = circuit.library?.map((m) => ({ ...m, files: [] }))
    w.postMessage({ circuit: { ...circuit, library }, parts, curves, end: store.end } satisfies TransientSetup)
  }

  const stale = React.useMemo(() => ran !== null && !sameBench(ran, { circuit, parts }), [ran, circuit, parts])
  return { store, run, stop, clear, /** The bench is no longer the one the curves are of. */ stale }
}

function open(store: GraphStore, end: () => void): Worker {
  const w = new Worker(new URL("../../sim/transient-worker.ts", import.meta.url), { type: "module" })
  const failed = (message: string) => {
    end()
    store.fail(message)
    reportError("transient-worker", message)
  }
  w.onerror = (e) => {
    e.preventDefault()
    failed(e.message || "did not load")
  }
  w.onmessage = (e: MessageEvent<FromTransient>) => {
    const msg = e.data
    if (msg.t === "news") store.take(msg.news, msg.state)
    else if (msg.t === "begun") store.missing = msg.missing
    else failed(msg.message)
  }
  return w
}
