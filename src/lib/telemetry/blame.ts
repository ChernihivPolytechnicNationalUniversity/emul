import type { SimLoad } from "@/sim/load-profile"

/** Below this share of the speed asked for the bench lags: the speed menu's own threshold. */
export const LAGGING = 0.8
const SATURATED = 0.8
/** Under the 30 Hz a battery saver holds a screen to. */
const JERKY_FPS = 24

export type Blame = "none" | "page" | "starved" | keyof SimLoad["shares"]

/**
 * What a second of simulation was held up by. A bench behind its speed on a busy thread is slow in
 * its largest phase; behind on an idle one, the browser or the machine kept the thread from
 * running. A bench on time with few frames drawn is the page's own doing.
 */
export function blame(second: { rate: number; target: number; fps: number; load: SimLoad }): Blame {
  const { rate, target, fps, load } = second
  if (rate < target * LAGGING) {
    if (load.busy < SATURATED) return "starved"
    return (Object.keys(load.shares) as (keyof SimLoad["shares"])[]).reduce((a, b) => (load.shares[b] > load.shares[a] ? b : a))
  }
  return fps < JERKY_FPS ? "page" : "none"
}
