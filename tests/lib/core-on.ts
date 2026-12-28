import { assert } from "vitest"
import type { Stm32 } from "@/mcu/stm32f429"
import { LocalCore, type CoreHost } from "@/sim/core-host"
import type { Engine } from "@/sim/engine"
import type { SimLoop } from "@/sim/loop"

/**
 * What a running bench keeps to itself, for a test that is about the chip and finds nothing in the snapshot.
 * The only file that knows where the loop and the solver keep it. Look in `loop.snapshot()` first.
 */

/** The core on a board, as the loop drives it: narrow it with `instanceof` for a chip that is not an STM32. */
export function hostOn(loop: SimLoop, object: string): CoreHost {
  const board = loop["mcus"].get(object)
  assert(board, `${object} has a core`)
  return board.mcu
}

/** The STM32 on a board, its core in this thread. */
export function coreOn(loop: SimLoop, object: string): Stm32 {
  const host = hostOn(loop, object)
  assert(host instanceof LocalCore, `${object} runs an STM32 in this thread`)
  return host.mcu
}

/** An unsigned variable of the running firmware, found by its name in the image, `index` elements on in an array. */
export function variableOn(loop: SimLoop, object: string, name: string, { bytes = 4, index = 0 }: { bytes?: 1 | 2 | 4; index?: number } = {}): number {
  const core = coreOn(loop, object)
  const symbol = core.firmware?.symbols.find((s) => s.name === name)
  assert(symbol, `the firmware has ${name}`)
  return core.bus.read(symbol.value + bytes * index, bytes) >>> 0
}

/** The solver under a bench. */
export function engineOn(loop: SimLoop): Engine {
  const engine = loop["engine"]
  assert(engine, "the bench has a circuit")
  return engine
}

/** How often a solver has factorized the circuit with its capacitors open, the cost of its at-rest check. */
export function openFactorizations(engine: Engine): () => number {
  let taken = 0
  const factorize = engine["factorizeOpen"].bind(engine)
  engine["factorizeOpen"] = (...args) => {
    taken++
    return factorize(...args)
  }
  return () => taken
}

/** A solver that works its at-rest check out anew each time, to hold the cached one against. */
export function uncached(engine: Engine): Engine {
  engine["cachedTail"] = () => engine["freshTail"]()
  return engine
}

/** How many steps a bench has taken without looking at its core, the cores running ahead of the solver. */
export function quietSteps(loop: SimLoop): () => number {
  let taken = 0
  const step = loop["quietStep"].bind(loop)
  loop["quietStep"] = (...args) => {
    taken++
    step(...args)
  }
  return () => taken
}

/** How often the boards of a bench were found to have nothing between them, and ran ahead together. */
export function boardsApart(loop: SimLoop): () => number {
  let times = 0
  const apart = loop["standApart"].bind(loop)
  loop["standApart"] = (...args) => {
    const free = apart(...args)
    if (free) times++
    return free
  }
  return () => times
}
