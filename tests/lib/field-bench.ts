import { type PartState, type Schematic } from "@/schematic/types"
import { SimLoop, type Probe, type Snapshot } from "@/sim/loop"

/** Start a document running and hand back a way to advance it in simulated seconds. */
export function start(doc: Schematic, probes: Probe[] = [], traceBucket = 0) {
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes(probes)
  loop.setTraceBucket(traceBucket)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  let parts: Record<string, PartState> = { ...doc.parts }
  // `each` sees every snapshot along the way, for what a snapshot hands over only once (the trace).
  const run = (seconds: number, each?: (snap: Snapshot) => void) => {
    const end = clock + seconds * 1000
    while (clock < end) {
      clock = Math.min(end, clock + 10)
      loop.advance(clock)
      if (each) each(loop.snapshot()!)
    }
    return loop.snapshot()!
  }
  return {
    loop,
    run,
    clock: () => clock,
    parts: (p: Record<string, PartState>) => {
      parts = { ...parts, ...p }
      loop.setParts(parts)
    },
  }
}
/** What a document looks like after this many milliseconds. */
export function runOnce(doc: Schematic, ms: number): Snapshot {
  const { loop, run } = start(doc)
  const snap = run(ms / 1000)
  loop.dispose()
  return snap
}
export const reading = (snap: Snapshot, id: string, element = 0) => snap.readings.find((r) => r.object === id && r.element === element)!
export const failures = (snap: Snapshot) =>
  Object.entries(snap.damage)
    .map(([, d]) => [d, ...(d.also ?? [])].map((e) => e.reason).join("; "))
    .join(" | ")
