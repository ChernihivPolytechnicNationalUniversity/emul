/**
 * Preload that starts every SimLoop a script makes in adaptive timing (src/sim/timing.ts), to run
 * the node checks over it:
 *
 *   EMUL_TIMING=adaptive pnpm test:sim      (EMUL_PRECISION=0…3 for another precision than Normal)
 *
 * Checks that pin a number to the 20 µs step's own arithmetic fail by design; what to look for
 * is the rest.
 */
import type { TimingSettings } from "@/sim/timing"
;(globalThis as { __emulTiming?: TimingSettings }).__emulTiming = { mode: "adaptive", precision: Number(process.env.EMUL_PRECISION ?? 1) }
