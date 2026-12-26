import * as React from "react"
import { useEvent } from "@/hooks/use-event"
import type { SimSecond } from "@/sim/worker"
import { blame } from "./blame"
import { FrameMeter } from "./frames"
import { measure, report } from "./report"

export type BenchFacts = {
  /** The example the bench was opened from, or "project". */
  from: () => string
  chips: string
  parts: number
  wires: number
  speed: number
  scope: boolean
  logic: boolean
  code: boolean
  /** A part's catalogue id by its id on the bench. */
  defOf: (object: string) => string | undefined
}

let runs = 0
const share = (x: number) => Math.round(x * 1000) / 1000

/** Reports each run of the bench and, for every second of it on screen, its speed and what took the time. */
export function useBenchTelemetry(running: boolean, facts: BenchFacts, takeAuto: () => boolean): (second: SimSecond) => void {
  const meter = React.useRef<FrameMeter | null>(null)
  const run = React.useRef(0)
  const wasHidden = React.useRef(false)
  const started = useEvent(() => {
    run.current = ++runs
    const { chips, parts, wires, speed } = facts
    report("run-start", { run: run.current, auto: takeAuto(), from: facts.from(), chips, parts, wires, speed })
  })
  React.useEffect(() => {
    if (!running) return
    started()
    const began = performance.now()
    const mine = (meter.current = new FrameMeter())
    const onVisibility = () => (wasHidden.current = true)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      mine.stop()
      meter.current = null
      report("run-stop", { run: run.current, seconds: Math.round((performance.now() - began) / 1000) })
    }
  }, [running, started])

  return useEvent((second: SimSecond) => {
    const frames = meter.current?.take()
    // A hidden page draws no frames and has its timers held back: such a second says nothing of the bench.
    const hidden = wasHidden.current || document.visibilityState === "hidden"
    wasHidden.current = false
    if (!frames || hidden || second.rate === null) return
    const { load, rate, speed } = second
    measure(
      "sim-second",
      {
        rate: share(rate),
        target: speed,
        fps: frames.fps,
        frame_longest: frames.longest,
        frame_blocked: frames.blocked,
        busy: share(load.busy),
        tick_longest: Math.round(load.longest),
        ...Object.fromEntries(Object.entries(load.shares).map(([k, v]) => [k, share(v)])),
      },
      {
        run: run.current,
        blame: blame({ rate, target: speed, fps: frames.fps, load }),
        heaviest: (load.heaviest && facts.defOf(load.heaviest.object)) ?? "",
        script: frames.script,
        chips: facts.chips,
        from: facts.from(),
        scope: facts.scope,
        logic: facts.logic,
        code: facts.code,
      },
    )
  })
}
