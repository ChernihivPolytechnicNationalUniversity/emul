import type { Schematic } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { EYE_SETTLED } from "./eye"

/**
 * Runs a bench on by seconds, a tick of at most `stepMs` at a time, and gives the snapshot it ends on: what is new in it (serial
 * chunks, analyser edges) is handed over once, so take it from here. */
export function ticking(loop: SimLoop, stepMs = 30) {
  let clock = 0
  return (seconds: number): Snapshot => {
    const end = clock + seconds * 1000
    while (clock < end) loop.advance((clock = Math.min(end, clock + stepMs)))
    return loop.snapshot()!
  }
}

/** A schematic started on a bench of its own. */
export function started(doc: Schematic, stepMs = 30) {
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  loop.advance(0)
  return { loop, run: ticking(loop, stepMs) }
}

/** Puts the schematic as it now stands on the bench and waits until every LED looks as it will stay. */
export function settling(loop: SimLoop, doc: Schematic) {
  const run = ticking(loop)
  return (seconds = EYE_SETTLED): Snapshot => {
    loop.setDoc(doc)
    loop.setParts(doc.parts)
    loop.setRunning(true)
    return run(seconds)
  }
}
