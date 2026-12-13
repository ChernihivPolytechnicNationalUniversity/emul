/**
 * How the logic analyser's edges are packed between the worker and the page: a code is the probe's
 * index × 2 + its level, in 16 bits, the all-ones code meaning "nothing seen on that net yet".
 * Its own module, so the page reads it without loading the simulation loop.
 */
export const LOGIC_UNKNOWN = 0xffff
/** Probes the analyser can tell apart. */
export const MAX_LOGIC_PROBES = 0x7fff
