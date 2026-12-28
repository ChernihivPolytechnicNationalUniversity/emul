import * as React from "react"
import { posted, type Bench } from "@/sim/bench"
import { dcThread } from "@/sim/dc-thread"
import type { HeldPins } from "@/sim/loop"
import { sweepOptions } from "@/sim/sweeps"
import { curvesOf, type GraphChannel } from "./channels"
import { SweepStore } from "./graph-store"
import { chosenOption, optionName, optionUnit, POINTS } from "./sweep-settings"
import { useHeldPins, useRuns } from "./use-runs"

function open() {
  const store = new SweepStore()
  const thread = dcThread(
    (msg) => {
      if (msg.t === "news") store.take(msg.news, msg.state)
      else if (msg.t === "begun") store.begun(msg)
    },
    (message) => store.fail(message),
  )
  return { store, thread }
}

/** The circuit at rest over one of its settings. `heldPins`: what the bench's boards drive, asked for each sweep. */
export function useSweep(bench: Bench, heldPins: () => Promise<HeldPins | null>) {
  const { store, thread, setRan, ...runs } = useRuns(open, bench)
  const { circuit } = bench
  const options = React.useMemo(() => sweepOptions(circuit.objects), [circuit])
  const holding = useHeldPins(store, heldPins)
  /** Sweep the chosen setting of the bench as it is now. */
  const run = (channels: readonly GraphChannel[]) => {
    const option = chosenOption(options, store.chosen)
    if (!option) return
    if (store.running) thread.end()
    const range = store.rangeOf(option)
    store.begin(optionName(option), optionUnit(option), range, channels)
    setRan({ bench, swept: option })
    const { objects, field } = option
    void holding((held) => thread.post({ t: "sweep", setup: { ...posted(bench), held, curves: curvesOf(channels), sweep: { objects, field, ...range, points: POINTS } } }))
  }
  return { store, options, run, ...runs }
}
