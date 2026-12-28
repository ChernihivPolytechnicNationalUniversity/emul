/** A schematic in the app's own loop at a chosen timing. */
import type { PartState, Schematic } from "@/schematic/types"
import { SimLoop, type Probe } from "@/sim/loop"
import type { TimingSettings } from "@/sim/timing"

export const ADAPTIVE: TimingSettings = { mode: "adaptive", precision: 1 }
export const FIXED: TimingSettings = { mode: "fixed", precision: 1 }

/** Advance by wall-clock milliseconds of 1 ms until the bench has simulated `seconds`; the steps taken. */
export function runFor(loop: SimLoop, seconds: number) {
  let clock = 0
  let steps = 0
  while (loop.snapshot()!.time < seconds && clock < seconds * 1e5) steps += loop.advance(++clock)
  return steps
}

/** A schematic on the bench at `timing`; `run` advances it by simulated seconds, `set` flips a part. */
export function benchLoop(doc: Schematic, timing: TimingSettings, probes: Probe[] = []) {
  const loop = new SimLoop()
  loop.setTiming(timing)
  loop.setDoc(doc)
  let parts: Record<string, PartState> = { ...doc.parts }
  loop.setParts(parts)
  loop.setProbes(probes)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  return {
    loop,
    run(seconds: number, each?: () => void) {
      const end = loop.snapshot()!.time + seconds
      while (loop.snapshot()!.time < end - 1e-9) {
        loop.advance((clock += 1))
        each?.()
      }
      return loop.snapshot()!
    },
    set(key: string, state: PartState) {
      parts = { ...parts, [key]: state }
      loop.setParts(parts)
    },
  }
}
