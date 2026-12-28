/**
 * How the bench keeps time.
 *
 * `fixed` is the bench as it has always run: the solver steps every 20 µs (`DT`), every MCU core
 * runs a step ahead of it, and what a pin did inside a step reaches the circuit at the step's end
 * (a PWM pad sampled at a random instant of it).
 *
 * `adaptive` drops the fixed step. The solver goes from event to event — an MCU pin changing, a
 * pulse source's edge, a part's own clock, a button — and lands on each at its exact time; in
 * between it steps as far as the capacitors' and inductors' local truncation error allows, which
 * is where a precision comes in: no integrator is exact on a curve, so the user says how close.
 * Edges need no such setting: they are placed exactly at every precision.
 */
export type TimingMode = "fixed" | "adaptive"

export type Precision = {
  readonly id: string
  readonly label: string
  /** What the inspector says the setting holds to. */
  readonly hint: string
  /**
   * How close a node's voltage is held to the exact curve (V), plus a share of the voltage
   * (`relative`, a fifth of `volts` per volt: a 5 V signal gets twice as much).
   */
  readonly volts: number
  readonly relative: number
  /**
   * What one step may leave of it. The steps' errors along a curve add up, and the finer the
   * setting the more steps a curve takes: a smaller share each (measured on an RC behind a
   * 7 kHz square, tests/sim/adaptive-timing.test.ts).
   */
  readonly share: number
  /** Current tolerance for inductors (A), against the same relative share. */
  readonly amps: number
  /** How many steps a sine source's period takes at least, however few millivolts it has: behind an amplifier they may be volts. */
  readonly perSine: number
  /**
   * Fastest time constant resolved (s). Anything quicker — a pin's picofarads behind its driver —
   * settles within a step, taken by backward Euler so it cannot ring, and does not hold the step back.
   */
  readonly resolve: number
  /** The first step after an edge, as a share of the fastest time constant resolved: backward Euler there is good to ½·share² of the swing (a quarter of `volts` on 3.3 V). */
  readonly first: number
  /**
   * Longest a core runs ahead of the solver while the circuit moves (s): what a pin it reads may
   * lag by. A circuit at rest lets it run on until it changes a pin.
   */
  readonly lead: number
  /** Edges closer than this to the step's start are taken together (s). */
  readonly gap: number
}

export const PRECISIONS: readonly Precision[] = [
  { id: "draft", label: "Draft", hint: "about ±10 mV, inputs within 50 µs", volts: 10e-3, relative: 2e-3, share: 0.25, amps: 10e-6, perSine: 10, resolve: 1e-6, first: 0.04, lead: 50e-6, gap: 100e-9 },
  { id: "normal", label: "Normal", hint: "about ±1 mV, inputs within 20 µs", volts: 1e-3, relative: 2e-4, share: 0.25, amps: 1e-6, perSine: 20, resolve: 100e-9, first: 0.012, lead: 20e-6, gap: 10e-9 },
  { id: "fine", label: "Fine", hint: "about ±0.1 mV, inputs within 5 µs", volts: 100e-6, relative: 2e-5, share: 0.15, amps: 100e-9, perSine: 40, resolve: 10e-9, first: 0.004, lead: 5e-6, gap: 1e-9 },
  { id: "very-fine", label: "Very fine", hint: "about ±10 µV, inputs within 1 µs", volts: 10e-6, relative: 2e-6, share: 0.05, amps: 10e-9, perSine: 100, resolve: 1e-9, first: 0.0012, lead: 1e-6, gap: 100e-12 },
]

export const DEFAULT_PRECISION = 1

export type TimingSettings = { mode: TimingMode; precision: number }

export const DEFAULT_TIMING: TimingSettings = { mode: "fixed", precision: DEFAULT_PRECISION }

/** The preset at index `i`, clamped: a saved index from a later build with more presets still lands on one. */
export function precisionAt(i: number): Precision {
  return PRECISIONS[Math.max(0, Math.min(PRECISIONS.length - 1, Math.round(i) || 0))]
}
