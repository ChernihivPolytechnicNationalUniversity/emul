import type { FromDc, ToDc } from "./dc-worker"
import { RunThread } from "./run-thread"

/** A thread for the analyses of a circuit at rest: operating points, DC sweeps and AC responses. */
export const dcThread = (take: (msg: Exclude<FromDc, { t: "failed" }>) => void, failed: (message: string) => void) =>
  new RunThread<ToDc, FromDc>("dc-worker", () => new Worker(new URL("./dc-worker.ts", import.meta.url), { type: "module" }), take, failed)
