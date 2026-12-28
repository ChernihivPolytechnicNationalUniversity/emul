import * as React from "react"
import { sameBench, type Bench } from "@/sim/bench"
import type { HeldPins } from "@/sim/loop"
import type { SweepOption } from "@/sim/sweeps"
import type { GraphStore, RestStore } from "./graph-store"

/** The bench a run was of, and the setting it took through a range. */
type Ran = { bench: Bench; swept?: SweepOption }

/** What is no longer as it was for the run that the curves are of. */
export type Change = "circuit" | "temperature"

/** The bench without a setting that was swept: what it is set to makes no difference to those curves. */
function but(bench: Bench, swept: SweepOption | undefined): Bench {
  if (!swept) return bench
  const objects = bench.circuit.objects.map((o) => (swept.objects.includes(o.id) ? { ...o, props: { ...o.props, [swept.field.key]: "" } } : o))
  return { ...bench, circuit: { ...bench.circuit, objects } }
}

function changeSince({ bench: { celsius, ...then }, swept }: Ran, now: Bench): Change | null {
  if (!sameBench(but({ ...then, celsius: now.celsius }, swept), but(now, swept))) return "circuit"
  return celsius === now.celsius ? null : "temperature"
}

/** What the runs of every analysis in the Graph tab have in common. `open`: its store, and the thread that fills it. */
export function useRuns<Store extends GraphStore, Thread extends { end: () => void }>(open: () => { store: Store; thread: Thread }, bench: Bench) {
  const [{ store, thread }] = React.useState(open)
  const [ran, setRan] = React.useState<Ran | null>(null)
  React.useEffect(() => () => thread.end(), [thread])

  const stop = React.useCallback(() => {
    if (!store.running) return
    thread.end()
    store.stopped()
  }, [store, thread])

  /** Another bench is on the field: the run of the last one goes. */
  const clear = React.useCallback(() => {
    if (store.running) thread.end()
    setRan(null)
    store.clear()
  }, [store, thread])

  /** Set when the bench is no longer the one the curves are of. */
  const stale = React.useMemo(() => ran && changeSince(ran, bench), [ran, bench])
  return { store, thread, stop, clear, stale, setRan }
}

/** Has a run that has begun go on once it is known what the bench's boards drive, unless it was stopped or another begun by then. */
export function useHeldPins(store: RestStore, heldPins: () => Promise<HeldPins | null>) {
  const count = React.useRef(0)
  return async (go: (held: HeldPins | null) => void) => {
    const own = ++count.current
    const held = await heldPins()
    if (own !== count.current || !store.running) return
    store.holds(held)
    go(held)
  }
}
