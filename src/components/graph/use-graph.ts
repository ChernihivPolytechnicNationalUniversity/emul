import * as React from "react"
import type { Bench } from "@/sim/bench"
import { NOMINAL } from "@/sim/devices"
import type { HeldPins } from "@/sim/loop"
import type { AcStore, SweepStore, TransientStore } from "./graph-store"
import { useAc } from "./use-ac"
import { useSweep } from "./use-sweep"
import { useTransient } from "./use-transient"

export type AnalysisStore = TransientStore | SweepStore | AcStore
/** What the Graph tab calculates: the circuit over time, at rest over one of its settings, or a small signal's way through it over its frequency. */
export type Analysis = AnalysisStore["kind"]

/** The Graph tab's analyses. All draw the same curves, at one temperature; each keeps its last run while another is shown. */
export function useGraph({ circuit, parts }: Omit<Bench, "celsius">, heldPins: () => Promise<HeldPins | null>) {
  const [analysis, setAnalysis] = React.useState<Analysis>("transient")
  const [celsius, setCelsius] = React.useState(NOMINAL)
  const bench = React.useMemo(() => ({ circuit, parts, celsius }), [circuit, parts, celsius])
  const transient = useTransient(bench)
  const { options, ...sweep } = useSweep(bench, heldPins)
  const { inputs, ...ac } = useAc(bench, heldPins)
  const { store, run, stop, stale } = { transient, sweep, ac }[analysis]
  const [clearTransient, clearSweep, clearAc] = [transient.clear, sweep.clear, ac.clear]
  /** Another bench is on the field. */
  const clear = React.useCallback(() => {
    clearTransient()
    clearSweep()
    clearAc()
    setCelsius(NOMINAL)
  }, [clearTransient, clearSweep, clearAc])
  /** Show a curve with its sign the other way than so far. */
  const turn = (id: string) => {
    for (const each of [transient, sweep, ac]) each.store.turn(id)
  }
  return { analysis, setAnalysis, store, run, stop, stale, clear, turn, /** The bench as every analysis gets it. */ bench, celsius, setCelsius, /** What a sweep can take through a range. */ options, /** What an AC analysis can have for its input. */ inputs }
}
