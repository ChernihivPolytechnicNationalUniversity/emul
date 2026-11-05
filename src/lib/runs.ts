/**
 * A run of the bench, as the logs head it (B4: the Bus and Computer logs keep their runs, each
 * under a separator; the captures start afresh): "Run 2 · restarted 14:07:31", the wall-clock
 * time it began, since the simulated time starts over at zero with every run.
 */
export const runLabel = (run: number, at: Date) => `Run ${run} · ${run > 1 ? "restarted" : "started"} ${at.toLocaleTimeString("en-GB", { hour12: false })}`
