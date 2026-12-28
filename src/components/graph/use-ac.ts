import * as React from "react"
import { posted, type Bench } from "@/sim/bench"
import { dcThread } from "@/sim/dc-thread"
import type { HeldPins } from "@/sim/loop"
import { acInputs } from "@/sim/sweeps"
import { chosenInput } from "./ac-settings"
import { curvesOf, type GraphChannel } from "./channels"
import { AcStore } from "./graph-store"
import { useHeldPins, useRuns } from "./use-runs"

function open() {
  const store = new AcStore()
  const thread = dcThread(
    (msg) => msg.t === "ac" && store.take(msg.response),
    (message) => store.fail(message),
  )
  return { store, thread }
}

/** How the circuit at rest answers a small signal of one of its sources. `heldPins`: what the bench's boards drive, asked for each run. */
export function useAc(bench: Bench, heldPins: () => Promise<HeldPins | null>) {
  const { store, thread, setRan, ...runs } = useRuns(open, bench)
  const { circuit } = bench
  const inputs = React.useMemo(() => acInputs(circuit.objects), [circuit])
  const holding = useHeldPins(store, heldPins)
  /** Work out the answer of the bench as it is now to the chosen input. */
  const run = (channels: readonly GraphChannel[]) => {
    const input = chosenInput(inputs, store.chosen)
    if (!input) return
    if (store.running) thread.end()
    const { from, to } = store.band
    store.begin(input.name, store.band, channels)
    setRan({ bench })
    void holding((held) => thread.post({ t: "ac", setup: { ...posted(bench), held, curves: curvesOf(channels), inputs: input.objects, from: Math.min(from, to), to: Math.max(from, to) } }))
  }
  return { store, inputs, run, ...runs }
}
