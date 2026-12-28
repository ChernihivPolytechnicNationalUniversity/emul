import { switchClosed } from "@/schematic/switch-position"
import { partKey, type Damage, type PartState } from "@/schematic/types"
import {
  capacityAfterAge,
  capacityAtTemp,
  cellOcv,
  DEAD_SOC,
  drainRate,
  formatDuration,
  packResistance,
  resistanceAfterAge,
  resistanceAtTemp,
  thermalMass,
  thermalResistance,
} from "./battery"
import { GROUND, type GpioState, type Netlist, type Ptc, type RegThermal, type Resolved } from "./netlist"
import { bias, dischargeSink, nextLatch, NE555, outputSink, outputSource, quiescent, supplyShare } from "./ne555"
import { curveAt, fromPositive, RAIL_CLAMP_OHMS, supplyDrive } from "./opamp"
import { SparseLU } from "./sparse-lu"
import { formatSI } from "./units"
import { nextPulseEdge, pulseHigh, pulseTiming, type PulseTiming } from "./pulse"
import type { Precision } from "./timing"
import { DT } from "./speeds"

const VT = 0.025852
/** Leak from every node to ground; keeps floating nodes solvable. */
export const GMIN = 1e-10
/**
 * An arc across open contacts: struck when the gap voltage reaches the switch's strike voltage
 * (an inductive load whose current has nowhere else to go), it then drops V_ARC — the minimum
 * an arc between metal contacts sustains at — plus R_ARC, until the current falls below the
 * holding value and it goes out. A 12 V circuit cannot keep an arc alive on its own; a coil
 * can, until its energy is spent. The drop and resistance are fixed, so the circuit stays
 * linear while it burns; the polarity is the one the gap struck with.
 */
const R_ARC = 20
const V_ARC = 15
const ARC_HOLD = 0.02
/** Re-solves of one step after a gap strikes: the arc changes the circuit the step is solved in. */
const MAX_STRIKES = 3
/**
 * Integration weight for capacitors and inductors: 1 is backward Euler, 0.5 trapezoidal.
 * Backward Euler damps every resonance it meets (a Q of 10 read as 3 at 30 steps a period);
 * pure trapezoidal rings at switching edges. Just past the middle keeps the ringing decaying
 * while a resonance loses only a couple of percent of its Q.
 */
const THETA = 0.52
/**
 * Adaptive steps' weight for a capacitor they resolve: trapezoidal, second order, so the error
 * falls with the square of the step. What made the fixed step keep off it is handled apart: the
 * step that takes a switching edge is backward Euler, as is a capacitor too quick for its step.
 */
const ADAPTIVE_CAP_THETA = 0.5
/** STM32 output driver and weak pull resistances (DS9405: ~40 kΩ pulls). */
const R_GPIO = 25
/** Output resistance of a pad sourcing a voltage (the DAC's buffered output). */
const R_DAC = 100
export const R_PULL = 40e3
/** Output resistance of an ideal regulator: keeps two in parallel solvable and sharing. */
const R_REG = 0.01
const REG_MODES = ["regulating", "dropout", "current limit", "off"] as const
/** How far a resettable fuse's resistance jumps the step it trips. */
const PTC_TRIP_JUMP = 1000
/** The least room an op amp's input stage is taken to need from its rail, V (rail-to-rail inputs). */
const BIAS_EDGE = 0.05
/** The air round a regulator, °C: the data sheets' 25 °C. */
const AMBIENT = 25
const REG_REGULATE = 0
const REG_DROPOUT = 1
const REG_LIMIT = 2
const REG_OPEN = 3
const CHG_VPROG = 1
const CHG_GAIN = 1200
const CHG_TRICKLE = 2.9
const CHG_TRICKLE_HYST = 0.08
const CHG_TERM = 0.1
const CHG_TERM_TIME = 1e-3
const CHG_RECHARGE = 0.15
const CHG_UVLO = 3.8
const CHG_UVLO_HYST = 0.2
const CHG_SLEEP = 0.03
const CHG_WAKE = 0.1
const CHG_OD_R = 60
const CHG_CE = 1.2
const CHG_TEMP_OFF = 0.1
const CHG_TEMP_LOW = 0.45
const CHG_TEMP_HIGH = 0.8
const CHG_OFF = 0
const CHG_TRICKLING = 1
const CHG_CHARGING = 2
const CHG_DONE = 3
const PROT_DRIVE_R = 1e3
const PROT_LOAD = 0.3
const PROT_CHARGE_OFF = 1
const PROT_DISCHARGE_OFF = 2
const PROT_OVERCURRENT_OFF = 4
const PROT_SHORTED = 8
const BOOST_MODES = ["regulating", "current limit", "off", "undervoltage"] as const
const BOOST_REGULATE = 0
const BOOST_LIMIT = 1
const BOOST_IDLE = 2
const BOOST_UVLO = 3
const BOOST_FOLD = 0.2
const BOOST_STEP = 0.5
const BOOST_UVLO_HYST = 0.1
const BOOST_EN = 1.5
const BOOST_DROOP = 1e-4
const TERM_SLOTS = 8
const TMR_HIGH = 1
const TMR_POWERED = 2
const TMR_MAX_EVENTS = 16
const TMR_CAPPED_STEPS = 3
const TMR_REFINE = 3
const TMR_TOLERANCE = 1e-6
const TMR_MIN_STEP = 1e-12
const TMR_RESTART = 0.02
const TMR_KICK = 0.05
const CUT_OFF_CURRENT = 1e-3
const TMR_CONTROLLED_STEPS = 3
const TMR_INPUT_MARGIN = 0.5
const TMR_MARGINS = 4
const TMR_SOURCE_VT = 0.05
const TMR_SOURCE_KNEE = 1.25
/** What an op amp's output target follows in one Newton iteration (`rRegion`). */
const OA_LINEAR = 0
const OA_SLEW_UP = 1
const OA_SLEW_DOWN = 2
const OA_HIGH = 3
const OA_LOW = 4
const OA_REGIONS = ["linear", "slewing up", "slewing down", "saturated high", "saturated low"] as const
/**
 * An op amp's loop through the circuit (`ctl`). Free, its region is whatever the solve finds.
 * A loop whose positive feedback tips it over faster than a step can follow holds it at a rail
 * until its input crosses over — an event the step is split at, as a 555's comparator is — and
 * then tips it towards the other rail at its slew rate.
 */
const OA_FREE = 0
const OA_HELD_HIGH = 1
const OA_HELD_LOW = 2
const OA_TIP_UP = 3
const OA_TIP_DOWN = 4
/** An op amp's output stage (`oaOut`): driving the target through its resistance, or held at a current limit. */
const OA_DRIVEN = 0
const OA_SOURCING = 1
const OA_SINKING = 2
/** The output stage's region next to `from`, by the current the target would drive through the output resistance. */
function nextStage(from: number, demand: number, source: number, sink: number): number {
  if (from === OA_SOURCING) return demand < source ? OA_DRIVEN : OA_SOURCING
  if (from === OA_SINKING) return demand > -sink ? OA_DRIVEN : OA_SINKING
  return demand > source ? OA_SOURCING : demand < -sink ? OA_SINKING : OA_DRIVEN
}
/** A drive at the start of a step closer to zero than this has no direction of its own. */
const OA_BALANCED = 1e-12
/** Inputs this far past the common-mode range before it is reported: an input tied to a rail is on it, not past it. */
const OA_INPUT_SLACK = 0.01
const CMOS_VT = 1
const CMOS_STEP = Math.log(1.01)
const MAX_ITER = 60
const PSEUDO_START = 1
const PSEUDO_EASE = 4
const PSEUDO_BACKOFF = 16
const PSEUDO_STEPS = 200
const PSEUDO_ITER = 10
const PSEUDO_FLOOR = 100 * GMIN
const MODE_FREEZE = 20
const ABS_TOL = 1e-6
const REL_TOL = 1e-3
/** How far a junction in breakdown may still move on the last iterate, in thermal voltages: its current is then within 0.1 % of the tangent's. */
const JUNCTION_TOL = 0.045
/** A junction under this current is off, wherever its voltage is. */
const JUNCTION_OFF = 1e-6
/**
 * A circuit that has stopped moving is not solved again until something drives it: after
 * SETTLED_STEPS consecutive steps that moved no node by more than SETTLED_DV and left every
 * capacitor and inductor drifting by less than SETTLED_DRIFT per second, the step is skipped.
 */
const SETTLED_STEPS = 3
const SETTLED_DV = 1e-6
/**
 * Capacitors still easing off a load step settle the circuit too, once what they have left to
 * move any node by is under this (V): the deviation from the operating point they are heading
 * for, from their currents through the circuit with them open (`tailUnder`). The strict drift
 * bound alone holds a pin's picofarads to femtoamps and waits out nanoamp tails for many steps.
 */
const SETTLED_TAIL = 1e-5
/**
 * A leaf node's toggle is taken without a full solve while the change in current it puts on its
 * rails, summed since the last full solve, moves no rail by more than this (V, by the rail's own
 * resistance), and its own RC settles within a small share of the step.
 */
const LEAF_DV = 1e-3
const LEAF_TAU_SHARE = 0.05
/** `leafWas` of a pad that has not changed this step. */
const LEAF_UNMARKED = 255
const SETTLED_DRIFT = 1e-3
/**
 * A capacitor's current is one it carries on with, not a leftover of the θ-method's
 * (`restartStiffCapacitors`), while it bends over the next two steps by no more than this share of
 * itself: what one settling with a time constant of a step bends by. A leftover turns round at
 * every step, which is a bend of almost four times itself.
 */
const SMOOTH_BEND = 1 / (1 + THETA) ** 2
/** Operating points remembered by switch/pad state (see `solve`). */
const MEMO_POINTS = 64
/**
 * Adaptive timing's step control (see `adaptiveEstimate`). The next step is the one whose
 * estimated error meets the tolerance, times `STEP_SAFETY`; it grows by at most `STEP_GROW` a
 * step (also the growth after a break, whose own error cannot be measured) and shrinks by at
 * most `STEP_SHRINK`. A capacitor ringing under the θ-method needs h > τ / (1 − θ), so one is
 * taken by backward Euler once the step passes `STIFF_SHARE` × its time constant.
 */
const STEP_SAFETY = 0.9
const STEP_GROW = 4
const STEP_SHRINK = 0.1
const STIFF_SHARE = 2
/**
 * When the trapezoid counts as ringing (`adaptiveEstimate`): for `RING_TURNS` steps in a row, the
 * current that limits the step bent the other way than in the step before by as much, to within
 * `RING_SHARE`.
 */
const RING_TURNS = 3
const RING_SHARE = 0.1
/** The conductance that stands for a coil, a short once all is at rest, in the adaptive tail (`factorizeOpen`), S. */
const COIL_SHORT = 1e3
/** What an adaptive step may leave the capacitors to move by and still be at rest, as a share of the precision's volts (`settledWithin`). */
const TAIL_SHARE = 0.25
/** How far a node's own conductance may have moved for an adaptive step to take a cached open-circuit factorization (`cachedTail`), and how many states are kept. */
const TAIL_REUSE = 0.1
const TAIL_CACHE = 8
const EDGE_SHARE = 0.01
const EDGE_SAFETY = 0.8
const EDGES_KNOWN = 64
const LIVE_BANDS = 1 / Math.log1p(TAIL_REUSE)
/** How far a pad's change is taken to reach for the first step after it, in elements (`nearCaps`). */
const NEAR_HOPS = 3
/**
 * How far a part's live load must move, as a share of its larger conductance, to be an edge for
 * adaptive steps: a buzzer's oscillator switching its coil is one, a load drifting with the share
 * of each step a PWM output is on is not.
 */
const LOAD_EDGE = 0.2
/**
 * A break's first step, sized on the time constants of the circuit before the change, is solved
 * again shorter when it is this many times longer than its error allows (`firstStepWithin`).
 */
const RECUT_SHARE = 2
/** …no shorter than this share of the step it replaces, and this many times at most. */
const MIN_RECUT = 1e-6
const MAX_RECUTS = 8
/** A sine source's step: the sine through a step bulges by A·(ωh)²/8 off the chord, held to the precision's volts. */
const SINE_CHORD = 8
type OperatingPoint = { v: Float64Array; x: Float64Array; region: Uint8Array; jA: Float64Array; jB: Float64Array; live: Float64Array }
type Timer = Extract<Resolved, { kind: "TMR" }>
type Opamp = Extract<Resolved, { kind: "OPAMP" }>
type Pad = Extract<Resolved, { kind: "GPIO" }>
const NONLINEAR_KINDS = new Set<Resolved["kind"]>(["D", "Q", "REG", "CHG", "BOOST", "TMR", "M", "OPAMP"])
const isPulse = (el: Resolved) => el.kind === "V" && el.amplitude > 0 && el.shape === "pulse"
const switchesMask = (el: Resolved) =>
  isPulse(el) || el.kind === "SW" || el.kind === "GPIO" || (el.kind === "R" && (el.live || el.ptc)) || (el.kind === "REG" && el.thermal !== undefined) || el.kind === "BAT" || el.kind === "CHG" || el.kind === "PROT" || el.kind === "TMR"
const SURGE = 20
/** Averaging window for RMS readings in AC circuits: at least this long, and a few periods of the slowest source. */
const RMS_MIN_TAU = 0.05
const RMS_PERIODS = 3

export type Failure = { object: string; damage: Damage; ref: string }

export const WATSON_SUSTAINED_STAGES = 9
export const WATSON_STAGE_TAU = 4.94e-3
const EYE_INNER_STAGES = WATSON_SUSTAINED_STAGES - 1
/**
 * Window for a battery's average load, which its time-to-empty estimate divides into the charge
 * left: long enough to cover a sleeping MCU's wake-ups, short enough to follow a changed load.
 * A sliding window of `BAT_AVG_BUCKETS` buckets rather than an exponential average, so a
 * changed load is fully in the figure after the window and the estimate does not creep towards
 * the answer for a minute. Until the run is that old the average is over the whole run.
 */
const BAT_AVG_WINDOW = 10
const BAT_AVG_BUCKETS = 100
const BAT_AVG_BUCKET = BAT_AVG_WINDOW / BAT_AVG_BUCKETS
/** Below this a battery's current is the solver's node leak, not a load. */
const BAT_LEAK = 1e-8
/** A battery's resistance is stepped in 1 % increments as it drains, so a linear circuit keeps its factorization between steps. */
const BAT_R_STEP = Math.log(1.01)
const LANE_A_SEED = 0x811c9dc5 | 0
const LANE_B_SEED = 0x2545f491
const mixA = (h: number, t: number) => Math.imul(h ^ t, 0x01000193)
const mixB = (h: number, t: number) => {
  const m = Math.imul(h ^ t, 0x85ebca6b)
  return m ^ (m >>> 13)
}
const keyOf = (a: number, b: number) => (a >>> 0) * 0x200000 + (b >>> 11)
const floatScratch = new Float64Array(1)
const floatWords = new Int32Array(floatScratch.buffer)

/** Charge forced into a primary cell before it vents, as a fraction of its capacity. */
const PRIMARY_CHARGE_LIMIT = 0.03
/** Cells a pack can have in series (the inspector's slider range); per-cell state is laid out in blocks of this. */
const MAX_CELLS = 20

/** Operating point of one element after a step. */
export type Reading = {
  object: string
  element: number
  kind: Resolved["kind"]
  /** Through-current (collector current for a BJT), amps. */
  current: number
  /** Voltage across (Vce for a BJT), volts. */
  voltage: number
  /** Dissipated power, watts. */
  power: number
  /** Worst load relative to a rating, 0..∞; undefined when unrated. */
  load?: number
  /** Extra values: Vbe, Ib, region for BJTs; wiper etc. */
  extra?: Record<string, string>
  limits?: Resolved["limits"]
  /** An internal element (a transistor's collector resistance): solved, not shown. */
  hidden?: boolean
  /** RMS current and voltage and average power over the last few cycles; only in AC circuits. */
  rms?: { current: number; voltage: number; power: number }
  /** A battery's state of charge, 0..1 (over 1 when overcharged). */
  charge?: number
}

/** A BJT's saturation current and reverse beta (Ebers–Moll transport; the forward beta is the part's). */
const Q_IS = 1e-14
const Q_VCRIT = VT * Math.log(VT / (Math.SQRT2 * Q_IS))

/**
 * Highest exponent a diode's current is evaluated at: 80 keeps a runaway iterate finite, but a
 * junction with a tiny saturation current (a 4 V LED, a steep green die) only starts to conduct
 * near its critical voltage, which can lie past e^80 — so the cap sits at least 10 above it.
 */
function diodeExpCap(vcritOverNvt: number) {
  return Math.max(80, vcritOverNvt + 10)
}
const Q_BR = 3
const BJT_REGIONS = ["cut-off", "saturation", "reverse", "active"] as const
const MOS_REGIONS = ["off", "ohmic", "reverse", "saturation"] as const

export type PartReader = (key: string) => PartState

export { switchClosed }
/** What an MCU pad (object, model node) drives right now. */
/** `index` is the element's position in the netlist, for the reader to cache its lookup by. */
export type PinReader = (index: number, object: string, node: string) => GpioState
const NO_PINS: PinReader = () => null
/** GpioState encoded for the per-step array: 0 floating, 1 high, 2 low, 3 pull-up, 4 pull-down. */
const GPIO_CODE: Record<string, number> = { high: 1, low: 2, pullup: 3, pulldown: 4 }
const GPIO_VOLTS = 5

/**
 * What a probe across two nodes reads. Everything but `v` covers the last measuring window —
 * a few cycles — and every solver step in it counts, so an RMS is a real RMS and a peak is
 * the peak rather than whatever the display happened to sample.
 */
export type ProbeReading = {
  /** Instantaneous difference, volts. */
  v: number
  rms: number
  /** Mean over the window, i.e. the DC component. */
  avg: number
  /** Extremes over the window. */
  min: number
  max: number
}

/**
 * A run of oscilloscope samples: `count` buckets of `bucket` seconds starting at `start`,
 * each holding the trough and peak every probe saw in it, laid out [bucket][probe][min, max].
 * Peak detection per bucket rather than plain decimation, so a narrow spike is never missed.
 */
export type TraceChunk = {
  start: number
  bucket: number
  count: number
  data: Float32Array
  /** Simultaneous voltages at each bucket end, [bucket][probe]. Extrema can occur at different times. */
  samples?: Float32Array
}

/** What a battery's charge and drain rate (per second, negative when charging) amount to in the inspector. */
function batteryTimeLeft(lo: number, hi: number, rate: number, amps: number, rechargeable: boolean): string {
  // A primary cell being force-charged is not going anywhere; its self-discharge life is beside the point.
  if (amps < 0 && !rechargeable) return "—"
  if (lo <= 0) return rate < 0 && rechargeable ? `empty, full in ${formatDuration((1 - hi) / -rate)}` : "empty"
  if (rate > 0) return formatDuration(lo / rate)
  if (rate < 0) return rechargeable ? (hi >= 1 ? "full" : `full in ${formatDuration((1 - hi) / -rate)}`) : "—"
  return "—"
}

/** SPICE pn-junction voltage limiting: keeps Newton steps from overflowing the exponential. */
function pnjlim(vnew: number, vold: number, vt: number, vcrit: number) {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt
      return arg > 0 ? vold + vt * Math.log(arg) : vcrit
    }
    return vt * Math.log(vnew / vt)
  }
  return vnew
}

/**
 * Transient MNA solver with backward-Euler companions and Newton-Raphson for
 * diodes and BJTs. Small dense matrices, solved by LU with partial pivoting.
 *
 * The step runs thousands of times per second, so it allocates nothing: every per-element
 * quantity lives in a flat array indexed by the element's position in the netlist, and the
 * matrix is factorized in place. Readings are kept as numbers and only turned into objects
 * when something asks for them.
 */
export class Engine {
  readonly size: number
  time = 0
  converged = true
  /** Node voltages (size = nodes), persists between steps. */
  readonly v: Float64Array
  readonly net: Netlist
  /** Parts that broke during the last step; the caller drains this. */
  readonly failures: Failure[] = []
  /** True when any source has an AC component; RMS readings are then kept. */
  readonly ac: boolean
  /** A sine source: the inputs move every step, so no operating point is ever met again. */
  private readonly sine: boolean
  /** Running mean of the squared node voltages (AC only). */
  readonly v2: Float64Array

  private readonly A: Float64Array
  private readonly z: Float64Array
  private readonly x: Float64Array
  private readonly lu: SparseLU
  /** Newton iterate, reused between steps. */
  private readonly guess: Float64Array
  /** Closest solution seen while iterating, kept in case the iteration runs out of steps. */
  private readonly best: Float64Array
  private readonly anchor: Float64Array

  // --- per-element state, indexed by position in net.elements ---
  /** Capacitor voltage and current, inductor current and voltage after the last step. */
  private readonly capV: Float64Array
  private readonly capI: Float64Array
  private readonly indI: Float64Array
  private readonly indV: Float64Array
  /** Accumulated overload (seconds × excess ratio). */
  private readonly stress: Float64Array
  private readonly overstressed: Float64Array
  private overstressElements: Int32Array
  private readonly rRated: Float64Array
  /** Load against the heating rating each element last ran at, for the settled steps. */
  private readonly rRatio: Float64Array
  /** Last junction voltages used for limiting: [vd | vbe] and [vbc]. */
  private readonly jA: Float64Array
  private readonly jB: Float64Array
  /** Running means of i², v² and p (AC only). */
  private readonly msI: Float64Array
  private readonly msV: Float64Array
  private readonly msP: Float64Array
  private msPrimed = false
  /** Adaptive steps: how long the engine has stepped while its averages are not yet primed (`msPrimed`). */
  private primingFor = 0
  /** Adaptive steps: how long each element has been past a rating it breaks at at once, and until when (`instant`). */
  private readonly overFor: Float64Array
  private readonly overUntil: Float64Array
  /** The elements `instant` has seen past a rating; the settled path is not for a step one of them still is. */
  private readonly overList: number[] = []
  /** Adaptive steps: when each tripped fuse's resistance last took a step toward its hot branch (`ptcResistances`). */
  private readonly ptcAt: Float64Array
  /** Diode currents, instantaneous and as the eye sees them. */
  readonly diodeI: Float64Array
  readonly diodeAvg: Float64Array
  private readonly eyeStages: Float64Array
  private eyeDt = 0
  private eyeK = 0
  /** Scratch for `seeExact`: (h/τ)^m / m!, and each stage's distance from the current. */
  private readonly eyeCoef = new Float64Array(EYE_INNER_STAGES + 1)
  private readonly eyeDiff = new Float64Array(EYE_INNER_STAGES + 1)
  /** Battery: per cell (blocks of MAX_CELLS) the state of charge (0..1; below 0 exhausted, above 1 overcharged). */
  private readonly batSoc: Float64Array
  /** Battery: ohmic resistance in force and its 1 % step, pack open-circuit voltage, the two diffusion voltages, cell temperature (°C), charge throughput (A·s, for live cycle wear). */
  private readonly batR: Float64Array
  private readonly batStep: Int32Array
  private readonly batOcv: Float64Array
  private readonly batV1: Float64Array
  private readonly batV2: Float64Array
  private readonly batT: Float64Array
  private readonly batThru: Float64Array
  /**
   * Battery: the sliding window of load — per element, `BAT_AVG_BUCKETS` buckets of charge (A·s)
   * and of drain (soc) for the weakest cell, the bucket being filled and how much of it, and the
   * seconds the element has been solved for (the average covers the whole run until the window fills).
   */
  private readonly batWinI: Float64Array
  private readonly batWinRate: Float64Array
  private readonly batWinAt: Int32Array
  private readonly batWinFill: Float64Array
  private readonly batAge: Float64Array
  /** Battery: charge forced into a primary cell (A·s). */
  private readonly batCharged: Float64Array
  /** Probe node pairs, two entries each; either side may be GROUND. */
  private probeNodes = new Int32Array(0)
  /** Per probe, for the window being filled: sum, sum of squares, trough, peak. */
  private probeAcc = new Float64Array(0)
  /** The same, for the last window that finished; that is what a reading reports. */
  private probeLast = new Float64Array(0)
  private probeSeconds = 0
  private probeSamples = 0
  private probeLastSamples = 0
  /** Oscilloscope bucket length in seconds; 0 when nobody is watching. */
  private traceBucket = 0
  /** Per probe, the trough and peak of the bucket being filled. */
  private traceAcc = new Float64Array(0)
  private traceSeconds = 0
  /** Finished buckets since the last drain, and the time the first of them started. */
  private traceOut: number[] = []
  private traceSamples: number[] = []
  private traceStart = 0
  // Operating point of every element after the last step.
  private readonly rCurrent: Float64Array
  private readonly rVoltage: Float64Array
  private readonly rPower: Float64Array
  private readonly rLoad: Float64Array
  private readonly rVbe: Float64Array
  private readonly rIb: Float64Array
  private readonly rRegion: Uint8Array
  /** Regulators, and their regions as the step in progress began. */
  private readonly regulators: Int32Array
  private readonly rectifiers: Int32Array
  private readonly regionAtStart: Uint8Array
  /** Pad state of every GPIO element for the step in progress, and the volts when it sources a voltage. */
  private readonly gpioState: Uint8Array
  /** While the open gap of a switch element carries an arc: 1 struck with a positive voltage a→b, 2 negative. */
  private readonly arc: Uint8Array
  /** Node voltages before the step, and at the instant a gap struck during it (for the probes and the ratings). */
  private readonly prevV: Float64Array
  private readonly strikeV: Float64Array
  private struck = false
  /** Resistance in force for each element: the model's value, or what the pin reader said for a live R. */
  private readonly ohms: Float64Array
  private readonly gpioVolts: Float64Array
  private readonly ctl: Uint8Array
  /** Resettable fuses: their heat (1 trips them) and whether they are tripped. */
  private readonly ptcElements: Int32Array
  private readonly ptcHeat: Float64Array
  private readonly ptcTripped: Uint8Array
  /** Set on the step a fuse trips: its jump in resistance stands for one step before the power balance takes over. */
  private readonly ptcFresh: Uint8Array
  /** Regulators with thermal shutdown: junction temperature (°C) and whether it has shut them down. */
  private readonly hotRegulators: Int32Array
  private readonly regTj: Float64Array
  private readonly regHot: Uint8Array
  private readonly ctlT: Float64Array
  private readonly subV: Float64Array
  private readonly timers: Int32Array
  /** Op amps, the output target each one's last committed span left it at, and its output stage's region. */
  private readonly opamps: Int32Array
  private readonly oaV: Float64Array
  private readonly oaOut: Uint8Array
  /** The whole step in progress: an op amp's loop is judged by what it does over a step, whatever span is being solved. */
  private stepDt = 0
  private readonly burst: Uint8Array
  private readonly burstSeen: Uint8Array
  private readonly capped: Uint8Array
  private readonly scaledPads: Int32Array
  private readonly padSteps: Int32Array
  private readonly branchOut = new Float64Array(2)
  private readonly marginsStart = new Float64Array(TMR_MARGINS)
  private readonly marginsEnd = new Float64Array(TMR_MARGINS)
  private readonly marginsAt = new Float64Array(TMR_MARGINS)
  private eventTimer = -1
  private eventMargin = -1
  private eventFraction = 0
  private eventFrom = 0
  private eventTo = 0
  private eventful = false
  private theta = THETA
  private subSpan = 0
  private subBackward = false
  private switchedAt = 0
  private readonly arcStart: Uint8Array
  private readonly capacitors: Int32Array
  onTimer?: (object: string, high: boolean, time: number) => void
  /** Adaptive steps a latch switches in are taken in parts: called at the end of each but the last (`stepTail`), what flows at that instant in `terminalSlots`. */
  onPart?: (span: number) => void
  /** How long the last part of the last step was: the step itself, unless a latch switched in it. */
  stepTail = 0
  /** The last step, or the part of it just taken (`onPart`), began with a jump: a change it took, or a latch's switch. */
  jumped = false
  /** A latch switched at the very end of a step: what it does begins the next. */
  private latchLeft = false
  /** A voltage past a rating counts however short it was, not only once it has lasted a fixed step (`instant`): on the graph nothing breaks, and the peak a coil throws for a microsecond is worth knowing. */
  peaksCount = false

  /** Current leaving the net into an element, per terminal node key. */
  private readonly termCurrent: Float64Array
  private readonly termIndex: Map<string, number>
  private readonly termKeys: string[]
  /** Terminal slots of each element, in the order of its `keys`. */
  private readonly termOf: Int32Array
  private readonly termAt: Int32Array

  /** Element index by id, for carrying state over to a rebuilt engine. */
  private readonly indexOf: Map<string, number>
  /** No diodes or transistors: one solve per step, and the matrix never changes. */
  private readonly linear: boolean
  /** Every switch's part key, built once: the reader is called per element per step. */
  private readonly partKeys: string[]
  /** Indices of the elements read from pads each step: GPIO drivers and live resistors. */
  private readonly padElements: Int32Array
  /** Elements whose exact value the switch mask does not carry: live resistors, DAC-driven pads and pulse sources. */
  private readonly liveElements: Int32Array
  /** No capacitor, inductor or battery: the operating point is a function of the inputs alone. */
  private readonly stateless: boolean
  /** The span the solve in progress is for (a pulse source's level is the one at its end). */
  private solveDt = 0
  /** Where the step in progress ends: the switch mask carries the pulse sources' levels there. */
  private stepEnd = 0
  private readonly pulseElements: Int32Array
  /** Diodes that are lights (their eye average moves every step) and, after each full update, the parts under load or still hot. */
  private readonly diodeElements: Int32Array
  private loadedElements: number[] = []
  private readonly strikeElements: Int32Array
  private readonly limitsOf: (Resolved["limits"] | undefined)[]
  private readonly isDiode: Uint8Array
  private readonly heatDt: Float64Array
  private readonly heatShare: Float64Array
  private readonly junctionElements: Int32Array
  private readonly nonlinearElements: Int32Array
  private readonly maskElements: Int32Array
  private readonly maskPads: Int32Array
  private padMaskA = 0
  private padMaskB = 0
  private padRestA = 0
  private padRestB = 0
  private padMaskStale = true
  /** RMS averaging time constant, seconds. */
  private readonly tau: number
  /** Switch/pad hash of the current step, and how many steps in a row ended at a fixed point. */
  private stepMask = 0
  private settledRun = 0
  /** Solve every step in full, though nothing changed: slower, and what the skipped steps are measured against. */
  solveEveryStep = false
  /**
   * Leaf nodes: only resistors, capacitors and pads on them, every other end on ground or a node
   * that is not a leaf (a pad into an LCD's input with its pull-up and the pin's capacitance).
   * In a settled circuit a pad toggling there changes nothing but the leaf and the small current
   * its rails carry: the leaf is solved in closed form, the rails left as they are within
   * `LEAF_DV` (`takeLeaves`). False solves every toggle in full.
   */
  leafPath = true
  /**
   * Settled with capacitors still easing off by under `SETTLED_TAIL` (`tailUnder`). False holds
   * a circuit to the strict rule: every node within `SETTLED_DV`, every capacitor under `SETTLED_DRIFT`.
   */
  tailPath = true
  /** The circuit with its capacitors open, as of factorization `tailAt`, for `tailUnder`. */
  private tailA: Float64Array | null = null
  private tailLu: SparseLU | null = null
  private tailRhs: Float64Array | null = null
  private tailOut: Float64Array | null = null
  private tailAt = -1
  private tailValid = false
  /** Adaptive steps: the open circuit's factorization per switch and pad state, with the diagonal it had (`cachedTail`). */
  private readonly tailCache = new Map<number, { lu: SparseLU; diag: Float64Array; valid: boolean }>()
  private tailDiag = new Float64Array(0)
  /** Per node, the elements on it when it is a leaf; per pad element, its leaf node or -1. */
  private readonly leafElements: (Int32Array | null)[]
  private readonly leafOf: Int32Array
  /** Leaf nodes whose pads changed this step, and each changed pad's state before it. */
  private readonly leafDirty: number[] = []
  private readonly leafMarked: Uint8Array
  private readonly leafWas: Uint8Array
  private readonly leafWasVolts: Float64Array
  /** Rail current changes taken without a solve since the last one, per node (A); scratch for a step's. */
  private readonly leafDrift: Float64Array
  private readonly leafDelta: Float64Array
  /** A node's resistance to ground through the circuit, as of factorization `railAt`. */
  private readonly railOhms: Float64Array
  private readonly railAt: Int32Array
  /** Settled apart from its leaves since it last settled outright: what leaves do since then is all that moves. */
  private leafSettled = false
  /** The switch/pad hash without the pads on leaves. */
  private restMask = 0
  private stepRest = 0
  /** The switch mask's share that is not pads (switches, pulse levels, latches, live resistors…), and the step before's. */
  private elemMask = 0
  private stepElem = 0
  private readonly drifting: boolean
  /** The `dt` and switch states `lu` was factorized for; a change invalidates it. */
  private luDt = 0
  private luTheta = THETA
  private luSwitches = 0
  private luStiff = 0
  private luValid = false

  // --- adaptive timing (`setPrecision`); all of it idle while the bench steps at a fixed DT ---
  /** The tolerances the step control holds each step to; null: the caller's steps, as given. */
  private precision: Precision | null = null
  /** The step the error estimate allows next (s); Infinity while nothing stored is moving. */
  private proposedDt = Infinity
  /** The step under way starts at a discontinuity: backward Euler throughout, no history across it. */
  private breakStep = false
  private lastBreak = false
  /** Per element: integrated by backward Euler this step (a capacitor quicker than the precision resolves or than the step can take without ringing). */
  private readonly stiff: Uint8Array
  /** Hash of `stiff`, so a factorization is only reused for the same choice. */
  private stiffKey = 0
  /** Per capacitor: its time constant against what its nodes see on the last matrix (s). */
  private readonly tauOf: Float64Array
  /** Companion conductance each capacitor was last stamped with (S). */
  private readonly capG: Float64Array
  /** Capacitor currents and inductor voltages as the step began, for its error estimate. */
  private readonly capI0: Float64Array
  private readonly indV0: Float64Array
  /** First difference of each capacitor's current (inductor's voltage) over the last step, and that step's length; 0: no history. */
  private readonly slope1: Float64Array
  private lteDt = 0
  /** Per element: by how much its current's (a coil's voltage's) last change differs from the one before, and for how many steps in a row that has flipped (`RING_TURNS`). */
  private readonly bend: Float64Array
  private readonly turns: Uint8Array
  /** In the last adaptive step the capacitors' currents changed no less by the trapezoid than by backward Euler (`stepStraight`). */
  private trapezoidal = false
  /** The trapezoid rings, so the next step is backward Euler for every element; `calming` during that step. */
  private ringing = false
  private calming = false
  /** Scratch of `refreshTaus`, per element: a capacitor's current or a coil's voltage, 0 at rest. */
  private readonly rateOf: Float64Array
  /** Per element: the time constant `refreshTaus` read off the step before, and the factorization it read it with (null: none). */
  private readonly tauWas: Float64Array
  private tauLu: SparseLU | null = null
  private readonly reactive: Int32Array
  private readonly inductors: Int32Array
  /** Both: what stores something. */
  private readonly stores: readonly Int32Array[]
  /** Each pulse source's timing, for its edges as breakpoints. */
  private readonly pulseTimings: PulseTiming[]
  /** Probes' values at the end of the last step, for the readings and the trace between steps (adaptive). */
  private probeEnd = new Float64Array(0)
  private probeLastSeconds = 0
  /** What changed as the step began: the nodes of the pads (and live resistors) that did, or something not local to a node. */
  private readonly breakNodes: number[] = []
  private breakGlobal = false
  /** Per node, the capacitors near it (`nearCaps`), built as asked; and the elements on each node. */
  private readonly nearCapsOf = new Map<number, Int32Array>()
  private nodeElements: number[][] | null = null

  constructor(net: Netlist) {
    this.net = net
    const n = net.nodes
    const m = net.elements.length
    this.size = n + net.sources
    this.v = new Float64Array(n)
    this.v2 = new Float64Array(n)
    this.guess = new Float64Array(n)
    this.best = new Float64Array(this.size)
    this.anchor = new Float64Array(n)
    this.A = new Float64Array(this.size * this.size)
    this.z = new Float64Array(this.size)
    this.x = new Float64Array(this.size)
    this.lu = new SparseLU(this.size)
    this.reserveSwitchedCells()

    let minFreq = Infinity
    let linear = true
    let sine = false
    for (const el of net.elements) {
      if (el.kind === "V" && el.amplitude > 0 && el.shape !== "pulse") sine = true
      if (el.kind === "V" && el.amplitude > 0 && el.frequency < minFreq) minFreq = el.frequency
      if (el.kind === "D" || el.kind === "Q" || el.kind === "M" || el.kind === "REG" || el.kind === "CHG" || el.kind === "PROT" || el.kind === "BOOST" || el.kind === "TMR" || el.kind === "OPAMP") linear = false
    }
    this.ac = minFreq < Infinity
    this.sine = sine
    this.tau = this.ac ? Math.max(RMS_MIN_TAU, RMS_PERIODS / minFreq) : 0
    this.linear = linear
    this.partKeys = net.elements.map((el) => (el.kind === "SW" ? partKey(el.object, el.part) : ""))
    this.padElements = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "GPIO" || (el.kind === "R" && el.live) ? [i] : [])))
    this.diodeElements = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "D" && el.part ? [i] : [])))
    this.overstressElements = Int32Array.from(net.elements.flatMap((el, i) => (el.limits?.overstress ? [i] : [])))
    this.limitsOf = net.elements.map((el) => el.limits)
    this.isDiode = Uint8Array.from(net.elements, (el) => (el.kind === "D" ? 1 : 0))
    this.heatDt = new Float64Array(net.elements.length)
    this.heatShare = new Float64Array(net.elements.length)
    this.junctionElements = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "D" || el.kind === "Q" || el.kind === "TMR" ? [i] : [])))
    this.nonlinearElements = Int32Array.from(net.elements.flatMap((el, i) => (NONLINEAR_KINDS.has(el.kind) ? [i] : [])))
    this.strikeElements = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "SW" && el.strike !== Infinity ? [i] : [])))
    this.pulseElements = Int32Array.from(net.elements.flatMap((el, i) => (isPulse(el) ? [i] : [])))
    this.maskElements = Int32Array.from(net.elements.flatMap((el, i) => (switchesMask(el) && el.kind !== "GPIO" ? [i] : [])))
    this.maskPads = Int32Array.from(net.elements.flatMap((el, i) => (switchesMask(el) && el.kind === "GPIO" ? [i] : [])))
    this.liveElements = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "GPIO" || (el.kind === "R" && el.live) || (el.kind === "V" && el.amplitude > 0) ? [i] : [])))
    this.stateless = !net.elements.some((el) => el.kind === "C" || el.kind === "L" || el.kind === "BAT" || el.kind === "CHG" || el.kind === "PROT" || el.kind === "TMR" || el.kind === "OPAMP")
    this.drifting = net.elements.some((el) => el.kind === "BAT" || el.kind === "CHG" || el.kind === "PROT")
    this.leafElements = findLeaves(net)
    this.leafOf = Int32Array.from(net.elements, (el) => (el.kind === "GPIO" && el.node !== GROUND && this.leafElements[el.node] ? el.node : -1))
    this.leafMarked = new Uint8Array(n)
    this.leafWas = new Uint8Array(net.elements.length).fill(LEAF_UNMARKED)
    this.leafOldCurrent = new Float64Array(net.elements.length)
    this.leafNext = new Float64Array(n)
    this.leafBefore = new Float64Array(n)
    this.leafWasVolts = new Float64Array(net.elements.length)
    this.leafDrift = new Float64Array(n)
    this.leafDelta = new Float64Array(n)
    this.railOhms = new Float64Array(n)
    this.railAt = new Int32Array(n).fill(-1)

    this.capV = new Float64Array(m)
    this.capI = new Float64Array(m)
    this.indI = new Float64Array(m)
    this.indV = new Float64Array(m)
    this.stress = new Float64Array(m)
    this.overstressed = new Float64Array(m)
    this.rRated = new Float64Array(m)
    this.rRatio = new Float64Array(m)
    this.jA = new Float64Array(m)
    this.jB = new Float64Array(m)
    this.msI = new Float64Array(m)
    this.msV = new Float64Array(m)
    this.msP = new Float64Array(m)
    this.diodeI = new Float64Array(m)
    this.diodeAvg = new Float64Array(m)
    this.eyeStages = new Float64Array(m * EYE_INNER_STAGES)
    this.rCurrent = new Float64Array(m)
    this.rVoltage = new Float64Array(m)
    this.rPower = new Float64Array(m)
    // −1 is "unrated"; a step that never settled leaves the previous load in place.
    this.rLoad = new Float64Array(m).fill(-1)
    this.rVbe = new Float64Array(m)
    this.rIb = new Float64Array(m)
    this.rRegion = new Uint8Array(m)
    this.regulators = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "REG" ? [i] : [])))
    this.rectifiers = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "D" && !el.zener ? [i] : [])))
    this.regionAtStart = new Uint8Array(m)
    this.gpioState = new Uint8Array(m)
    this.arc = new Uint8Array(m)
    this.prevV = new Float64Array(n)
    this.strikeV = new Float64Array(n)
    this.gpioVolts = new Float64Array(m)
    this.ctl = new Uint8Array(m)
    this.ptcElements = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "R" && el.ptc ? [i] : [])))
    this.ptcHeat = new Float64Array(m)
    this.ptcTripped = new Uint8Array(m)
    this.ptcFresh = new Uint8Array(m)
    this.hotRegulators = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "REG" && el.thermal ? [i] : [])))
    this.regTj = new Float64Array(m).fill(AMBIENT)
    this.regHot = new Uint8Array(m)
    this.ctlT = new Float64Array(m * 3)
    this.subV = new Float64Array(n)
    this.timers = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "TMR" ? [i] : [])))
    this.opamps = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "OPAMP" ? [i] : [])))
    this.oaV = new Float64Array(m)
    this.oaOut = new Uint8Array(m)
    this.burst = new Uint8Array(m)
    this.burstSeen = new Uint8Array(m)
    this.capped = new Uint8Array(m)
    this.scaledPads = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "GPIO" && el.ohms > 0 && el.ohmsAt > 0 && el.vddNet !== undefined ? [i] : [])))
    this.padSteps = new Int32Array(m)
    this.arcStart = new Uint8Array(m)
    this.capacitors = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "C" && !el.euler ? [i] : [])))
    this.reactive = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "C" ? [i] : [])))
    this.inductors = Int32Array.from(net.elements.flatMap((el, i) => (el.kind === "L" ? [i] : [])))
    this.stores = [this.reactive, this.inductors]
    this.pulseTimings = Array.from(this.pulseElements, (i) => pulseTiming(net.elements[i] as Extract<Resolved, { kind: "V" }>))
    this.stiff = new Uint8Array(m)
    this.overFor = new Float64Array(m)
    this.overUntil = new Float64Array(m).fill(-Infinity)
    this.ptcAt = new Float64Array(m)
    this.tauOf = new Float64Array(m).fill(Infinity)
    this.capG = new Float64Array(m)
    this.capI0 = new Float64Array(m)
    this.indV0 = new Float64Array(m)
    this.slope1 = new Float64Array(m)
    this.bend = new Float64Array(m)
    this.turns = new Uint8Array(m)
    this.rateOf = new Float64Array(m)
    this.tauWas = new Float64Array(m)
    for (const i of this.timers) this.ctlT.fill(NaN, i * 3, i * 3 + 3)
    this.ohms = new Float64Array(m)
    this.batSoc = new Float64Array(m * MAX_CELLS)
    this.batR = new Float64Array(m)
    this.batStep = new Int32Array(m)
    this.batOcv = new Float64Array(m)
    this.batV1 = new Float64Array(m)
    this.batV2 = new Float64Array(m)
    this.batT = new Float64Array(m)
    this.batThru = new Float64Array(m)
    this.batWinI = new Float64Array(m * BAT_AVG_BUCKETS)
    this.batWinRate = new Float64Array(m * BAT_AVG_BUCKETS)
    this.batWinAt = new Int32Array(m)
    this.batWinFill = new Float64Array(m)
    this.batCharged = new Float64Array(m)
    this.batAge = new Float64Array(m)
    for (let i = 0; i < m; i++) {
      const el = net.elements[i]
      if (el.kind === "R") this.ohms[i] = el.value
      else if (el.kind === "GPIO") this.ohms[i] = el.ohms || R_GPIO
      else if (el.kind === "BAT") {
        for (let k = 0; k < el.cells; k++) this.batSoc[i * MAX_CELLS + k] = el.soc0
        this.batT[i] = el.temp
        this.batteryState(i)
      }
    }

    this.indexOf = new Map(net.elements.map((el, i) => [el.id, i]))
    // Terminal keys are interned once; the step then accumulates into dense slots.
    this.termIndex = new Map()
    this.termKeys = []
    this.termOf = new Int32Array(m * TERM_SLOTS).fill(-1)
    this.termAt = new Int32Array(m)
    net.elements.forEach((el, i) => {
      this.termAt[i] = el.keys.length
      el.keys.forEach((key, k) => {
        let slot = this.termIndex.get(key)
        if (slot === undefined) {
          slot = this.termKeys.length
          this.termIndex.set(key, slot)
          this.termKeys.push(key)
        }
        this.termOf[i * TERM_SLOTS + k] = slot
      })
    })
    this.termCurrent = new Float64Array(this.termKeys.length)
  }

  /** Carry capacitor voltages, inductor currents and wear over from a previous engine. */
  adopt(prev: Engine) {
    for (const [id, from] of prev.indexOf) {
      const to = this.indexOf.get(id)
      if (to === undefined) continue
      this.capV[to] = prev.capV[from]
      this.capI[to] = prev.capI[from]
      this.indI[to] = prev.indI[from]
      this.indV[to] = prev.indV[from]
      this.stress[to] = prev.stress[from]
      this.overstressed[to] = prev.overstressed[from]
      this.rRatio[to] = prev.rRatio[from]
      this.msI[to] = prev.msI[from]
      this.msV[to] = prev.msV[from]
      this.msP[to] = prev.msP[from]
      this.diodeAvg[to] = prev.diodeAvg[from]
      this.eyeStages.set(prev.eyeStages.subarray(from * EYE_INNER_STAGES, (from + 1) * EYE_INNER_STAGES), to * EYE_INNER_STAGES)
      this.arc[to] = prev.arc[from]
      this.ctl[to] = prev.ctl[from]
      // A first guess for adaptive steps until this circuit's own matrix says otherwise.
      this.tauOf[to] = prev.tauOf[from]
      this.oaV[to] = prev.oaV[from]
      this.oaOut[to] = prev.oaOut[from]
      for (let k = 0; k < 3; k++) this.ctlT[to * 3 + k] = prev.ctlT[from * 3 + k]
      // A battery keeps draining across an edit — unless the edit was to the battery itself.
      // Its temperature, wear and mismatch may change under it: the charge stays, the cell
      // temperature relaxes to the new air from where it was.
      const el = this.net.elements[to]
      const was = prev.net.elements[from]
      if (el.kind === "BAT" && was.kind === "BAT" && el.chem === was.chem && el.capacity === was.capacity && el.soc0 === was.soc0 && el.cells === was.cells) {
        for (let k = 0; k < MAX_CELLS; k++) this.batSoc[to * MAX_CELLS + k] = prev.batSoc[from * MAX_CELLS + k]
        this.batV1[to] = prev.batV1[from]
        this.batV2[to] = prev.batV2[from]
        this.batT[to] = prev.batT[from]
        this.batThru[to] = prev.batThru[from]
        for (let k = 0; k < BAT_AVG_BUCKETS; k++) {
          this.batWinI[to * BAT_AVG_BUCKETS + k] = prev.batWinI[from * BAT_AVG_BUCKETS + k]
          this.batWinRate[to * BAT_AVG_BUCKETS + k] = prev.batWinRate[from * BAT_AVG_BUCKETS + k]
        }
        this.batWinAt[to] = prev.batWinAt[from]
        this.batWinFill[to] = prev.batWinFill[from]
        this.batCharged[to] = prev.batCharged[from]
        this.batAge[to] = prev.batAge[from]
        this.batteryState(to)
      }
    }
    this.msPrimed = prev.msPrimed
    // Node voltages carry over by pin (nets get renumbered): the next step starts from the
    // old solution, and an MCU does not see its supply at zero for a step after an edit.
    // Node averages are not carried; they re-prime from the next solution.
    for (const nets of ["pinNet", "nodeNet"] as const) {
      for (const [key, to] of this.net[nets]) {
        const from = prev.net[nets].get(key)
        if (from !== undefined && to !== GROUND && from !== GROUND) this.v[to] = prev.v[from]
      }
    }
    this.time = prev.time
    this.setTrace(prev.traceBucket)
  }

  /**
   * Carry the probe statistics and the oscilloscope buckets over from a previous engine,
   * once the probes are pointed at the new nets. A rebuild happens on every edit and on every
   * failure, and the bucket being filled at that moment is the one with the spike that did
   * the damage: dropping it would leave the scope showing nothing where the part died.
   */
  adoptProbes(prev: Engine) {
    if (prev.probeNodes.length !== this.probeNodes.length) return
    this.probeAcc.set(prev.probeAcc)
    this.probeLast.set(prev.probeLast)
    this.probeEnd.set(prev.probeEnd)
    this.probeSeconds = prev.probeSeconds
    this.probeSamples = prev.probeSamples
    this.probeLastSamples = prev.probeLastSamples
    this.probeLastSeconds = prev.probeLastSeconds
    if (prev.traceBucket !== this.traceBucket || this.traceBucket === 0) return
    this.traceAcc.set(prev.traceAcc)
    this.traceSeconds = prev.traceSeconds
    this.traceOut = prev.traceOut
    this.traceSamples = prev.traceSamples
    this.traceStart = prev.traceStart
  }

  /** Relative size of cell `k` in a pack with a capacity spread: evenly from 1 − spread to 1 + spread. */
  private cellSize(el: Extract<Resolved, { kind: "BAT" }>, k: number) {
    return el.cells > 1 ? 1 + el.spread * ((2 * k) / (el.cells - 1) - 1) : 1
  }

  /** Full cycles a battery has seen: the ones it was placed with plus what has flowed through it since. */
  private cellCycles(el: Extract<Resolved, { kind: "BAT" }>, i: number) {
    return el.cycles + this.batThru[i] / (2 * el.capacity * 3600)
  }

  /** Usable capacity of cell `k` right now, Ah: nameplate × size × temperature × wear. */
  private cellCapacity(el: Extract<Resolved, { kind: "BAT" }>, i: number, k: number) {
    return el.capacity * this.cellSize(el, k) * capacityAtTemp(el.chem, this.batT[i]) * capacityAfterAge(el.chem, this.cellCycles(el, i), el.years)
  }

  /**
   * The pack's open-circuit voltage and ohmic resistance at its cells' states of charge,
   * temperature and wear. The resistance is stepped in 1 % increments so a linear circuit
   * keeps its factorization between steps.
   */
  private batteryState(i: number) {
    const el = this.net.elements[i]
    if (el.kind !== "BAT") return
    const chem = el.chem
    const rScale = (resistanceAtTemp(chem, this.batT[i]) * resistanceAfterAge(chem, this.cellCycles(el, i), el.years)) / el.cells
    let ocv = 0
    let r = 0
    for (let k = 0; k < el.cells; k++) {
      const soc = this.batSoc[i * MAX_CELLS + k]
      ocv += cellOcv(chem, soc)
      // A smaller cell has proportionally more resistance.
      r += packResistance(chem, (el.rFull * rScale) / this.cellSize(el, k), soc)
    }
    this.batOcv[i] = ocv
    const step = Math.round(Math.log(r / el.rFull) / BAT_R_STEP)
    if (step === this.batStep[i] && this.batR[i] > 0) return
    this.batStep[i] = step
    this.batR[i] = el.rFull * Math.exp(step * BAT_R_STEP)
  }

  /**
   * A battery's load (A) and the weakest cell's drain rate (per second) averaged over the
   * sliding window — or over just the newest part of it when the load has been steady there
   * for at least a second and different before: a switch closed two seconds ago reads the new
   * load now, not a fading mix of before and after. A pulsed load (an MCU waking every second)
   * is never steady bucket to bucket, so it keeps the whole window.
   */
  private batteryAverage(i: number): [amps: number, rate: number] {
    const base = i * BAT_AVG_BUCKETS
    const complete = Math.min(BAT_AVG_BUCKETS - 1, Math.floor(this.batAge[i] / BAT_AVG_BUCKET))
    const fill = this.batWinFill[i]
    // Newest first: the partial bucket (when it has enough in it to mean something), then the complete ones.
    let q = 0
    let d = 0
    let span = 0
    let steady = true
    let steadySpan = 0
    let steadyQ = 0
    let steadyD = 0
    let ref = NaN
    let n = 0
    const take = (charge: number, drain: number, seconds: number) => {
      q += charge
      d += drain
      span += seconds
      if (steady) {
        const level = charge / seconds
        if (Number.isNaN(ref)) ref = level
        else if (Math.abs(level - ref) > 0.2 * Math.max(Math.abs(ref), Math.abs(level), BAT_LEAK)) steady = false
        if (steady) {
          steadySpan += seconds
          steadyQ += charge
          steadyD += drain
          n++
        }
      }
    }
    const at = this.batWinAt[i]
    if (fill >= 0.2 * BAT_AVG_BUCKET) take(this.batWinI[base + at], this.batWinRate[base + at], fill)
    for (let k = 1; k <= complete; k++) {
      const slot = base + ((at - k + BAT_AVG_BUCKETS) % BAT_AVG_BUCKETS)
      take(this.batWinI[slot], this.batWinRate[slot], BAT_AVG_BUCKET)
    }
    if (span <= 0) return [0, 0]
    if (!steady && steadySpan >= 1 && n > 1) return [steadyQ / steadySpan, steadyD / steadySpan]
    return [q / span, d / span]
  }

  /** State of charge of a pack's weakest and strongest cell. */
  private batteryCells(el: Extract<Resolved, { kind: "BAT" }>, i: number): [min: number, max: number] {
    let lo = Infinity
    let hi = -Infinity
    for (let k = 0; k < el.cells; k++) {
      const soc = this.batSoc[i * MAX_CELLS + k]
      if (soc < lo) lo = soc
      if (soc > hi) hi = soc
    }
    return [lo, hi]
  }

  /** Terminal voltage of a source at time `t`. */
  private sourceVoltage(el: Extract<Resolved, { kind: "V" }>, t: number) {
    if (el.amplitude <= 0) return el.value
    if (el.shape === "pulse") return pulseHigh(t, el) ? el.value + el.amplitude : el.value
    return el.value + el.amplitude * Math.sin(2 * Math.PI * el.frequency * t + el.phase)
  }

  /**
   * A source over the span starting now: its value at the span's end, as an implicit step takes
   * it — but a pulse source's level, with adaptive steps, from inside the span: such a step ends
   * on the edge, and the level at that instant is already the next one.
   */
  private sourceOver(el: Extract<Resolved, { kind: "V" }>, span: number) {
    return this.sourceVoltage(el, this.precision && el.shape === "pulse" ? this.time + span / 2 : this.time + span)
  }

  /**
   * Shichman–Hodges drain current and its derivatives at (vgs, vds), both already mirrored
   * for a PMOS and with vds ≥ 0: the channel is symmetric, so a negative vds is handled by
   * the caller swapping drain and source.
   */
  private mosfet(el: Extract<Resolved, { kind: "M" }>, vgs: number, vds: number): [id: number, gm: number, gds: number, region: number] {
    const vov = vgs - el.vth
    if (vov <= 0) return [0, 0, 0, 0]
    const clm = 1 + el.lambda * vds
    if (vds < vov) {
      const shape = 2 * vov * vds - vds * vds
      return [el.k * shape * clm, 2 * el.k * vds * clm, 2 * el.k * (vov - vds) * clm + el.k * shape * el.lambda, 1]
    }
    return [el.k * vov * vov * clm, 2 * el.k * vov * clm, el.k * vov * vov * el.lambda, 3]
  }

  /** Exponential moving average step with the RMS time constant. */
  private ema(prev: number, value: number, dt: number) {
    return prev + (value - prev) * Math.min(1, dt / this.tau)
  }

  // --- matrix helpers; methods rather than closures, so a step allocates nothing ---

  /** Conductance between two nodes. */
  private addG(a: number, b: number, val: number) {
    const { A } = this
    if (a !== GROUND) A[this.cell(a, a)] += val
    if (b !== GROUND) A[this.cell(b, b)] += val
    if (a !== GROUND && b !== GROUND) {
      A[this.cell(a, b)] -= val
      A[this.cell(b, a)] -= val
    }
  }

  private reserveSwitchedCells() {
    for (const el of this.net.elements) {
      if (el.kind === "SW") this.addG(el.a, el.b, 0)
      else if (el.kind === "GPIO") {
        if (el.vddNet !== undefined) this.addG(el.node, el.vddNet, 0)
        this.addG(el.node, el.gndNet ?? GROUND, 0)
      }
    }
  }

  /** Current source of `i` amps flowing from a to b. */
  private addI(a: number, b: number, i: number) {
    const { z } = this
    if (a !== GROUND) z[a] -= i
    if (b !== GROUND) z[b] += i
  }

  /** One term of a linearized terminal current: g·(V[p] − V[q]) leaving node `at`. */
  private addTerm(at: number, p: number, q: number, gk: number) {
    const { A } = this
    if (at === GROUND) return
    if (p !== GROUND) A[this.cell(at, p)] += gk
    if (q !== GROUND) A[this.cell(at, q)] -= gk
  }

  private vol(i: number, from: Float64Array) {
    return i === GROUND ? 0 : from[i]
  }

  /**
   * Stamp everything whose contribution to `A` does not depend on the solution. `withZ` also
   * fills the right-hand side; a reused factorization needs the right-hand side alone.
   */
  private stampLinear(dt: number, parts: PartReader, withA: boolean, withZ: boolean) {
    const { A, z } = this
    const n = this.net.nodes
    if (withA) for (let i = 0; i < n; i++) A[this.cell(i, i)] += GMIN
    const elements = this.net.elements
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      switch (el.kind) {
        case "R":
          if (withA) this.addG(el.a, el.b, 1 / this.ohms[i])
          break
        // θ-method companions: i = C/(θ dt) · (v − v₀) − (1−θ)/θ · i₀ for a capacitor,
        // i = i₀ + dt/L · (θ v + (1−θ) v₀) for an inductor.
        case "C": {
          const theta = (this.precision ? this.stiff[i] : el.euler) ? 1 : this.capTheta
          const geq = el.value / (theta * dt)
          if (withA) {
            this.addG(el.a, el.b, geq)
            this.capG[i] = geq
          }
          if (withZ) this.addI(el.a, el.b, -geq * this.capV[i] - ((1 - theta) / theta) * this.capI[i])
          break
        }
        case "L": {
          const theta = this.stiff[i] ? 1 : this.capTheta
          if (withA) {
            const geq = (theta * dt) / el.value
            this.addG(el.a, el.b, geq)
            this.capG[i] = geq
          }
          if (withZ) this.addI(el.a, el.b, this.indI[i] + (((1 - theta) * dt) / el.value) * this.indV[i])
          break
        }
        case "V": {
          const r = n + el.index
          if (withA) {
            if (el.plus !== GROUND) {
              A[this.cell(el.plus, r)] += 1
              A[this.cell(r, el.plus)] += 1
            }
            if (el.minus !== GROUND) {
              A[this.cell(el.minus, r)] -= 1
              A[this.cell(r, el.minus)] -= 1
            }
          }
          if (withZ) z[r] = this.sourceOver(el, dt)
          break
        }
        case "BAT": {
          // Thevenin cell: V(plus) − V(minus) = OCV + R·x[r], x[r] being the current entering
          // at plus (negative while the battery delivers). Row r carries −R on its own unknown.
          const r = n + el.index
          if (withA) {
            if (el.plus !== GROUND) {
              A[this.cell(el.plus, r)] += 1
              A[this.cell(r, el.plus)] += 1
            }
            if (el.minus !== GROUND) {
              A[this.cell(el.minus, r)] -= 1
              A[this.cell(r, el.minus)] -= 1
            }
            A[this.cell(r, r)] -= this.batR[i]
          }
          // The diffusion voltages sit in series with the open-circuit voltage.
          if (withZ) z[r] = this.batOcv[i] - this.batV1[i] - this.batV2[i]
          break
        }
        case "XFMR": {
          // Unknown x[r] is the current entering the secondary at s1. Row r: V(s1) − V(s2) − n·(V(p1) − V(p2)) = 0;
          // the primary draws −n·x[r] at p1 so the power balances.
          if (!withA) break
          const r = n + el.index
          const couple = (node: number, val: number) => {
            if (node === GROUND) return
            A[this.cell(node, r)] += val
            A[this.cell(r, node)] += val
          }
          couple(el.s1, 1)
          couple(el.s2, -1)
          couple(el.p1, -el.ratio)
          couple(el.p2, el.ratio)
          break
        }
        case "SW": {
          if (switchClosed(el.closed, parts(this.partKeys[i]))) {
            if (withA) this.addG(el.a, el.b, 1 / el.ron)
          } else if (this.arc[i]) {
            // i = (v − pol·V_ARC) / R_ARC: a conductance and the Norton current of the arc drop.
            if (withA) this.addG(el.a, el.b, 1 / R_ARC)
            if (withZ) this.addI(el.b, el.a, ((this.arc[i] === 1 ? 1 : -1) * V_ARC) / R_ARC)
          }
          break
        }
        case "GPIO": {
          // Driver: 25 Ω to VDD or ground. Pull: 40 kΩ to VDD or ground. Floating: nothing.
          // With a rail node the high side is a conductance to that rail, so the pad follows it.
          const st = this.gpioState[i]
          if (st === 0) break
          if (st === GPIO_VOLTS) {
            // A sourced voltage: R_DAC to ground plus the current that sets the level.
            if (withA) this.addG(el.node, GROUND, 1 / R_DAC)
            if (withZ) this.addI(GROUND, el.node, this.gpioVolts[i] / R_DAC)
            break
          }
          const r = st <= 2 ? this.ohms[i] : el.pull || R_PULL
          const high = st === 1 || st === 3
          if (high && el.vddNet !== undefined) {
            if (withA) this.addG(el.node, el.vddNet, 1 / r)
            break
          }
          if (withA) this.addG(el.node, el.gndNet ?? GROUND, 1 / r)
          if (withZ && high) this.addI(GROUND, el.node, el.vdd / r)
          break
        }
        case "CHG": {
          const r = n + el.prog
          const tied = el.progNet === el.gnd || this.ctl[i] === CHG_OFF
          if (withA) {
            if (tied) A[this.cell(r, r)] = 1
            else {
              if (el.progNet !== GROUND) {
                A[this.cell(el.progNet, r)] += 1
                A[this.cell(r, el.progNet)] += 1
              }
              if (el.gnd !== GROUND) {
                A[this.cell(el.gnd, r)] -= 1
                A[this.cell(r, el.gnd)] -= 1
              }
            }
            const st = this.ctl[i]
            if ((st === CHG_TRICKLING || st === CHG_CHARGING) && el.chrg !== undefined) this.addG(el.chrg, el.gnd, 1 / CHG_OD_R)
            if (st === CHG_DONE && el.stdby !== undefined) this.addG(el.stdby, el.gnd, 1 / CHG_OD_R)
          }
          if (withZ) z[r] = tied ? 0 : CHG_VPROG
          break
        }
        case "PROT": {
          if (!withA) break
          const st = this.ctl[i]
          this.addG(el.od, st & (PROT_DISCHARGE_OFF | PROT_OVERCURRENT_OFF) ? el.vss : el.vdd, 1 / PROT_DRIVE_R)
          this.addG(el.oc, st & PROT_CHARGE_OFF ? el.cs : el.vdd, 1 / PROT_DRIVE_R)
          if (st & PROT_OVERCURRENT_OFF) this.addG(el.cs, el.vss, 1 / el.spec.releaseR)
          break
        }
      }
    }
  }

  /**
   * The running quantities of a settled step, with every current and voltage as it was: the
   * LED eye averages move toward their currents and stressed parts keep heating. Returns
   * false when a part would cross its limit, for the full update to record the failure.
   */
  private settledTick(dt: number): boolean {
    this.failures.length = 0
    // A part past a rating it breaks at once, still short of the time it takes (`instant`): the
    // full update times it on.
    if (this.overList.length) {
      const over = this.overList
      for (let k = over.length - 1; k >= 0; k--) {
        if (this.overUntil[over[k]] >= this.time) return false
        over[k] = over[over.length - 1]
        over.pop()
      }
    }
    const loaded = this.loadedElements
    const elements = this.net.elements
    // The RMS averages of a pulsed circuit keep moving toward the step's values; one crossing a
    // surge rating is for the full update to record.
    if (this.ac) {
      for (let i = 0; i < elements.length; i++) {
        const lim = elements[i].limits
        if (!lim || elements[i].kind === "R" || elements[i].kind === "L" || elements[i].kind === "SW") continue
        const cur = this.rCurrent[i]
        if (lim.current !== undefined && lim.surge === undefined && this.ema(this.msI[i], cur * cur, dt) > (SURGE * lim.current) ** 2) return false
        if (lim.power !== undefined && this.ema(this.msP[i], this.rPower[i], dt) > SURGE * lim.power) return false
      }
    }
    for (let j = 0; j < loaded.length; j++) {
      const i = loaded[j]
      const lim = elements[i].limits
      if (!lim) continue
      if (this.heatDt[i] !== dt) {
        this.heatDt[i] = dt
        this.heatShare[i] = -Math.expm1(-dt / lim.tau)
      }
      const heat = this.stress[i] + (this.rRatio[i] - this.stress[i]) * this.heatShare[i]
      if (heat > 1) return false
      this.stress[i] = heat
    }
    const overstressed = this.overstressElements
    for (let j = 0; j < overstressed.length; j++) if (this.overstressTime(overstressed[j], dt) > this.limitsOf[overstressed[j]]!.overstress!.seconds) return false
    const ptcs = this.ptcElements
    for (let j = 0; j < ptcs.length; j++) {
      const i = ptcs[j]
      const ptc = (elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>).ptc!
      if (!this.ptcWarm(i, ptc, dt, this.rCurrent[i], this.rVoltage[i], false)) return false
    }
    const hot = this.hotRegulators
    for (let j = 0; j < hot.length; j++) {
      const i = hot[j]
      const el = elements[i] as Extract<Resolved, { kind: "REG" }>
      if (!this.regWarm(i, el.thermal!, dt, this.regPower(el, i), false)) return false
    }
    const diodes = this.diodeElements
    for (let j = 0; j < diodes.length; j++) this.see(diodes[j], this.rCurrent[diodes[j]], dt)
    if (this.ac)
      for (let i = 0; i < elements.length; i++) {
        const cur = this.rCurrent[i]
        const v = this.rVoltage[i]
        this.msI[i] = this.ema(this.msI[i], cur * cur, dt)
        this.msV[i] = this.ema(this.msV[i], v * v, dt)
        this.msP[i] = this.ema(this.msP[i], this.rPower[i], dt)
      }
    for (let j = 0; j < overstressed.length; j++) this.overstressed[overstressed[j]] = this.overstressTime(overstressed[j], dt)
    return true
  }

  private overstressTime(i: number, dt: number): number {
    const lim = this.limitsOf[i]!
    const v = this.rRated[i]
    const over = (lim.voltage !== undefined && v > lim.voltage) || (lim.reverse !== undefined && -v > lim.reverse)
    return Math.max(0, this.overstressed[i] + (over ? dt : -dt))
  }

  private see(i: number, amps: number, dt: number) {
    const stages = this.eyeStages
    const first = i * EYE_INNER_STAGES
    const last = first + EYE_INNER_STAGES
    if (!this.msPrimed) {
      stages.fill(amps, first, last)
      this.diodeAvg[i] = amps
      return
    }
    if (this.precision) {
      this.seeExact(i, amps, dt)
      return
    }
    if (dt !== this.eyeDt) {
      this.eyeDt = dt
      this.eyeK = -Math.expm1(-dt / WATSON_STAGE_TAU)
    }
    const k = this.eyeK
    let upstream = amps
    for (let s = first; s < last; s++) {
      stages[s] += (upstream - stages[s]) * k
      upstream = stages[s]
    }
    this.diodeAvg[i] += (upstream - this.diodeAvg[i]) * k
  }

  /**
   * The same cascade over a step of any length (adaptive steps run to a millisecond, a good
   * share of a stage's time constant, where taking the stage before at its end value would run
   * ahead): the current held over the step, the chain of equal stages solved in closed form —
   * stage k ends at u + e^{−h/τ}·Σ_{j≤k} (x_j − u)·(h/τ)^{k−j}/(k−j)!.
   */
  private seeExact(i: number, amps: number, dt: number) {
    const n = EYE_INNER_STAGES + 1
    const p = dt / WATSON_STAGE_TAU
    const e = Math.exp(-p)
    const c = this.eyeCoef
    const d = this.eyeDiff
    const stages = this.eyeStages
    const first = i * EYE_INNER_STAGES
    c[0] = 1
    for (let m = 1; m < n; m++) c[m] = (c[m - 1] * p) / m
    for (let k = 0; k < EYE_INNER_STAGES; k++) d[k] = stages[first + k] - amps
    d[n - 1] = this.diodeAvg[i] - amps
    for (let k = 0; k < n; k++) {
      let sum = 0
      for (let m = 0; m <= k; m++) sum += d[k - m] * c[m]
      const x = amps + e * sum
      if (k === n - 1) this.diodeAvg[i] = x
      else stages[first + k] = x
    }
  }

  /**
   * How many steps of `dt` from here are sure to take the settled path, pads and switches
   * as they are: none unless the circuit is at its fixed point, and fewer when a stressed
   * part would reach its limit on the way.
   */
  settledFor(dt: number): number {
    if (this.settledRun < SETTLED_STEPS) return 0
    let steps = Infinity
    // Not past a pulse source's next edge: a core running ahead would miss it.
    const pulses = this.pulseElements
    for (let k = 0; k < pulses.length; k++) {
      const el = this.net.elements[pulses[k]] as Extract<Resolved, { kind: "V" }>
      const edge = nextPulseEdge(this.time, pulseTiming(el))
      if (edge) steps = Math.min(steps, Math.floor((edge.time - this.time) / dt) - 2)
    }
    const loaded = this.loadedElements
    const elements = this.net.elements
    for (let j = 0; j < loaded.length; j++) {
      const i = loaded[j]
      const load = this.rRatio[i]
      const lim = elements[i].limits
      if (!lim || load <= 1) continue
      const t = lim.tau * Math.log((load - this.stress[i]) / (load - 1))
      steps = Math.min(steps, Math.floor(t / dt) - 1)
    }
    const ptcs = this.ptcElements
    for (let j = 0; j < ptcs.length; j++) {
      const i = ptcs[j]
      const ptc = (elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>).ptc!
      const target = this.ptcTarget(i, ptc, this.rCurrent[i], this.rVoltage[i])
      const h = this.ptcHeat[i]
      const edge = this.ptcTripped[i] ? ptc.reset : 1
      if ((this.ptcTripped[i] ? target < edge : target > edge) && h !== target) steps = Math.min(steps, Math.floor((ptc.tau * Math.log((target - h) / (target - edge))) / dt) - 1)
    }
    const hot = this.hotRegulators
    for (let j = 0; j < hot.length; j++) {
      const i = hot[j]
      const el = elements[i] as Extract<Resolved, { kind: "REG" }>
      const th = el.thermal!
      const target = AMBIENT + this.regPower(el, i) * th.rja
      const tj = this.regTj[i]
      const edge = this.regHot[i] ? th.tsdOff : th.tsd
      if ((this.regHot[i] ? target < edge : target > edge) && tj !== target) steps = Math.min(steps, Math.floor((th.tau * Math.log((target - tj) / (target - edge))) / dt) - 1)
    }
    return Math.max(0, steps)
  }

  /**
   * Adaptive timing on (a precision) or off (null). On, the caller sizes each step from
   * `proposedStep` and lands on `nextEdge`; the engine estimates every step's local truncation
   * error, takes the step that begins with a change by backward Euler and cuts it short
   * (`firstStepAfter`, the step returns what it took), integrates a capacitor it resolves by
   * the trapezoid and one quicker than the precision resolves (or than the step can carry
   * without ringing) by backward Euler, and settles within the precision (`settledWithin`).
   * Off, nothing changes.
   */
  setPrecision(p: Precision | null) {
    if (p === this.precision) return
    const toggled = (p === null) !== (this.precision === null)
    this.precision = p
    this.lteDt = 0
    this.proposedDt = Infinity
    if (!p) {
      this.stiff.fill(0)
      this.stiffKey = 0
    }
    // Probe windows are weighted by time with adaptive steps and by sample without: start a fresh one.
    // The capacitors' weights change with it, and the factorization kept for them.
    if (toggled) {
      this.luValid = false
      this.resetProbeWindow()
      this.probeLastSamples = 0
      this.probeLastSeconds = 0
      this.probeEnd.fill(NaN)
    }
  }

  get adaptive(): boolean {
    return this.precision !== null
  }

  /** The weight a capacitor's companion takes this span: the step's own, or trapezoidal for adaptive steps that are not backward Euler. */
  private get capTheta(): number {
    return this.precision && this.theta !== 1 ? ADAPTIVE_CAP_THETA : this.theta
  }

  /** The last step began with a change (a pad, a switch, a pulse source's edge): what it moved, it moved at its start. */
  get stepBroke(): boolean {
    return this.lastBreak
  }

  /**
   * What flowed in the last step, or the part of it just taken (`onPart`), is the mean of the
   * currents at its two ends, not the one it ended with. The trapezoid moves a capacitor by the
   * mean, backward Euler (the fixed step's readings, a step that began with a change, what follows
   * a latch's switch) by the end; a step of both goes by the one with more to misjudge.
   */
  get stepStraight(): boolean {
    return this.precision !== null && !this.lastBreak && this.luTheta !== 1 && this.trapezoidal
  }

  /** Every node at the instant a gap broke down in the last step (`checkStrikes`); null when none did. */
  get strikeVolts(): Float64Array | null {
    return this.struck ? this.strikeV : null
  }

  /** At its fixed point, nothing driving it: a step changes nothing but the running quantities. */
  get settled(): boolean {
    return this.settledRun >= SETTLED_STEPS
  }

  /** The step the last step's error estimate allows next (s); Infinity while nothing stored is moving. */
  get proposedStep(): number {
    return this.settledRun >= SETTLED_STEPS ? Infinity : this.proposedDt
  }

  /**
   * The first step after a discontinuity: the precision's share of the fastest time constant it
   * resolves, so that backward Euler's error there (½·share² of the swing) is within it.
   * Infinity when nothing stored is slow enough to matter.
   */
  private firstStep(): number {
    const p = this.precision
    if (!p) return Infinity
    let tau = Infinity
    const caps = this.reactive
    for (let k = 0; k < caps.length; k++) {
      const t = this.tauOf[caps[k]]
      if (t >= p.resolve && t < tau) tau = t
    }
    const inds = this.inductors
    for (let k = 0; k < inds.length; k++) {
      const t = this.tauOf[inds[k]]
      if (t >= p.resolve && t < tau) tau = t
    }
    return p.first * tau
  }

  /**
   * The first step after the change this step begins with: `firstStep`, over the capacitors near
   * the pads that changed (`nearCaps`) when only pads did — a pad toggling into nothing but its own
   * picofarads, or into an LED, need not hold the step back for an RC across the board.
   */
  private firstStepAfter(): number {
    const p = this.precision!
    if (this.breakGlobal) return this.firstStep()
    let tau = Infinity
    const nodes = this.breakNodes
    for (let k = 0; k < nodes.length; k++) {
      if (nodes[k] === GROUND) continue
      const caps = this.nearCaps(nodes[k])
      for (let j = 0; j < caps.length; j++) {
        const t = this.tauOf[caps[j]]
        if (t >= p.resolve && t < tau) tau = t
      }
    }
    return p.first * tau
  }

  private readonly edgeReach = new Map<number, number>()
  private edgeSpan = 0
  private edgeStretched = false

  private onlyCapacitorsStore(): boolean {
    return !this.breakGlobal && !this.sine && !this.inductors.length && !this.timers.length && !this.opamps.length
  }

  /**
   * How far each node would move in another step like the last one solved, the circuit linearized
   * where that ended: one solve on its factorization, for what the companions remember of it, each
   * capacitor's current and each coil's voltage at its end (`rates`). Null without a factorization.
   * The sources hold what they have, a sine too unless the step's start is given.
   */
  private nextMove(rates: Float64Array, start?: number): Float64Array | null {
    if (!this.luValid) return null
    const rhs = (this.tailRhs ??= new Float64Array(this.size))
    const next = (this.tailOut ??= new Float64Array(this.size))
    const elements = this.net.elements
    rhs.fill(0)
    for (const list of this.stores) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
        const amps = el.kind === "L" ? (this.luDt / el.value) * -rates[i] : rates[i] / (el.euler ? 1 : this.luTheta)
        if (el.a !== GROUND) rhs[el.a] += amps
        if (el.b !== GROUND) rhs[el.b] -= amps
      }
    }
    if (start !== undefined && this.sine) {
      for (const el of elements) {
        if (el.kind === "V" && el.shape !== "pulse") rhs[this.net.nodes + el.index] = this.sourceVoltage(el, start + this.luDt) - this.sourceVoltage(el, start)
      }
    }
    return this.lu.solve(rhs, next) ? next : null
  }

  /** One more step of the circuit as the last one left it, from `start`: `rates` (`nextMove`) go from what they were there to what they are at its end. */
  private runOn(rates: Float64Array, start: number): boolean {
    const move = this.nextMove(rates, start)
    if (!move) return false
    const elements = this.net.elements
    for (const list of this.stores) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
        const volts = this.vol(el.a, move) - this.vol(el.b, move)
        const theta = el.euler ? 1 : this.luTheta
        rates[i] = el.kind === "L" ? rates[i] + volts : (el.value / (theta * this.luDt)) * volts - ((1 - theta) / theta) * rates[i]
      }
    }
    return true
  }

  /** What the step just solved ends with, before it is taken: each capacitor's current and each coil's voltage (backward Euler). */
  private ratesNow(): Float64Array {
    const elements = this.net.elements
    for (const list of this.stores) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
        const volts = this.vol(el.a, this.v) - this.vol(el.b, this.v)
        this.rateOf[i] = el.kind === "L" ? volts : this.capG[i] * (volts - this.capV[i])
      }
    }
    return this.rateOf
  }

  /**
   * How long the first step after a break may be, judged on the one of `span` just solved: `first`
   * holds its error to a quarter of the precision's volts (a coil's: amps), or to what
   * `precision.first` makes of the swing where that is more, `reach` to `EDGE_SHARE` of a step's own.
   * Backward Euler takes the rate at the step's end for all of it, so it is off by half the
   * difference between what this step moved a capacitor's voltage or a coil's current by and what
   * a second one as long would (`next`, from `nextMove`). That holds however they are wired and
   * whichever way they go, a coil and a capacitor swinging included. An element that did nearly
   * all it had to do in this step has a time constant under the precision's `resolve` and does not
   * count.
   */
  private firstStepWithin(span: number, next: Float64Array): { first: number; reach: number } {
    const p = this.precision!
    const elements = this.net.elements
    const share = (p.first * p.first) / 2
    let least = Infinity
    let most = 0
    for (const list of this.stores) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
        const now = this.vol(el.a, this.v) - this.vol(el.b, this.v)
        const then = this.vol(el.a, next) - this.vol(el.b, next)
        const moved = el.kind === "L" ? this.capG[i] * now : now - this.capV[i]
        const moves = el.kind === "L" ? this.capG[i] * (now + then) : then
        const apart = Math.abs(moved - moves)
        // An exponential of time constant τ moves by swing·span/(span + τ), and then by τ/(span + τ) of that.
        if (!(apart > 0) || span * Math.abs(moves) < p.resolve * apart) continue
        const swing = (moved * moved) / apart
        least = Math.min(least, Math.max((el.kind === "L" ? p.amps : p.volts) / 4, share * swing) / apart)
        most = Math.max(most, apart)
      }
    }
    return { first: span * Math.sqrt(2 * least), reach: span * Math.sqrt((2 * EDGE_SHARE * p.share * p.volts) / most) }
  }

  /**
   * The capacitors and inductors a change at `node` reaches within `NEAR_HOPS` elements, through any element
   * (a resistor, a transistor's terminals) but not through ground or a node a source holds (a
   * rail does not pass a pad's toggle on to the rest of the board).
   */
  private nearCaps(node: number): Int32Array {
    const known = this.nearCapsOf.get(node)
    if (known) return known
    const elements = this.net.elements
    if (!this.nodeElements) {
      const on: number[][] = Array.from({ length: this.net.nodes }, () => [])
      elements.forEach((el, i) => {
        for (const x of new Set(nodesOf(el))) if (x !== undefined && x !== GROUND) on[x].push(i)
      })
      this.nodeElements = on
    }
    const on = this.nodeElements
    const held = (x: number) => on[x].some((i) => elements[i].kind === "V" || elements[i].kind === "BAT")
    const seen = new Set<number>([node])
    const caps = new Set<number>()
    let frontier = [node]
    for (let hop = 0; hop < NEAR_HOPS && frontier.length; hop++) {
      const next: number[] = []
      for (const x of frontier)
        for (const i of on[x]) {
          if (elements[i].kind === "C" || elements[i].kind === "L") caps.add(i)
          for (const y of nodesOf(elements[i])) {
            if (y === undefined || y === GROUND || seen.has(y)) continue
            seen.add(y)
            if (!held(y)) next.push(y)
          }
        }
      frontier = next
    }
    const out = Int32Array.from(caps)
    this.nearCapsOf.set(node, out)
    return out
  }

  /** The next instant after `after` where the circuit changes by itself: a pulse source's edge. */
  nextEdge(after: number): number {
    let next = Infinity
    for (let k = 0; k < this.pulseTimings.length; k++) {
      const edge = nextPulseEdge(after, this.pulseTimings[k])
      if (edge && edge.time < next) next = edge.time
    }
    return next
  }

  /** Longest step a smooth source allows: a sine's chord across the step within the precision's volts. */
  sourceStep(): number {
    const p = this.precision
    if (!p || !this.sine) return Infinity
    let h = Infinity
    for (const el of this.net.elements) {
      if (el.kind !== "V" || !(el.amplitude > 0) || el.shape === "pulse" || !(el.frequency > 0)) continue
      h = Math.min(h, Math.sqrt((SINE_CHORD * p.volts) / el.amplitude) / (2 * Math.PI * el.frequency))
    }
    return h
  }

  /**
   * Until when steps are sure to take the settled path, pads and switches as they are (an
   * absolute time): a pulse source's next edge, a stressed part reaching its limit, a fuse or a
   * regulator's junction flipping. The time now when the circuit is not at rest.
   */
  settledUntil(): number {
    if (this.settledRun < SETTLED_STEPS) return this.time
    let until = this.nextEdge(this.time)
    const elements = this.net.elements
    const loaded = this.loadedElements
    for (let j = 0; j < loaded.length; j++) {
      const i = loaded[j]
      const load = this.rRatio[i]
      const lim = elements[i].limits
      if (!lim || load <= 1) continue
      until = Math.min(until, this.time + lim.tau * Math.log((load - this.stress[i]) / (load - 1)))
    }
    for (let j = 0; j < this.ptcElements.length; j++) {
      const i = this.ptcElements[j]
      const ptc = (elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>).ptc!
      const target = this.ptcTarget(i, ptc, this.rCurrent[i], this.rVoltage[i])
      const h = this.ptcHeat[i]
      const edge = this.ptcTripped[i] ? ptc.reset : 1
      if ((this.ptcTripped[i] ? target < edge : target > edge) && h !== target) until = Math.min(until, this.time + ptc.tau * Math.log((target - h) / (target - edge)))
    }
    for (let j = 0; j < this.hotRegulators.length; j++) {
      const i = this.hotRegulators[j]
      const el = elements[i] as Extract<Resolved, { kind: "REG" }>
      const th = el.thermal!
      const target = AMBIENT + this.regPower(el, i) * th.rja
      const tj = this.regTj[i]
      const edge = this.regHot[i] ? th.tsdOff : th.tsd
      if ((this.regHot[i] ? target < edge : target > edge) && tj !== target) until = Math.min(until, this.time + th.tau * Math.log((target - tj) / (target - edge)))
    }
    return until
  }

  /**
   * Which capacitors this step of `dt` takes by backward Euler: one the precision does not resolve,
   * or one whose time constant the step passes by `STIFF_SHARE` (the θ-method would ring on it).
   * A break takes them all so, and starts the error estimate's history over; so does a step
   * against ringing (`calming`).
   */
  private planAdaptive(dt: number, disturbed: boolean) {
    const p = this.precision!
    this.calming = this.ringing && !disturbed
    this.ringing = false
    const caps = this.reactive
    let key = LANE_A_SEED
    for (let k = 0; k < caps.length; k++) {
      const i = caps[k]
      const tau = this.tauOf[i]
      const s = this.calming || tau < p.resolve || STIFF_SHARE * tau < dt ? 1 : 0
      this.stiff[i] = s
      if (s) key = mixA(key, i)
    }
    const inds = this.inductors
    for (let k = 0; k < inds.length; k++) {
      const i = inds[k]
      const tau = this.tauOf[i]
      const s = this.calming || tau < p.resolve || STIFF_SHARE * tau < dt ? 1 : 0
      this.stiff[i] = s
      if (s) key = mixA(key, i)
    }
    this.stiffKey = key
    this.breakStep = disturbed
    if (disturbed) {
      this.lteDt = 0
      this.tauLu = null
    }
  }

  /**
   * Each capacitor's and inductor's time constant against what its nodes see on the matrix just
   * solved: C/G, and L·G — a coil let go into a gap of next to nothing changes in no time.
   */
  private boundTaus() {
    const elements = this.net.elements
    for (const list of this.stores) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
        const g = Math.min(this.conductanceBeside(el.a, this.capG[i]), this.conductanceBeside(el.b, this.capG[i]))
        this.tauOf[i] = el.kind === "L" ? el.value * g : el.value / g
      }
    }
  }

  /**
   * The time constants after a step: `boundTaus`, raised to what the solution shows, which is how
   * far each capacitor's voltage and each coil's current still has to go, over how fast it is
   * going. The bound takes the conductance to a neighbouring node as if that node stood still. A
   * capacitor behind its ESR or a closed switch, or in parallel with another one, then looks
   * quicker than any step and is left out of the error estimate, and with none left in it nothing
   * limits the step. Where everything is heading takes one solve, as in `tailUnder`: the circuit
   * linearized where the step left it, its capacitors open and its coils shorted. Elements that
   * move together get the same time constant that way, however they are wired.
   */
  private refreshTaus() {
    this.boundTaus()
    const p = this.precision!
    const { rateOf, tauOf } = this
    const elements = this.net.elements
    const caps = this.reactive
    const inds = this.inductors
    // Only an element the bound would leave out of the estimate, or take off the trapezoid, is worth the solve.
    let doubt = false
    for (const list of this.stores) {
      for (let k = 0; k < list.length; k++) {
        const i = list[k]
        const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
        const rate = el.kind === "L" ? this.indV[i] : this.capI[i]
        rateOf[i] = Math.abs(rate) > el.value * SETTLED_DRIFT ? rate : 0
        if (rateOf[i] !== 0 && (tauOf[i] < p.resolve || STIFF_SHARE * tauOf[i] < this.proposedDt)) doubt = true
      }
    }
    const lu = doubt ? this.cachedTail() : null
    // The reading before is of this circuit only if its factorization still stands: a transistor
    // that turned on by itself takes a new one (and `planAdaptive` drops it at a break).
    const again = lu !== null && lu === this.tauLu
    this.tauLu = null
    if (!lu) return
    const rhs = (this.tailRhs ??= new Float64Array(this.size))
    const e = (this.tailOut ??= new Float64Array(this.size))
    rhs.fill(0)
    for (let k = 0; k < caps.length; k++) {
      const i = caps[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (el.a !== GROUND) rhs[el.a] -= rateOf[i]
      if (el.b !== GROUND) rhs[el.b] += rateOf[i]
    }
    for (let k = 0; k < inds.length; k++) {
      const i = inds[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (el.a !== GROUND) rhs[el.a] += COIL_SHORT * rateOf[i]
      if (el.b !== GROUND) rhs[el.b] -= COIL_SHORT * rateOf[i]
    }
    if (!lu.solve(rhs, e)) return
    this.tauLu = lu
    // One still moving away from where it is heading settles in no step, however short the way back
    // is yet. A tank's voltage swinging through its final value has nothing left to go at that
    // instant but is no quicker for it, so the reading before counts too.
    const show = (i: number, left: number) => {
      const tau = rateOf[i] === 0 ? 0 : left * rateOf[i] < 0 ? Infinity : (elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>).value * (left / rateOf[i])
      tauOf[i] = Math.max(tauOf[i], tau, again ? this.tauWas[i] : 0)
      this.tauWas[i] = tau
    }
    for (let k = 0; k < caps.length; k++) {
      const i = caps[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      show(i, this.vol(el.b, e) - this.vol(el.a, e))
    }
    for (let k = 0; k < inds.length; k++) {
      const i = inds[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      show(i, COIL_SHORT * (rateOf[i] - this.vol(el.a, e) + this.vol(el.b, e)))
    }
  }

  /**
   * The local truncation error of the step just taken, and the step that would have met the
   * tolerance. The θ-method's error on a capacitor's charge is (θ − ½)·h²·I′ + (θ/2 − 1/6)·h³·I″
   * (backward Euler: θ = 1, the trapezoid: ½), with I′ from the step's own change of current and
   * I″ from the change of I′ between this step and the last — or, with no step before, from the
   * capacitor's time constant; over C, a voltage, held to the precision's `share` of its volts
   * plus their share of the capacitor's voltage. Each term gives a step by its own order,
   * h·(tol/e)^(1/2) and h·(tol/e)^(1/3); the next step is the least of them, kept within
   * `STEP_SHRINK`…`STEP_GROW` of this one. An inductor is the same with its voltage, L, its own
   * time constant and the current tolerance. After a break the step's change includes the jump
   * itself, which is no error: it grows by `STEP_GROW` and the history starts with the next one.
   *
   * The trapezoid carries each current over from step to step, and nothing damps one that goes round
   * a loop of capacitors or was left on a node that has turned stiff since. Once a step has mixed
   * the two methods, such a current flips at every step after it, on voltages that stay smooth, and
   * the estimate shrinks the step until the flipping no longer counts. One step of backward Euler for
   * every element, which carries nothing over, ends that. It is as long as backward Euler may be on
   * the currents' trend with the flipping averaged out (`calm`).
   */
  private adaptiveEstimate(dt: number) {
    const p = this.precision!
    const elements = this.net.elements
    // A step a latch switched in has the switch in its change of current, as a break has its jump
    // and a step against ringing the last flip.
    const blind = this.breakStep || this.eventful || this.calming
    const history = this.lteDt > 0
    const prevDt = this.lteDt
    let best = Infinity
    let holds = -1
    let calm = Infinity
    // An element whose current (a coil's voltage) changed, with neither a step before nor a time
    // constant to tell how fast that change changes, as when it still moves away from where it is
    // heading: the trapezoid's error is in the second, so the step only grows by STEP_GROW.
    let unknown = false
    let byTrapezoid = 0
    let byEuler = 0
    const weigh = (i: number, now: number, was: number, size: number, tol: number) => {
      const d1 = (now - was) / dt
      const before = this.slope1[i]
      this.slope1[i] = d1
      const tau = this.tauOf[i]
      if (blind || tau < p.resolve) {
        this.bend[i] = this.turns[i] = 0
        return
      }
      const theta = this.stiff[i] ? 1 : ADAPTIVE_CAP_THETA
      const e1 = (Math.abs(theta - 0.5) * dt * dt * Math.abs(d1)) / size
      // I″ from the last two steps; with no step before (just after a break), from the
      // capacitor's own time constant: |I″| = |I′|/τ as it eases off exponentially.
      const d2 = history ? (2 * (d1 - before)) / (dt + prevDt) : Number.isFinite(tau) ? d1 / tau : 0
      const e2 = (Math.abs(theta / 2 - 1 / 6) * dt * dt * dt * Math.abs(d2)) / size
      const h = dt * Math.min(e1 > 0 ? Math.sqrt(tol / e1) : Infinity, e2 > 0 ? Math.cbrt(tol / e2) : Infinity)
      if (h < best) {
        best = h
        holds = i
      }
      if (history) {
        const bend = d1 * dt - before * prevDt
        this.turns[i] = Math.abs(bend + this.bend[i]) < RING_SHARE * Math.abs(bend) ? Math.min(this.turns[i] + 1, RING_TURNS) : 0
        this.bend[i] = bend
        calm = Math.min(calm, Math.sqrt((2 * tol * size * (dt + prevDt)) / Math.abs(d1 * dt + before * prevDt)))
      } else if (!Number.isFinite(tau) && d1 !== 0) unknown = true
    }
    const caps = this.reactive
    for (let k = 0; k < caps.length; k++) {
      const i = caps[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (this.stiff[i]) byEuler += Math.abs(this.capI[i] - this.capI0[i])
      else byTrapezoid += Math.abs(this.capI[i] - this.capI0[i])
      weigh(i, this.capI[i], this.capI0[i], el.value, p.share * (p.volts + p.relative * Math.abs(this.capV[i])))
    }
    this.trapezoidal = byTrapezoid >= byEuler
    const inds = this.inductors
    for (let k = 0; k < inds.length; k++) {
      const i = inds[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      weigh(i, this.indV[i], this.indV0[i], el.value, p.share * (p.amps + p.relative * Math.abs(this.indI[i])))
    }
    if (this.breakStep) this.proposedDt = this.edgeStretched ? Math.min(STEP_GROW * dt, Math.max(dt, this.edgeSpan)) : STEP_GROW * dt
    else if (this.eventful) this.proposedDt = dt
    else if (this.calming) this.proposedDt = STEP_GROW * dt
    else if (best === Infinity) this.proposedDt = unknown ? STEP_GROW * dt : Infinity
    else {
      this.proposedDt = Math.min(STEP_GROW * dt, Math.max(STEP_SHRINK * dt, STEP_SAFETY * best))
      if (this.turns[holds] === RING_TURNS && this.proposedDt < STEP_GROW * dt) {
        this.ringing = true
        this.proposedDt = Math.min(dt, STEP_SAFETY * calm)
      }
    }
    this.lteDt = blind ? 0 : dt
  }

  /** What a regulator dissipates: its pass element's (VIN − VOUT) · I and its own draw from VIN. */
  private regPower(el: Extract<Resolved, { kind: "REG" }>, i: number) {
    const vin = this.vol(el.in, this.v) - this.vol(el.gnd, this.v)
    const on = this.regEnabled(el, i, el.en === undefined ? 0 : this.vol(el.en, this.v) - this.vol(el.gnd, this.v))
    return this.rPower[i] + (on ? el.gq : el.gqOff) * vin * vin
  }

  /**
   * A regulator's junction over a step: it shuts down at `tsd` and comes back at `tsdOff`. With
   * `flip` false (the settled path) it changes nothing and answers false where the step would flip it.
   */
  private regWarm(i: number, th: RegThermal, dt: number, watts: number, flip: boolean): boolean {
    const tj = this.regTj[i] + (AMBIENT + watts * th.rja - this.regTj[i]) * -Math.expm1(-dt / th.tau)
    const flips = this.regHot[i] ? tj <= th.tsdOff : tj >= th.tsd
    if (flips && !flip) return false
    this.regTj[i] = tj
    if (flips) this.regHot[i] ^= 1
    return true
  }

  /** The heat a resettable fuse is heading for: (I / trip)² conducting, its dissipation over `pd` tripped. */
  private ptcTarget(i: number, ptc: Ptc, cur: number, vd: number) {
    return this.ptcTripped[i] ? Math.abs(cur * vd) / ptc.pd : (cur * cur) / (ptc.trip * ptc.trip)
  }

  /**
   * A resettable fuse's heat over a step: it trips at 1 and resets at `ptc.reset`. With `flip`
   * false (the settled path) it changes nothing and answers false where the step would flip it.
   */
  private ptcWarm(i: number, ptc: Ptc, dt: number, cur: number, vd: number, flip: boolean): boolean {
    const h = this.ptcHeat[i] + (this.ptcTarget(i, ptc, cur, vd) - this.ptcHeat[i]) * -Math.expm1(-dt / ptc.tau)
    const flips = this.ptcTripped[i] ? h < ptc.reset : h >= 1
    if (flips && !flip) return false
    this.ptcHeat[i] = h
    if (flips) {
      this.ptcTripped[i] ^= 1
      // A trip takes the fuse up its steep resistance curve at once: from far up it, the power
      // balance below settles on the hot branch, where it holds `pd`, not on the cold one.
      if (this.ptcTripped[i]) {
        this.ohms[i] *= PTC_TRIP_JUMP
        this.ptcFresh[i] = 1
      }
    }
    return true
  }

  /**
   * Each resettable fuse's resistance for this step: its cold value conducting; tripped, what
   * keeps its dissipation at `pd` with the voltage it last had across it, approached
   * geometrically so a fuse feeding a load settles instead of ringing. True when one changed.
   */
  private ptcResistances(): boolean {
    let changed = false
    const elements = this.net.elements
    for (let j = 0; j < this.ptcElements.length; j++) {
      const i = this.ptcElements[j]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (this.ptcFresh[i]) {
        this.ptcFresh[i] = 0
        this.ptcAt[i] = this.time
        changed = true
        continue
      }
      const was = this.ohms[i]
      let ohms = el.value
      if (this.ptcTripped[i]) {
        // A step toward the hot branch reads the voltage the last one left across the fuse, and
        // the rail behind it takes a while to give that up: one step per fixed step's worth of
        // time, as the fixed step takes them. Adaptive steps after each change are short enough
        // that the voltage has not moved yet, and the fuse would walk back down to cold.
        if (this.precision) {
          if (this.time < this.ptcAt[i] + DT * (1 - 1e-9)) continue
          this.ptcAt[i] = this.time
        }
        const v = this.rVoltage[i]
        ohms = Math.sqrt(was * Math.max(el.value, (v * v) / el.ptc!.pd))
      }
      if (Math.abs(ohms - was) > was * 1e-3) {
        this.ohms[i] = ohms
        changed = true
      }
    }
    return changed
  }

  /**
   * Whether the step just taken left the circuit where it was: converged, no strike, no AC
   * source (a pulse source between edges is DC), nothing stored moving (a capacitor still charging or an inductor's current
   * ramping would drift over the steps skipped), no battery (its state drifts by design),
   * and the node voltages within tolerance of the step before.
   */
  private settledAfter(dt: number, leaves: boolean): boolean {
    // A pulse source between its edges is a DC one: its edge changes the switch mask, which ends the run.
    if (this.solveEveryStep || !this.converged || this.struck || this.sine || this.drifting || this.eventful) return false
    const n = this.net.nodes
    const tail = this.tailPath
    // Within the strict rule: nodes still to a microvolt, capacitors under SETTLED_DRIFT.
    let still = true
    // With `leaves`, all that moved since the circuit settled is its leaves' load: the leaves are
    // exact whatever they read, and what the rails still have to move by is held to `LEAF_DV`.
    for (let i = 0; i < n; i++) {
      if (leaves && this.fastLeaf(i, dt)) continue
      const dv = Math.abs(this.v[i] - this.prevV[i])
      if (dv > (leaves ? LEAF_DV : tail ? SETTLED_TAIL : SETTLED_DV)) return false
      if (dv > SETTLED_DV) still = false
    }
    const elements = this.net.elements
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      // Drift bounds: at most SETTLED_DRIFT volts (or amps) per second if the state were frozen.
      if (el.kind === "C" && Math.abs(this.capI[i]) > el.value * SETTLED_DRIFT) {
        // A fast leaf's capacitor is where its pads put it; another still settling from a leaf's
        // load step has what it has left to move by the resistance it sees.
        if (leaves && ((el.a !== GROUND && this.fastLeaf(el.a, dt)) || (el.b !== GROUND && this.fastLeaf(el.b, dt)))) continue
        still = false
        if (tail) continue
        if (!leaves) return false
        const node = el.a === GROUND ? el.b : el.a
        if (node === GROUND || Math.abs(this.capI[i]) * this.railResistance(node) > LEAF_DV) return false
      }
      if (el.kind === "L" && Math.abs(this.indV[i]) > el.value * SETTLED_DRIFT) return false
    }
    if (tail && !still && !this.tailUnder(dt, leaves)) return false
    return dt > 0
  }

  /**
   * Whether the capacitors drifting past SETTLED_DRIFT have under `SETTLED_TAIL` left to move any
   * node by. With the circuit linearized where the step left it, conductances G and the
   * capacitors' currents J (C dv/dt), the operating point they head for is v − e with G e = −J,
   * G being the step's matrix without the capacitors' companions: one solve, exact for a linear
   * circuit, whatever the time constants and however the capacitors share the charge between them.
   * With `leaves`, a fast leaf's capacitor is left out (it is where its pads put it) and the
   * rails may have up to `LEAF_DV` to go, as a leaf's load step leaves them.
   */
  private tailUnder(dt: number, leaves: boolean, limit = leaves ? LEAF_DV : SETTLED_TAIL): boolean {
    if (!this.luValid) return false
    const size = this.size
    const elements = this.net.elements
    const e = (this.tailOut ??= new Float64Array(size))
    // An adaptive step that read its time constants off the solution has just solved the same
    // (`refreshTaus`; the coils are at rest here).
    if (leaves || !this.precision || !this.tauLu) {
      const lu = this.precision ? this.cachedTail() : this.freshTail()
      if (!lu) return false
      const rhs = (this.tailRhs ??= new Float64Array(size))
      rhs.fill(0)
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i]
        if (el.kind !== "C" || Math.abs(this.capI[i]) <= el.value * SETTLED_DRIFT) continue
        if (leaves && ((el.a !== GROUND && this.fastLeaf(el.a, dt)) || (el.b !== GROUND && this.fastLeaf(el.b, dt)))) continue
        if (el.a !== GROUND) rhs[el.a] -= this.capI[i]
        if (el.b !== GROUND) rhs[el.b] += this.capI[i]
      }
      if (!lu.solve(rhs, e)) return false
    }
    const n = this.net.nodes
    for (let i = 0; i < n; i++) if (!(Math.abs(e[i]) <= limit)) return false
    return true
  }

  /** The circuit with its capacitors open, factorized once per factorization of the step's own. */
  private freshTail(): SparseLU | null {
    if (this.tailAt !== this.factorizations) {
      this.tailAt = this.factorizations
      const size = this.size
      this.tailValid = this.factorizeOpen((this.tailA ??= new Float64Array(size * size)), (this.tailLu ??= new SparseLU(size)))
    }
    return this.tailValid ? this.tailLu : null
  }

  /** `G` as the step's matrix with every capacitor's companion taken out (with adaptive steps, also every coil a short), factorized into `lu`. */
  private factorizeOpen(G: Float64Array, lu: SparseLU): boolean {
    const elements = this.net.elements
    this.tauLu = null
    G.set(this.A)
    lu.adopt(this.lu)
    lu.register(G)
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      // Adaptive steps choose backward Euler per capacitor: take out what each was stamped with.
      if (el.kind === "C") this.openCapacitor(G, el.a, el.b, this.precision ? this.capG[i] : el.value / ((el.euler ? 1 : this.luTheta) * this.luDt))
      else if (el.kind === "L" && this.precision) this.openCapacitor(G, el.a, el.b, this.capG[i] - COIL_SHORT)
    }
    return lu.factorize(G)
  }

  private tailKey(): number {
    let a = mixA(this.padMaskA, this.elemMask)
    let b = mixB(this.padMaskB, this.elemMask)
    const live = this.liveElements
    const elements = this.net.elements
    for (let k = 0; k < live.length; k++) {
      if (elements[live[k]].kind !== "R") continue
      const band = Math.floor(Math.log(this.ohms[live[k]]) * LIVE_BANDS)
      a = mixA(a, band)
      b = mixB(b, band)
    }
    return keyOf(a, b)
  }

  /**
   * Adaptive steps: the same, kept per switch and pad state, with live loads within `TAIL_REUSE`
   * of each other as one state, and taken again while every node's own
   * conductance (the diagonal, capacitors open) is within `TAIL_REUSE` of what it was when it was
   * factorized — a PWM's two states factorized once each, not at every edge. A diode switching
   * on or off moves its nodes' diagonal far past that, and the state is factorized afresh.
   */
  private cachedTail(): SparseLU | null {
    const size = this.size
    const A = this.A
    const d = this.tailDiag.length === size ? this.tailDiag : (this.tailDiag = new Float64Array(size))
    for (let i = 0; i < size; i++) d[i] = A[i * size + i]
    const caps = this.reactive
    const elements = this.net.elements
    for (let k = 0; k < caps.length; k++) {
      const i = caps[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (el.kind !== "C") continue
      if (el.a !== GROUND) d[el.a] -= this.capG[i]
      if (el.b !== GROUND) d[el.b] -= this.capG[i]
    }
    // A coil's companion depends on the step, the short that replaces it does not.
    const inds = this.inductors
    for (let k = 0; k < inds.length; k++) {
      const i = inds[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (el.a !== GROUND) d[el.a] -= this.capG[i]
      if (el.b !== GROUND) d[el.b] -= this.capG[i]
    }
    const key = this.tailKey()
    let entry = this.tailCache.get(key)
    if (entry) {
      let same = true
      for (let i = 0; i < size && same; i++) if (Math.abs(d[i] - entry.diag[i]) > TAIL_REUSE * Math.max(Math.abs(d[i]), Math.abs(entry.diag[i])) + 1e-15) same = false
      if (same) return entry.valid ? entry.lu : null
    } else {
      if (this.tailCache.size >= TAIL_CACHE) this.tailCache.clear()
      entry = { lu: new SparseLU(size), diag: new Float64Array(size), valid: false }
      this.tailCache.set(key, entry)
    }
    entry.valid = this.factorizeOpen((this.tailA ??= new Float64Array(size * size)), entry.lu)
    entry.diag.set(d)
    return entry.valid ? entry.lu : null
  }

  /**
   * At rest within the precision (adaptive steps): what the capacitors still have to move any
   * node by (`tailUnder`) is under `TAIL_SHARE` of its volts, nothing else moving by itself. Judged
   * on any step, the one that took a change included — what that step moved is behind it, what
   * counts is what is left — and at once: a PWM's edges a few steps apart still leave the
   * circuit at rest between them, where the fixed step's three steps to a microvolt never come.
   */
  private settledWithin(dt: number, leaves: boolean): boolean {
    if (this.solveEveryStep || !this.converged || this.struck || this.sine || this.drifting || this.eventful || !(dt > 0)) return false
    const elements = this.net.elements
    let moving = false
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      if (el.kind === "C" && Math.abs(this.capI[i]) > el.value * SETTLED_DRIFT) moving = true
      else if (el.kind === "L" && Math.abs(this.indV[i]) > el.value * SETTLED_DRIFT) return false
    }
    const limit = TAIL_SHARE * this.precision!.volts
    return !moving || this.tailUnder(dt, leaves, leaves ? Math.min(LEAF_DV, limit) : limit)
  }

  private openCapacitor(G: Float64Array, a: number, b: number, g: number) {
    const size = this.size
    if (a !== GROUND) G[a * size + a] -= g
    if (b !== GROUND) G[b * size + b] -= g
    if (a !== GROUND && b !== GROUND) {
      G[a * size + b] += g
      G[b * size + a] += g
    }
  }

  private padHash() {
    if (!this.padMaskStale) return
    let maskA = LANE_A_SEED
    let maskB = LANE_B_SEED
    let restA = LANE_A_SEED
    let restB = LANE_B_SEED
    const pads = this.maskPads
    for (let k = 0; k < pads.length; k++) {
      const i = pads[k]
      const t = this.gpioState[i] + 7 * this.padSteps[i]
      maskA = mixA(maskA, t)
      maskB = mixB(maskB, t)
      if (this.leafOf[i] >= 0) continue
      restA = mixA(restA, t)
      restB = mixB(restB, t)
    }
    this.padMaskA = maskA
    this.padMaskB = maskB
    this.padRestA = restA
    this.padRestB = restB
    this.padMaskStale = false
  }

  /** Hash of every switch and pad state, so a toggle invalidates the cached factorization; the hash without the pads on leaves goes to `restMask`. */
  private switchMask(parts: PartReader) {
    this.padHash()
    let maskA = this.padMaskA
    let maskB = this.padMaskB
    let restA = this.padRestA
    let restB = this.padRestB
    const elements = this.net.elements
    const masked = this.maskElements
    let elemA = LANE_A_SEED
    for (let k = 0; k < masked.length; k++) {
      const i = masked[k]
      const el = elements[i]
      let t = 0
      if (el.kind === "SW") t = switchClosed(el.closed, parts(this.partKeys[i])) ? 1 : this.arc[i] ? 2 : 0
      else if (el.kind === "R" && el.live) {
        floatScratch[0] = this.ohms[i]
        maskA = mixA(maskA, floatWords[0])
        maskB = mixB(maskB, floatWords[0])
        restA = mixA(restA, floatWords[0])
        restB = mixB(restB, floatWords[0])
        t = floatWords[1]
      } else if (el.kind === "R" && el.ptc) t = this.ptcTripped[i] ? (Math.round(this.ohms[i] * 1e3) | 0) + 1 : 0
      else if (el.kind === "BAT") t = this.batStep[i]
      else if (el.kind === "CHG" || el.kind === "PROT" || el.kind === "TMR") t = this.ctl[i]
      else if (el.kind === "REG") t = this.regHot[i]
      else if (el.kind === "V") t = pulseHigh(this.stepEnd, el) ? 1 : 0
      maskA = mixA(maskA, t)
      maskB = mixB(maskB, t)
      restA = mixA(restA, t)
      restB = mixB(restB, t)
      // Live resistors are a pad's business (`breakNodes`): the rest goes into what is not.
      if (!(el.kind === "R" && el.live)) elemA = mixA(elemA, t)
    }
    this.elemMask = elemA
    this.restMask = keyOf(restA, restB)
    return keyOf(maskA, maskB)
  }

  /** A pad on a leaf changed: note the leaf, and the pad's state before (once a step). */
  private markLeaf(i: number) {
    if (this.leafWas[i] === LEAF_UNMARKED) {
      this.leafWas[i] = this.gpioState[i]
      this.leafWasVolts[i] = this.gpioVolts[i]
    }
    const node = this.leafOf[i]
    if (this.leafMarked[node]) return
    this.leafMarked[node] = 1
    this.leafDirty.push(node)
  }

  /** What a pad in state `st` (`volts` for a sourced voltage) ties its node to: sets `linkG`, and `linkNode` or the fixed `linkV`. */
  private padLink(i: number, el: Pad, st: number, volts: number) {
    this.linkNode = GROUND
    this.linkV = 0
    if (st === 0) {
      this.linkG = 0
      return
    }
    if (st === GPIO_VOLTS) {
      this.linkG = 1 / R_DAC
      this.linkV = volts
      return
    }
    const r = st <= 2 ? this.ohms[i] : el.pull || R_PULL
    this.linkG = 1 / r
    if (st === 1 || st === 3) {
      if (el.vddNet !== undefined) this.linkNode = el.vddNet
      else this.linkV = el.vdd
    } else this.linkNode = el.gndNet ?? GROUND
  }
  private linkG = 0
  private linkNode = GROUND
  private linkV = 0

  /** A leaf whose RC settles within the step with its pads as they are: its voltage follows them at once. */
  private fastLeaf(node: number, dt: number) {
    return this.leafElements[node] !== null && !Number.isNaN(this.leafSolve(node, dt))
  }

  /** The leaf's voltage with its pads as they are and its other ends where the circuit has them; NaN if its RC is slow for the step. */
  private leafSolve(node: number, dt: number, override = -1, drive = 0): number {
    const elements = this.net.elements
    const v = this.v
    let g = GMIN
    let j = 0
    let farads = 0
    for (const i of this.leafElements[node]!) {
      const el = elements[i]
      if (el.kind === "C") farads += el.value
      else if (el.kind === "R") {
        const gi = 1 / this.ohms[i]
        g += gi
        j += gi * this.vol(el.a === node ? el.b : el.a, v)
      } else if (el.kind === "GPIO") {
        this.padLink(i, el, i === override ? drive : this.gpioState[i], this.gpioVolts[i])
        g += this.linkG
        j += this.linkG * (this.linkNode === GROUND ? this.linkV : v[this.linkNode])
      }
    }
    return farads / g > LEAF_TAU_SHARE * dt ? NaN : j / g
  }

  /** Add `sign` × the current the leaf at `vl` draws from each of its rails (pads as they were with `before`) into `leafDelta`. */
  private leafCurrents(node: number, vl: number, before: boolean, sign: number) {
    const elements = this.net.elements
    const v = this.v
    for (const i of this.leafElements[node]!) {
      const el = elements[i]
      let rail = GROUND
      let g = 0
      if (el.kind === "R") {
        rail = el.a === node ? el.b : el.a
        g = 1 / this.ohms[i]
      } else if (el.kind === "GPIO") {
        const was = before && this.leafWas[i] !== LEAF_UNMARKED
        this.padLink(i, el, was ? this.leafWas[i] : this.gpioState[i], was ? this.leafWasVolts[i] : this.gpioVolts[i])
        rail = this.linkNode
        g = this.linkG
      }
      if (rail === GROUND || g === 0) continue
      if (!this.railMarked[rail]) {
        this.railMarked[rail] = 1
        this.railTouched.push(rail)
      }
      this.leafDelta[rail] += sign * g * (v[rail] - vl)
    }
  }
  private readonly railTouched: number[] = []
  private railMarked = new Uint8Array(0)

  /** A node's resistance to ground through the circuit as last factorized (the rail's answer to a load change). */
  private railResistance(node: number) {
    if (this.railAt[node] !== this.factorizations) {
      this.railAt[node] = this.factorizations
      this.railOhms[node] = this.sourceAt(node)?.ohms ?? Infinity
    }
    return this.railOhms[node]
  }

  /**
   * The step's pad toggles, all on leaves of a settled circuit, without a full solve: each leaf
   * at its new voltage, its elements' readings with it, its rails as they are. Declined (false,
   * nothing changed) when a leaf's RC is slow for the step, the rails' current has changed by
   * more than `LEAF_DV` worth since the last full solve, or an element on a leaf would fail.
   */
  private takeLeaves(dt: number): boolean {
    if (!this.luValid) return false
    if (this.railMarked.length !== this.v.length) this.railMarked = new Uint8Array(this.v.length)
    const v = this.v
    const dirty = this.leafDirty
    const next = this.leafNext
    let ok = true
    for (let k = 0; k < dirty.length && ok; k++) {
      const node = dirty[k]
      next[k] = this.leafSolve(node, dt)
      if (Number.isNaN(next[k])) ok = false
      this.leafCurrents(node, v[node], true, -1)
      this.leafCurrents(node, next[k], false, 1)
    }
    const rails = this.railTouched
    for (let k = 0; k < rails.length && ok; k++) if (Math.abs(this.leafDrift[rails[k]] + this.leafDelta[rails[k]]) * this.railResistance(rails[k]) > LEAF_DV) ok = false
    if (ok) ok = this.commitLeaves()
    if (ok) for (const r of rails) this.leafDrift[r] += this.leafDelta[r]
    for (const r of rails) {
      this.leafDelta[r] = 0
      this.railMarked[r] = 0
    }
    rails.length = 0
    return ok
  }
  private readonly leafNext: Float64Array

  /** Move each dirty leaf to `leafNext` and its elements' readings with it; undone if one would fail. */
  private commitLeaves(): boolean {
    const elements = this.net.elements
    const v = this.v
    const dirty = this.leafDirty
    const before = this.leafBefore
    const failures = this.failures.length
    for (let k = 0; k < dirty.length; k++) {
      before[k] = v[dirty[k]]
      v[dirty[k]] = this.leafNext[k]
    }
    const old = this.leafOldCurrent
    for (const node of dirty)
      for (const i of this.leafElements[node]!) {
        old[i] = this.rCurrent[i]
        const el = elements[i]
        // As `updateState` reads them; dt 0: the settled step's own update moves heat and averages on.
        if (el.kind === "R") {
          const vd = this.vol(el.a, v) - this.vol(el.b, v)
          const cur = vd / this.ohms[i]
          this.record(el, i, 0, cur, vd, vd * cur)
        } else if (el.kind === "C") this.record(el, i, 0, 0, this.vol(el.a, v) - this.vol(el.b, v), 0)
        else if (el.kind === "GPIO") {
          const vn = this.vol(el.node, v)
          const rated = el.gndNet === undefined ? vn : vn - this.vol(el.gndNet, v)
          this.padLink(i, el, this.gpioState[i], this.gpioVolts[i])
          const to = this.linkNode === GROUND ? this.linkV : v[this.linkNode]
          const cur = this.linkG === 0 ? 0 : (vn - to) * this.linkG
          this.record(el, i, 0, cur, vn, this.linkG === 0 ? 0 : (cur * cur) / this.linkG, rated, this.padVoltageMax(el, v))
        }
      }
    if (this.failures.length > failures) {
      this.failures.length = failures
      for (let k = 0; k < dirty.length; k++) v[dirty[k]] = before[k]
      for (const node of dirty) for (const i of this.leafElements[node]!) this.rCurrent[i] = old[i]
      return false
    }
    // The terminal currents move by each element's change; a capacitor ends the step at rest.
    const tc = this.termCurrent
    for (const node of dirty)
      for (const i of this.leafElements[node]!) {
        const el = elements[i]
        const base = i * TERM_SLOTS
        if (el.kind === "R" || el.kind === "C") {
          const d = this.rCurrent[i] - old[i]
          tc[this.termOf[base]] += d
          tc[this.termOf[base + 1]] -= d
          if (el.kind === "C") {
            this.capV[i] = this.rVoltage[i]
            this.capI[i] = 0
          }
        } else if (el.kind === "GPIO") {
          const was = this.leafWas[i] !== LEAF_UNMARKED ? this.leafWas[i] : this.gpioState[i]
          this.padTerms(i, el, was, -old[i])
          this.padTerms(i, el, this.gpioState[i], this.rCurrent[i])
        }
        if (this.rRatio[i] !== 0 && !this.loadedElements.includes(i)) this.loadedElements.push(i)
      }
    return true
  }
  private readonly leafBefore: Float64Array
  private readonly leafOldCurrent: Float64Array

  /** A pad's current `cur` in state `st` into the terminal currents, as `updateState` adds it. */
  private padTerms(i: number, el: Pad, st: number, cur: number) {
    if (st === 0) return
    const tc = this.termCurrent
    const base = i * TERM_SLOTS
    tc[this.termOf[base]] += cur
    const back = this.padReturnSlot(i, el, st)
    if (back >= 0) tc[back] -= cur
  }

  private padReturnSlot(i: number, el: Pad, st: number): number {
    const base = i * TERM_SLOTS
    const fromSupply = (st === 1 || st === 3) && el.vddNet !== undefined
    const slot = this.termOf[fromSupply ? base + 1 : base + 2]
    return slot === this.termOf[base] ? -1 : slot
  }

  /**
   * One step of `dt`. `refreshPins` false promises the pads read exactly what they did last
   * step (the caller tracks its MCUs' pad versions), so the reads are skipped. An adaptive step
   * that begins with a change of any kind is no longer than `changedStep`.
   */
  step(dt: number, parts: PartReader, pins: PinReader = NO_PINS, refreshPins = true, changedStep = Infinity): number {
    const n = this.net.nodes
    const elements = this.net.elements
    // Fixed steps read a pulse source's level at their end; adaptive ones end on its edges and read it inside.
    this.stepEnd = this.precision ? this.time + dt / 2 : this.time + dt
    this.stepDt = dt
    const breaks = this.breakNodes
    breaks.length = 0
    this.breakGlobal = false

    // Pad states are read once per step: the MCU may change them between steps, not within.
    let disturbed = false
    // Adaptive steps: a part's live load moved (`loadMoved`) — solved anew, but no edge.
    let loadMoved = false
    const padElements = this.padElements
    for (let k = 0; refreshPins && k < padElements.length; k++) {
      const i = padElements[k]
      const el = elements[i]
      if (el.kind === "GPIO") {
        const st = pins(i, el.object, el.nodeKey)
        if (typeof st === "number") {
          if (this.gpioState[i] !== GPIO_VOLTS || this.gpioVolts[i] !== st) {
            if (this.leafOf[i] < 0) {
              disturbed = true
              breaks.push(el.node)
            } else this.markLeaf(i)
          }
          if (this.gpioState[i] !== GPIO_VOLTS) this.padMaskStale = true
          this.gpioState[i] = GPIO_VOLTS
          this.gpioVolts[i] = st
        } else {
          const code = st ? GPIO_CODE[st] : 0
          if (this.gpioState[i] !== code) {
            if (this.leafOf[i] < 0) {
              disturbed = true
              breaks.push(el.node)
            } else this.markLeaf(i)
            this.padMaskStale = true
          }
          this.gpioState[i] = code
        }
      } else if (el.kind === "R" && el.live) {
        const r = pins(i, el.object, el.live)
        const ohms = typeof r === "number" && r > 0 ? r : el.value
        const was = this.ohms[i]
        if (was !== ohms) {
          // A part's load following its own state (a WS2812's PWM share of each step) moves a
          // little with every adaptive step; taken as an edge, each would cut the next step short,
          // and that step move it again. The error estimate sizes the steps after it instead.
          if (this.precision && Math.abs(ohms - was) <= LOAD_EDGE * Math.max(ohms, was)) loadMoved = true
          else {
            disturbed = true
            breaks.push(el.a, el.b)
          }
        }
        this.ohms[i] = ohms
      }
    }
    if (this.scaledPads.length && this.scalePads()) disturbed = this.breakGlobal = true
    if (this.ptcElements.length && this.ptcResistances()) disturbed = this.breakGlobal = true
    const mask = this.switchMask(parts)
    if (mask !== this.stepMask && (this.restMask !== this.stepRest || !this.leafDirty.length)) {
      // What moved the mask with no pad of its own and no switch, source or control: live loads.
      if (this.precision && !disturbed && this.elemMask === this.stepElem) loadMoved = true
      else disturbed = true
    }
    if (this.elemMask !== this.stepElem) this.breakGlobal = true
    this.stepMask = mask
    this.stepRest = this.restMask
    this.stepElem = this.elemMask
    if (this.precision && changedStep < dt && (disturbed || loadMoved || this.leafDirty.length)) {
      dt = changedStep
      this.stepEnd = this.time + dt / 2
      this.stepDt = dt
    }
    // Pads that toggled on leaves alone: taken in closed form if the circuit is settled and the rails can.
    const leafOnly = this.leafDirty.length > 0 && !disturbed
    if (this.leafDirty.length) {
      if (!leafOnly || !(this.leafPath && this.settledRun >= SETTLED_STEPS && this.takeLeaves(dt))) {
        disturbed = true
        breaks.push(...this.leafDirty)
      }
      for (const node of this.leafDirty) {
        this.leafMarked[node] = 0
        for (const i of this.leafElements[node]!) this.leafWas[i] = LEAF_UNMARKED
      }
      this.leafDirty.length = 0
    }
    // Adaptive steps: the first after a change is short enough for what the change can move.
    this.edgeSpan = 0
    this.edgeStretched = false
    const edge = this.precision && disturbed && this.onlyCapacitorsStore() ? this.tailKey() : undefined
    if (edge !== undefined) this.edgeSpan = EDGE_SAFETY * (this.edgeReach.get(edge) ?? 0)
    let quickest = Infinity
    if (this.precision && disturbed) {
      quickest = this.firstStepAfter()
      const first = Math.max(quickest, this.edgeSpan)
      if (first < dt) {
        dt = first
        this.stepEnd = this.time + dt / 2
        this.stepDt = dt
      }
    }
    if (disturbed) {
      this.settledRun = 0
      if (!leafOnly) this.leafSettled = false
      // An adaptive step takes a change by backward Euler, which remembers no current.
      if (!this.precision) this.restartStiffCapacitors(dt)
    } else if (loadMoved) this.settledRun = 0
    this.lastBreak = disturbed || leafOnly
    this.jumped = this.lastBreak || this.latchLeft
    this.latchLeft = false
    if (this.precision) this.planAdaptive(dt, disturbed)

    if (this.settledRun >= SETTLED_STEPS) {
      // At a fixed point of the circuit with nothing driving it anywhere else, this step's
      // solution is the previous one: only the running quantities move on.
      this.struck = false
      this.converged = true
      this.stepTail = dt
      if (!this.settledTick(dt)) this.updateState(dt, parts)
      else if (this.ac) for (let i = 0; i < n; i++) this.v2[i] = this.ema(this.v2[i], this.v[i] * this.v[i], dt)
      this.updateProbes(dt)
      this.time += dt
      if (this.precision) {
        this.proposedDt = Infinity
        this.lteDt = 0
      }
      return dt
    }

    this.struck = false
    this.eventful = false
    this.failures.length = 0
    this.prevV.set(this.v)
    if (this.precision) {
      this.capI0.set(this.capI)
      this.indV0.set(this.indV)
    }
    for (let k = 0; k < this.timers.length; k++) this.burst[this.timers[k]] = 0
    for (let k = 0; k < this.opamps.length; k++) this.burst[this.opamps[k]] = 0
    const latches = this.timers.length + this.opamps.length
    // Adaptive steps: a break's first step is solved again shorter while its error is too big.
    let recuts = this.precision && this.breakStep ? MAX_RECUTS : 0
    let left = dt
    for (let events = 0; ; ) {
      const controlled = this.subSpan > 0
      const span = controlled ? Math.min(left, this.subSpan) : left
      this.theta = (controlled && this.subBackward) || this.breakStep ? 1 : THETA
      this.subV.set(this.v)
      if (latches || recuts) this.arcStart.set(this.arc)
      const wasStruck: boolean = this.struck
      this.regionAtStart.set(this.rRegion)
      this.solveFrom(span, parts)
      // A regulator that started or stopped conducting cut a current off mid-step. The
      // trapezoid carries a capacitor's current over the step, so a capacitor that was being
      // charged through it would jump by i·dt/2C (a 100 nF output charging at 30 mA in 20 µs:
      // 3 V above the set point) and nothing would bring it back: the step is redone
      // backward Euler, which carries no current over.
      if (this.theta !== 1 && this.converged && (this.conductionChanged() || this.rectifierCutOff(span))) {
        this.theta = 1
        this.v.set(this.subV)
        this.solveFrom(span, parts)
      }
      if (this.opamps.length && this.converged && this.opampsTip()) {
        this.v.set(this.subV)
        this.solveFrom(span, parts)
      }
      // The first step after a change was sized on the time constants of the circuit before it.
      // The change can make one fast that was not (a switch closing a coil onto its supply takes
      // its L·G from next to nothing to tens of µs) or bring out one that a slower one hid, so the
      // step is held to the error it shows. One that did not converge shows none, and goes by the
      // time constants on the matrix it left.
      if (recuts && events === 0 && span === dt) {
        const next = this.converged ? this.nextMove(this.ratesNow()) : null
        if (!next) this.boundTaus()
        const within = next ? this.firstStepWithin(span, next) : { first: this.firstStepAfter(), reach: 0 }
        const first = within.first
        const reach = edge === undefined ? 0 : within.reach
        if (edge !== undefined) {
          if (this.edgeReach.size >= EDGES_KNOWN) this.edgeReach.clear()
          this.edgeReach.set(edge, reach)
        }
        this.edgeSpan = reach
        // A step stretched on the last such edge's word is held to that much smaller error instead:
        // edges repeat, and what each leaves adds up. At worst it is the usual first step.
        const stretched = quickest < span
        this.edgeStretched = stretched && reach >= span
        if (stretched ? reach < span : RECUT_SHARE * first < span) {
          recuts--
          dt = left = Math.max(stretched ? Math.min(first, Math.max(quickest, EDGE_SAFETY * reach)) : first, MIN_RECUT * span)
          this.stepEnd = this.time + dt / 2
          this.stepDt = dt
          this.v.set(this.subV)
          this.arc.set(this.arcStart)
          this.struck = wasStruck
          continue
        }
        recuts = 0
      }
      if (events >= TMR_MAX_EVENTS * latches || !this.converged || !this.findTimerEvent()) {
        if (span === left) break
        this.updateState(span, parts)
        if (this.precision) this.onPart?.(span)
        this.time += span
        left -= span
        this.jumped = false
        this.subSpan = this.nextSubSpan(span, dt)
        continue
      }
      events++
      this.eventful = true
      const timer = this.eventTimer
      this.arc.set(this.arcStart)
      this.struck = wasStruck
      if (this.eventFraction * span > TMR_MIN_STEP) {
        const sub = this.settleEvent(span, parts) * span
        this.updateState(sub, parts)
        if (this.precision) this.onPart?.(sub)
        this.time += sub
        left -= sub
      } else this.v.set(this.subV)
      this.switchTimer(timer, this.time)
      this.stepMask = this.switchMask(parts)
      this.subSpan = TMR_RESTART * dt
      this.subBackward = true
      this.switchedAt = this.time
      this.jumped = true
      if (left <= TMR_MIN_STEP) {
        left = 0
        this.latchLeft = true
        break
      }
    }
    this.stepTail = left
    if (left > 0) {
      const controlled = this.subSpan > 0
      this.updateState(left, parts)
      this.time += left
      if (controlled) this.subSpan = this.nextSubSpan(left, dt)
    }
    if (this.precision) {
      this.adaptiveEstimate(dt)
      this.refreshTaus()
    }
    this.theta = THETA
    for (let k = 0; k < this.timers.length; k++) {
      const i = this.timers[k]
      this.capped[i] = this.burst[i] >= TMR_MAX_EVENTS && this.timerPending(i) ? Math.min(255, this.capped[i] + 1) : 0
      if (this.capped[i] >= TMR_CAPPED_STEPS) this.burstSeen[i] = 1
    }
    this.updateProbes(dt)
    this.breakStep = false
    // Settled apart from what leaves did to it: settled at once, as it was before they did.
    if (this.precision) this.settledRun = this.settledWithin(dt, this.leafSettled && this.leafPath) ? SETTLED_STEPS : 0
    else if (this.leafSettled && this.leafPath) this.settledRun = this.settledAfter(dt, true) ? SETTLED_STEPS : 0
    else this.settledRun = this.settledAfter(dt, false) ? this.settledRun + 1 : 0
    if (this.settledRun >= SETTLED_STEPS) this.leafSettled = true
    // A full solve took every leaf's load in.
    this.leafDrift.fill(0)
    if (this.settledRun >= SETTLED_STEPS) {
      this.loadedElements = []
      for (let i = 0; i < this.rRatio.length; i++) if (this.rRatio[i] !== 0 || this.stress[i] !== 0) this.loadedElements.push(i)
    }

    if (this.ac) {
      for (let i = 0; i < n; i++) this.v2[i] = this.msPrimed ? this.ema(this.v2[i], this.v[i] * this.v[i], dt) : this.v[i] * this.v[i]
    }
    // The running averages (RMS, the eye) start from where the circuit stands after its first
    // fixed step's worth of time: adaptive steps resolve the power-on transient on the way (a
    // junction's picofarads charging), which the averages would otherwise take as their start.
    if (!this.msPrimed) {
      this.primingFor += dt
      this.msPrimed = !this.precision || this.primingFor >= DT * (1 - 1e-9)
    }
    return dt
  }

  private conductionChanged() {
    for (let k = 0; k < this.regulators.length; k++) {
      const i = this.regulators[k]
      if ((this.regionAtStart[i] === REG_OPEN) !== (this.rRegion[i] === REG_OPEN)) return true
    }
    return false
  }

  private rectifierCutOff(dt: number) {
    if (this.precision) return false
    const elements = this.net.elements
    let cut = false
    for (let k = 0; k < this.rectifiers.length && !cut; k++) {
      const i = this.rectifiers[k]
      const el = elements[i] as Extract<Resolved, { kind: "D" }>
      cut = this.diodeI[i] > CUT_OFF_CURRENT && this.vol(el.anode, this.v) < this.vol(el.cathode, this.v)
    }
    if (!cut) return false
    for (let k = 0; k < this.capacitors.length; k++) {
      const i = this.capacitors[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      if (((1 - THETA) / THETA) * Math.abs(this.capI[i]) * (dt / el.value) > TMR_KICK) return true
    }
    return false
  }

  /**
   * A pad, a switch or a source has changed. The θ-method carries each capacitor's last current
   * into the step that takes the change, and one that settled within a step still remembers a large
   * one with nothing left behind it: let go of by the pad that charged it, its node would be thrown
   * past the supply. Such a capacitor starts from what the circuit, left as it was, would have given
   * it over one more step.
   *
   * C over what its nodes see only names the candidates. It takes the nodes beside as standing
   * still, so a capacitor in parallel with another or behind a closed switch looks quick whatever
   * charges it. Two more steps of the circuit as it was tell the two apart (`SMOOTH_BEND`): a
   * current that runs on is kept, and a change elsewhere on the bench costs its capacitor nothing.
   *
   * Just after a timer's flip the matrix at hand is of a shorter step (`luDt`). Over a whole one a
   * current bends by the square of their ratio more, and what is left of one that does not run on
   * is taken to flow in the short one alone.
   */
  private restartStiffCapacitors(dt: number) {
    const elements = this.net.elements
    const { capI, rateOf, luDt, luTheta } = this
    const quick: number[] = []
    for (let k = 0; k < this.capacitors.length; k++) {
      const i = this.capacitors[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      // One that can move it by no more than counts as settled may stay, whatever it is.
      if ((1 - THETA) * dt * Math.abs(capI[i]) <= SETTLED_TAIL * el.value) continue
      const companion = el.value / (luTheta * luDt)
      const seen = Math.min(this.conductanceBeside(el.a, companion), this.conductanceBeside(el.b, companion))
      if (el.value / seen < dt) quick.push(i)
    }
    if (!quick.length) return
    for (const list of this.stores) for (const i of list) rateOf[i] = elements[i].kind === "L" ? this.indV[i] : capI[i]
    if (!this.runOn(rateOf, this.time)) {
      for (const i of quick) capI[i] = 0
      return
    }
    const next = quick.map((i) => rateOf[i])
    this.runOn(rateOf, this.time + luDt)
    const share = Math.min(1, luDt / dt)
    quick.forEach((i, k) => {
      const bend = Math.abs(capI[i] - 2 * next[k] + rateOf[i]) / (share * share)
      if (bend > SMOOTH_BEND * Math.max(Math.abs(capI[i]), Math.abs(next[k]), Math.abs(rateOf[i]))) capI[i] = share * (luTheta * next[k] + (1 - luTheta) * capI[i])
    })
  }

  private conductanceBeside(node: number, companion: number) {
    return node === GROUND ? Infinity : Math.max(this.A[node * this.size + node] - companion, GMIN)
  }

  private nextSubSpan(span: number, dt: number): number {
    const next = 2 * span
    const elements = this.net.elements
    const { A, size } = this
    const companion = (c: number) => c / (this.capTheta * span)
    const load = (node: number, c: number) => (node === GROUND ? Infinity : Math.max(A[node * size + node] - companion(c), GMIN))
    let stiff = false
    for (let k = 0; k < this.capacitors.length && !stiff; k++) {
      const i = this.capacitors[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      const settle = el.value / Math.min(load(el.a, el.value), load(el.b, el.value))
      const th = this.precision ? ADAPTIVE_CAP_THETA : THETA
      const kick = ((1 - th) / th) * Math.abs(this.capI[i]) * (next / el.value)
      stiff = settle < next && kick > TMR_KICK
    }
    this.subBackward = stiff
    if (next >= dt || this.time - this.switchedAt > TMR_CONTROLLED_STEPS * dt) {
      this.subBackward = false
      return 0
    }
    return next
  }

  private solveFrom(dt: number, parts: PartReader) {
    for (let strike = 0; strike <= MAX_STRIKES; strike++) {
      if (strike > 0) this.v.set(this.subV)
      this.converged = this.solve(dt, parts)
      if (strike === MAX_STRIKES || !this.checkStrikes(parts)) break
      this.stepMask = this.switchMask(parts)
    }
  }

  private scalePads(): boolean {
    let changed = false
    const elements = this.net.elements
    for (let k = 0; k < this.scaledPads.length; k++) {
      const i = this.scaledPads[k]
      const el = elements[i] as Pad
      const supply = this.vol(el.vddNet!, this.v) - (el.gndNet === undefined ? 0 : this.vol(el.gndNet, this.v))
      const scale = (el.ohmsAt - CMOS_VT) / Math.max(supply - CMOS_VT, 0.2)
      const steps = Math.round(Math.log(scale) / CMOS_STEP)
      if (steps === this.padSteps[i]) continue
      this.padSteps[i] = steps
      this.padMaskStale = true
      this.ohms[i] = el.ohms * Math.exp(steps * CMOS_STEP)
      changed = true
    }
    return changed
  }

  private timerMargins(el: Timer, v: Float64Array, out: Float64Array) {
    const gnd = this.vol(el.gnd, v)
    out[0] = this.vol(el.vcc, v) - gnd - NE555.operating
    out[1] = NE555.resetThreshold - (this.vol(el.reset, v) - gnd)
    out[2] = this.vol(el.lo, v) - this.vol(el.trig, v)
    out[3] = this.vol(el.thres, v) - this.vol(el.ctrl, v)
  }

  private timerState(st: number, m: Float64Array): number {
    if (m[0] <= 0) return 0
    const high = st & TMR_POWERED ? (st & TMR_HIGH) !== 0 : false
    return TMR_POWERED | (nextLatch(high, m[1] > 0, m[2] > 0, m[3] > 0) ? TMR_HIGH : 0)
  }

  private timerPending(i: number): boolean {
    this.timerMargins(this.net.elements[i] as Timer, this.v, this.marginsAt)
    return this.timerState(this.ctl[i], this.marginsAt) !== this.ctl[i]
  }

  private findTimerEvent(): boolean {
    const elements = this.net.elements
    const start = this.marginsStart
    const end = this.marginsEnd
    const at = this.marginsAt
    let best = Infinity
    for (let t = 0; t < this.timers.length; t++) {
      const i = this.timers[t]
      if (this.burst[i] >= TMR_MAX_EVENTS) continue
      const el = elements[i] as Timer
      const st = this.ctl[i]
      this.timerMargins(el, this.subV, start)
      if (this.timerState(st, start) !== st) {
        if (best > 0) {
          best = 0
          this.eventTimer = i
          this.eventMargin = -1
        }
        continue
      }
      this.timerMargins(el, this.v, end)
      for (let k = 0; k < TMR_MARGINS; k++) {
        if (start[k] > 0 === end[k] > 0) continue
        const f = start[k] / (start[k] - end[k])
        if (f >= best) continue
        for (let j = 0; j < TMR_MARGINS; j++) at[j] = j === k ? end[j] : start[j] + (end[j] - start[j]) * f
        if (this.timerState(st, at) === st) continue
        best = f
        this.eventTimer = i
        this.eventMargin = k
        this.eventFrom = start[k]
        this.eventTo = end[k]
      }
    }
    // An op amp its own feedback holds at a rail lets go where its input crosses over.
    for (let t = 0; t < this.opamps.length; t++) {
      const i = this.opamps[t]
      const st = this.ctl[i]
      if ((st !== OA_HELD_HIGH && st !== OA_HELD_LOW) || this.burst[i] >= TMR_MAX_EVENTS) continue
      const m0 = this.marginOf(i, 0, this.subV)
      if (m0 <= 0) {
        if (best > 0) {
          best = 0
          this.eventTimer = i
          this.eventMargin = -1
        }
        continue
      }
      const m1 = this.marginOf(i, 0, this.v)
      if (m1 > 0) continue
      const f = m0 / (m0 - m1)
      if (f >= best) continue
      best = f
      this.eventTimer = i
      this.eventMargin = 0
      this.eventFrom = m0
      this.eventTo = m1
    }
    this.eventFraction = best
    return best < Infinity
  }

  /** Margin `k` of an event source at the node voltages `v`: a 555's comparators, or a held op amp's input drive towards its rail. */
  private marginOf(i: number, k: number, v: Float64Array): number {
    const el = this.net.elements[i]
    if (el.kind === "OPAMP") return (this.ctl[i] === OA_HELD_HIGH ? 1 : -1) * this.opampDrive(el, v)
    this.timerMargins(el as Timer, v, this.marginsAt)
    return this.marginsAt[k]
  }

  private settleEvent(left: number, parts: PartReader): number {
    const k = this.eventMargin
    let lo = 0
    let hi = 1
    let mLo = this.eventFrom
    let mHi = this.eventTo
    const crossed = (m: number) => m > 0 === mHi > 0
    let f = this.eventFraction
    for (let round = 0; ; round++) {
      this.v.set(this.subV)
      this.arc.set(this.arcStart)
      this.solveFrom(f * left, parts)
      const m = this.marginOf(this.eventTimer, k, this.v)
      if (crossed(m)) {
        if (Math.abs(m) <= TMR_TOLERANCE || round >= TMR_REFINE) return f
        hi = f
        mHi = m
      } else {
        lo = f
        mLo = m
        if (round >= TMR_REFINE) {
          this.v.set(this.subV)
          this.arc.set(this.arcStart)
          this.solveFrom(hi * left, parts)
          return hi
        }
      }
      f = lo + (hi - lo) * (mLo / (mLo - mHi))
      if (!(f > lo && f < hi)) f = (lo + hi) / 2
    }
  }

  private switchTimer(i: number, time: number) {
    const any = this.net.elements[i]
    if (any.kind === "OPAMP") {
      // The input has crossed over: the rail lets go and the loop tips the output the other way.
      this.ctl[i] = this.ctl[i] === OA_HELD_HIGH ? OA_TIP_DOWN : OA_TIP_UP
      this.burst[i]++
      return
    }
    const el = any as Timer
    this.timerMargins(el, this.v, this.marginsAt)
    const st = this.ctl[i]
    const next = this.timerState(st, this.marginsAt)
    if (next === st) return
    const t = i * 3
    if (!(st & TMR_HIGH) && next & TMR_HIGH) {
      this.ctlT[t] = this.ctlT[t + 1]
      this.ctlT[t + 1] = time
    } else if (st & TMR_HIGH && !(next & TMR_HIGH)) this.ctlT[t + 2] = time
    this.ctl[i] = next
    if ((st ^ next) & TMR_HIGH) this.onTimer?.(el.object, (next & TMR_HIGH) !== 0, time)
    this.burst[i]++
  }

  /**
   * An open switch whose gap voltage reached its strike voltage arcs over. The solution the
   * gap reached is kept at the instant of the strike — the circuit did pass through it — so
   * the probes see the spike and anything rated below it breaks; then the step is re-solved
   * with the arc conducting. Returns whether anything struck.
   */
  private checkStrikes(parts: PartReader): boolean {
    const elements = this.net.elements
    const strikable = this.strikeElements
    let struck = false
    let worst = 1
    for (let k = 0; k < strikable.length; k++) {
      const i = strikable[k]
      const el = elements[i]
      if (el.kind !== "SW" || this.arc[i]) continue
      if (switchClosed(el.closed, parts(this.partKeys[i]))) continue
      const vd = Math.abs(this.vol(el.a, this.v) - this.vol(el.b, this.v))
      if (vd < el.strike) continue
      this.arc[i] = this.vol(el.a, this.v) - this.vol(el.b, this.v) > 0 ? 1 : 2
      struck = true
      // The gap breaks down on the way up: the state at the strike is the previous solution
      // carried this fraction of the way to the unclamped one.
      if (el.strike / vd < worst) worst = el.strike / vd
    }
    if (!struck) return false
    const n = this.net.nodes
    for (let k = 0; k < n; k++) this.strikeV[k] = this.subV[k] + (this.v[k] - this.subV[k]) * worst
    this.struck = true
    return true
  }

  private junctionsFromStart() {
    const elements = this.net.elements
    const junctions = this.junctionElements
    for (let k = 0; k < junctions.length; k++) {
      const i = junctions[k]
      const el = elements[i]
      if (el.kind === "D") {
        const nvt = el.n * VT
        const vcrit = nvt * Math.log(nvt / (Math.SQRT2 * el.is))
        this.jA[i] = Math.min(vcrit, this.vol(el.anode, this.v) - this.vol(el.cathode, this.v))
        this.jB[i] = 0
      } else if (el.kind === "Q") {
        const s = el.polarity
        this.jA[i] = Math.min(Q_VCRIT, s * (this.vol(el.b, this.v) - this.vol(el.e, this.v)))
        this.jB[i] = Math.min(Q_VCRIT, s * (this.vol(el.b, this.v) - this.vol(el.c, this.v)))
      } else if (el.kind === "TMR") this.jA[i] = this.vol(el.vcc, this.v) - this.vol(el.out, this.v)
    }
  }

  private targetsFromStart() {
    const n = this.net.nodes
    // An op amp's target starts from where the span begins, whatever a discarded trial left it at.
    for (let k = 0; k < this.opamps.length; k++) {
      const i = this.opamps[k]
      this.x[n + (this.net.elements[i] as Opamp).index] = this.oaV[i]
    }
  }

  /** One solve of the step from the current state; returns whether Newton settled. */
  private solve(dt: number, parts: PartReader): boolean {
    const { z, x, guess } = this
    this.solveDt = dt
    const n = this.net.nodes
    const elements = this.net.elements
    const junctions = this.junctionElements
    if (!this.linear) this.junctionsFromStart()
    let converged = false

    // A linear circuit has a constant matrix: factorize once and only rebuild the
    // right-hand side, which turns the per-step cost from O(n³) into O(n²).
    const mask = this.stepMask
    // The operating point last found for these switch and pad states: on a circuit with no
    // stored energy it is the answer (the same inputs give the same fixed point); on one
    // with, it is where the iteration starts, which spares it the junction limiting of a
    // cold start. A PWM dithering a pad flips between two such points every step.
    // A pulse source holds its level between edges, so its points recur: its voltage is matched as a live value.
    const memo = this.linear || this.sine || this.solveEveryStep ? undefined : this.memo.get(mask)
    if (memo !== undefined && this.memoMatches(memo)) {
      if (this.stateless) {
        this.v.set(memo.v)
        x.set(memo.x)
        this.rRegion.set(memo.region)
        this.jA.set(memo.jA)
        this.jB.set(memo.jB)
        return true
      }
      this.v.set(memo.v)
      for (let k = 0; k < junctions.length; k++) {
        const i = junctions[k]
        const el = elements[i]
        if (el.kind === "D") this.jA[i] = this.vol(el.anode, this.v) - this.vol(el.cathode, this.v)
        else if (el.kind === "Q") {
          const sg = el.polarity
          this.jA[i] = sg * (this.vol(el.b, this.v) - this.vol(el.e, this.v))
          this.jB[i] = sg * (this.vol(el.b, this.v) - this.vol(el.c, this.v))
        } else if (el.kind === "TMR") this.jA[i] = this.vol(el.vcc, this.v) - this.vol(el.out, this.v)
      }
    }
    guess.set(this.v)
    this.targetsFromStart()
    if (this.linear && this.luValid && this.luDt === dt && this.luSwitches === mask && this.luTheta === this.theta && this.luStiff === this.stiffKey) {
      z.fill(0)
      this.stampLinear(dt, parts, false, true)
      converged = this.substitute()
    } else {
      converged = this.newton(dt, parts, 0, MAX_ITER) || ((this.luValid || this.strayedSingular) && this.pseudoTransient(dt, parts))
      this.luDt = dt
      this.luTheta = this.theta
      this.luSwitches = mask
      this.luStiff = this.stiffKey
    }

    this.v.set(guess.subarray(0, n))
    if (this.linear) for (let i = 0; i < n; i++) this.v[i] = x[i]
    if (converged && !this.linear && !this.sine && !this.solveEveryStep) this.remember(mask)
    return converged
  }

  private newton(dt: number, parts: PartReader, anchored: number, iterations: number): boolean {
    const { A, z, x, guess } = this
    const n = this.net.nodes
    const elements = this.net.elements
    let converged = false
    /** Smallest error any iterate reached, and with it the `best` solution vector. */
    let bestErr = Infinity
    this.strayedSingular = false
    for (let iter = 0; iter < iterations; iter++) {
      this.frozen = iter >= MODE_FREEZE
      A.fill(0)
      z.fill(0)
      // Set when junction limiting changed a voltage: the node solution can look stable while
      // the diode operating point is still creeping up, so that iteration is never "converged".
      let clamped = false
      const limit = (vnew: number, vold: number, vt: number, vcrit: number) => {
        const v = pnjlim(vnew, vold, vt, vcrit)
        if (Math.abs(v - vnew) > ABS_TOL) clamped = true
        return v
      }
      const g = (i: number) => (i === GROUND ? 0 : guess[i])

      this.stampLinear(dt, parts, true, true)
      if (anchored > 0) for (let i = 0; i < n; i++) {
        A[this.cell(i, i)] += anchored
        z[i] += anchored * this.anchor[i]
      }

      const nonlinear = this.nonlinearElements
      for (let k = 0; k < nonlinear.length; k++) {
        const i = nonlinear[k]
        const el = elements[i]
        if (el.kind === "D") {
          const nvt = el.n * VT
          const vcrit = nvt * Math.log(nvt / (Math.SQRT2 * el.is))
          let vd = limit(g(el.anode) - g(el.cathode), this.jA[i], nvt, vcrit)
          // The breakdown is a junction of its own, mirrored and offset by Vz, and is limited as one.
          if (el.zener) vd = -limit(-vd - el.zener, -this.jA[i] - el.zener, nvt, vcrit) - el.zener
          this.jA[i] = vd
          const ef = Math.exp(Math.min(vd / nvt, diodeExpCap(vcrit / nvt)))
          let id = el.is * (ef - 1)
          let gd = (el.is / nvt) * ef
          if (el.zener) {
            // Reverse breakdown as a mirrored junction offset by Vz.
            const er = Math.exp(Math.min(-(vd + el.zener) / nvt, 80))
            id -= el.is * (er - 1)
            gd += (el.is / nvt) * er
          }
          this.addG(el.anode, el.cathode, gd)
          this.addI(el.anode, el.cathode, id - gd * vd)
        } else if (el.kind === "Q") {
          // Ebers-Moll transport model; PNP handled by mirroring voltages and currents.
          const s = el.polarity
          const vbe = limit(s * (g(el.b) - g(el.e)), this.jA[i], VT, Q_VCRIT)
          const vbc = limit(s * (g(el.b) - g(el.c)), this.jB[i], VT, Q_VCRIT)
          this.jA[i] = vbe
          this.jB[i] = vbc
          const ef = Math.exp(Math.min(vbe / VT, 80))
          const er = Math.exp(Math.min(vbc / VT, 80))
          const iF = Q_IS * (ef - 1)
          const iR = Q_IS * (er - 1)
          const ic = iF - iR - iR / Q_BR
          const ib = iF / el.beta + iR / Q_BR
          const gf = (Q_IS / VT) * ef
          const gr = (Q_IS / VT) * er
          // dIc/dVbe, dIc/dVbc, dIb/dVbe, dIb/dVbc
          const g1 = gf
          const g2 = -gr * (1 + 1 / Q_BR)
          const g3 = gf / el.beta
          const g4 = gr / Q_BR
          const ic0 = s * (ic - g1 * vbe - g2 * vbc)
          const ib0 = s * (ib - g3 * vbe - g4 * vbc)
          this.addTerm(el.c, el.b, el.e, g1)
          this.addTerm(el.c, el.b, el.c, g2)
          if (el.c !== GROUND) z[el.c] -= ic0
          this.addTerm(el.b, el.b, el.e, g3)
          this.addTerm(el.b, el.b, el.c, g4)
          if (el.b !== GROUND) z[el.b] -= ib0
          this.addTerm(el.e, el.b, el.e, -(g1 + g3))
          this.addTerm(el.e, el.b, el.c, -(g2 + g4))
          if (el.e !== GROUND) z[el.e] += ic0 + ib0
        } else if (el.kind === "REG") {
          const on = this.regEnabled(el, i, g(el.en ?? GROUND) - g(el.gnd)) && !this.regHot[i]
          if (this.regulator(i, el.in, el.out, el.gnd, n + el.index, el.value, el.dropout, el.imax, on, el.rdrop)) clamped = true
          const gq = on ? el.gq : el.gqOff
          if (gq > 0) {
            this.addTerm(el.in, el.in, el.gnd, gq)
            this.addTerm(el.gnd, el.in, el.gnd, -gq)
          }
        } else if (el.kind === "CHG") {
          const st = this.ctl[i]
          const set = Math.max(0, -x[n + el.prog]) * CHG_GAIN
          const imax = st === CHG_TRICKLING ? set * CHG_TERM : set
          if (this.regulator(i, el.in, el.bat, el.gnd, n + el.index, el.value, 0, imax, st === CHG_TRICKLING || st === CHG_CHARGING)) clamped = true
        } else if (el.kind === "BOOST") {
          if (this.boost(i, el)) clamped = true
        } else if (el.kind === "TMR") {
          if (this.timer(el, i)) clamped = true
        } else if (el.kind === "OPAMP") {
          if (this.opamp(el, i)) clamped = true
        } else if (el.kind === "M") {
          const s = el.polarity
          // Below zero Vds the roles of drain and source swap; nothing else changes.
          const swap = s * (g(el.d) - g(el.s)) < 0
          const dn = swap ? el.s : el.d
          const sn = swap ? el.d : el.s
          const vgs = s * (g(el.g) - g(sn))
          const vds = s * (g(dn) - g(sn))
          const [id, gm, gds] = this.mosfet(el, vgs, vds)
          // Drain current linearized: i = gm·(Vg − Vs) + gds·(Vd − Vs) + i0, leaving dn into sn.
          const i0 = s * (id - gm * vgs - gds * vds)
          this.addTerm(dn, el.g, sn, gm)
          this.addTerm(dn, dn, sn, gds)
          if (dn !== GROUND) z[dn] -= i0
          this.addTerm(sn, el.g, sn, -gm)
          this.addTerm(sn, dn, sn, -gds)
          if (sn !== GROUND) z[sn] += i0
        }
      }

      if (!this.factorize()) {
        this.strayedSingular = iter > 0
        break
      }
      this.substitute()

      let maxErr = 0
      for (let i = 0; i < n; i++) {
        const err = Math.abs(x[i] - guess[i]) - (ABS_TOL + REL_TOL * Math.abs(x[i]))
        if (err > maxErr) maxErr = err
        guess[i] = x[i]
      }
      if ((maxErr <= 0 && !clamped && this.breakdownsHeld()) || this.linear) {
        converged = true
        break
      }
      if (maxErr < bestErr) {
        bestErr = maxErr
        this.best.set(x)
      }
    }
    if (!converged && bestErr < Infinity) {
      x.set(this.best)
      guess.set(this.best.subarray(0, n))
    }
    return converged
  }

  /**
   * Whether every junction in breakdown stands where its tangent was drawn. The node test is a share
   * of the node's volts: at 66 V it lets a breaking-down diode be 66 mV off, and its current, an
   * exponential of 26 mV, thirteen times what the circuit gives it.
   */
  private breakdownsHeld(): boolean {
    for (const i of this.junctionElements) {
      const el = this.net.elements[i]
      if (el.kind !== "D" || !el.zener) continue
      const nvt = el.n * VT
      const now = this.vol(el.cathode, this.guess) - this.vol(el.anode, this.guess) - el.zener
      const then = -this.jA[i] - el.zener
      if (Math.abs(now - then) > JUNCTION_TOL * nvt && el.is * Math.exp(Math.min(Math.max(now, then) / nvt, 80)) >= JUNCTION_OFF) return false
    }
    return true
  }

  private pseudoTransient(dt: number, parts: PartReader): boolean {
    const n = this.net.nodes
    this.v.set(this.subV)
    this.anchor.set(this.v)
    this.guess.set(this.v)
    this.junctionsFromStart()
    this.targetsFromStart()
    let g = PSEUDO_START
    for (let k = 0; k < PSEUDO_STEPS && g > GMIN; k++) {
      if (this.newton(dt, parts, g, PSEUDO_ITER)) {
        this.anchor.set(this.guess.subarray(0, n))
        g /= PSEUDO_EASE
      } else {
        this.guess.set(this.anchor)
        if (g < PSEUDO_FLOOR) break
        g *= PSEUDO_BACKOFF
      }
    }
    return this.newton(dt, parts, 0, PSEUDO_ITER)
  }

  private addBranch(a: number, b: number, v: number, out: Float64Array) {
    this.addG(a, b, out[1])
    this.addI(a, b, out[0] - out[1] * v)
  }

  private timer(el: Timer, i: number): boolean {
    const g = (k: number) => (k === GROUND ? 0 : this.guess[k])
    const out = this.branchOut
    const st = this.ctl[i]
    const high = (st & TMR_HIGH) !== 0
    const vcc = g(el.vcc)
    const gnd = g(el.gnd)
    const supply = vcc - gnd
    quiescent(supply, high, out)
    this.addBranch(el.vcc, el.gnd, supply, out)
    if (!(st & TMR_POWERED)) return false
    let clamped = false
    if (high) {
      const raw = vcc - g(el.out)
      const drop = pnjlim(raw, this.jA[i], TMR_SOURCE_VT, TMR_SOURCE_KNEE)
      if (Math.abs(drop - raw) > ABS_TOL) clamped = true
      this.jA[i] = drop
      outputSource(drop, out)
      this.addBranch(el.vcc, el.out, drop, out)
    } else {
      const vo = g(el.out) - gnd
      outputSink(vo, supply, out)
      this.addBranch(el.out, el.gnd, vo, out)
      const vd = g(el.dis) - gnd
      dischargeSink(vd, supply, out)
      this.addBranch(el.dis, el.gnd, vd, out)
    }
    const trig = vcc - g(el.trig)
    bias(NE555.triggerBias * supplyShare(supply), trig, out)
    this.addBranch(el.vcc, el.trig, trig, out)
    const thres = g(el.thres) - gnd
    bias(NE555.thresholdBias * supplyShare(supply), thres, out)
    this.addBranch(el.thres, el.gnd, thres, out)
    const gr = (NE555.resetGrounded + NE555.resetAtSupply) / supply
    this.addI(el.vcc, el.reset, NE555.resetGrounded)
    this.addTerm(el.reset, el.reset, el.gnd, gr)
    this.addTerm(el.vcc, el.reset, el.gnd, -gr)
    return clamped
  }

  /** IN+ − IN− + VOS at the node voltages `v`: what the input stage amplifies. */
  private opampDrive(el: Opamp, v: Float64Array): number {
    return this.vol(el.inp, v) - this.vol(el.inn, v) + el.spec.vos
  }

  /**
   * The region an op amp's output target is in over a span `dt`, at the node voltages `v`.
   *
   * Free, the target integrates the drive by backward Euler — GBW · 2π volts a second per volt,
   * leaking back towards mid-supply at the open-loop pole, so that it settles at the open-loop
   * gain times the drive — no faster than the slew rate, and stops short of either rail by its
   * swing; a supply too low for any swing leaves it at mid-supply. A loop held at a rail, or
   * tipping over, decides the region instead.
   *
   * The region moves from the one the last iteration solved in (`rRegion`) to a neighbour only,
   * judged by the linear target at `v`: in the linear region that is the solution, in a
   * saturated one it is the open-loop gain on a stale drive, which would throw a negative-feedback
   * loop from rail to rail. Out of a rail or a slew it goes back to linear, and that region's own
   * solve says where it belongs.
   */
  private opampRegion(el: Opamp, i: number, v: Float64Array, dt: number): number {
    const s = el.spec
    const vcc = this.vol(el.vcc, v)
    const vee = this.vol(el.vee, v)
    const mid = (vcc + vee) / 2
    const collapsed = vcc - s.swing[0] < vee + s.swing[1]
    const top = collapsed ? mid : vcc - s.swing[0]
    const bottom = collapsed ? mid : vee + s.swing[1]
    const held = this.oaV[i]
    const up = held + s.slew * dt
    const down = held - s.slew * dt
    const st = this.ctl[i]
    if (st === OA_HELD_HIGH) return OA_HIGH
    if (st === OA_HELD_LOW) return OA_LOW
    if (st === OA_TIP_UP) return up >= top ? OA_HIGH : OA_SLEW_UP
    if (st === OA_TIP_DOWN) return down <= bottom ? OA_LOW : OA_SLEW_DOWN
    const k = dt * 2 * Math.PI * s.gbw
    const leak = k / s.gain
    const linear = (held + k * this.opampDrive(el, v) + leak * mid) / (1 + leak)
    switch (this.rRegion[i]) {
      case OA_HIGH:
        return linear >= top && up >= top ? OA_HIGH : OA_LINEAR
      case OA_LOW:
        return linear <= bottom && down <= bottom ? OA_LOW : OA_LINEAR
      case OA_SLEW_UP:
        return linear < up ? OA_LINEAR : up >= top ? OA_HIGH : OA_SLEW_UP
      case OA_SLEW_DOWN:
        return linear > down ? OA_LINEAR : down <= bottom ? OA_LOW : OA_SLEW_DOWN
    }
    if (linear > up) return up >= top ? OA_HIGH : OA_SLEW_UP
    if (linear < down) return down <= bottom ? OA_LOW : OA_SLEW_DOWN
    return linear > top ? OA_HIGH : linear < bottom ? OA_LOW : OA_LINEAR
  }

  /**
   * The row of an op amp's target T, an unknown of its own, in `region`. Linear, the backward
   * Euler step (1 + leak)·T − k·(V(IN+) − V(IN−)) − leak·(V(V+) + V(V−)) / 2 = held + k·VOS,
   * divided through by k so its entries sit beside the circuit's conductances; otherwise the value
   * a slew or a rail fixes it at. Every column is touched whatever the region, so the factor's
   * pattern stays put as it changes.
   */
  private opampTargetRow(el: Opamp, i: number, r: number, region: number, dt: number) {
    const { A, z } = this
    const s = el.spec
    const held = this.oaV[i]
    const k = dt * 2 * Math.PI * s.gbw
    const leak = k / s.gain
    let self = 1
    let input = 0
    let pos = 0
    let neg = 0
    let rhs = 0
    if (region === OA_LINEAR) {
      self = 1 + leak
      input = k
      pos = neg = -leak / 2
      rhs = held + k * s.vos
    } else if (region === OA_SLEW_UP) rhs = held + s.slew * dt
    else if (region === OA_SLEW_DOWN) rhs = held - s.slew * dt
    else if (this.vol(el.vcc, this.guess) - s.swing[0] < this.vol(el.vee, this.guess) + s.swing[1]) pos = neg = -0.5
    else if (region === OA_HIGH) {
      pos = -1
      rhs = -s.swing[0]
    } else {
      neg = -1
      rhs = s.swing[1]
    }
    const scale = region === OA_LINEAR ? Math.max(k, 1) : 1
    A[this.cell(r, r)] += self / scale
    if (el.inp !== GROUND) A[this.cell(r, el.inp)] -= input / scale
    if (el.inn !== GROUND) A[this.cell(r, el.inn)] += input / scale
    if (el.vcc !== GROUND) A[this.cell(r, el.vcc)] += pos / scale
    if (el.vee !== GROUND) A[this.cell(r, el.vee)] += neg / scale
    z[r] += rhs / scale
  }

  /**
   * One op amp for one Newton iteration: its quiescent and bias currents, its target's row, and
   * the output stage driving the target through its resistance, or held at a current limit —
   * what it sources taken from V+, what it sinks handed to V−. True when the guess put the target
   * or the output stage in another region.
   */
  /**
   * An input's bias current, `mag` while the input stage has room — PNP inputs (negative `ib`,
   * out of the pins) need the input `cm[1]` below V+, NPN ones `cm[0]` above V− — falling linearly
   * to none at the rail, where the stage has turned off; so a floating input drifts to the edge
   * of its range, not past the supply. The current and its slope against the room.
   */
  private biasAt(el: Opamp, input: number, mag: number, v: Float64Array): [number, number, number] {
    const pnp = el.spec.ib < 0
    const room = pnp ? this.vol(el.vcc, v) - this.vol(input, v) : this.vol(input, v) - this.vol(el.vee, v)
    const h = Math.max(pnp ? el.spec.cm[1] : el.spec.cm[0], BIAS_EDGE)
    if (room >= h) return [mag, 0, room]
    // Past the rail by more than its rating allows, a rail-clamped input conducts into that rail.
    const margin = pnp ? el.spec.inputs[1] : el.spec.inputs[0]
    if (el.spec.railClamp && room < -margin) return [(room + margin) / RAIL_CLAMP_OHMS, 1 / RAIL_CLAMP_OHMS, room]
    if (room <= 0) return [0, 0, room]
    return [(mag * room) / h, mag / h, room]
  }

  /** The bias current of one input linearized at the guess: from V+ into a PNP input, out of an NPN one into V−. */
  private biasStamp(el: Opamp, input: number, mag: number, guess: Float64Array) {
    const [cur, g, room] = this.biasAt(el, input, mag, guess)
    const [from, to] = el.spec.ib < 0 ? [el.vcc, input] : [input, el.vee]
    this.addI(from, to, cur - g * room)
    if (g) this.addG(from, to, g)
  }

  private opamp(el: Opamp, i: number): boolean {
    const s = el.spec
    const out = this.branchOut
    const guess = this.guess
    const r = this.net.nodes + el.index
    const dt = this.solveDt
    const vs = this.vol(el.vcc, guess) - this.vol(el.vee, guess)
    const drive = supplyDrive(s, vs)
    curveAt(s.iq, vs, out)
    out[1] = out[1] * drive + (vs > 0 && vs < s.vsMin ? out[0] / s.vsMin : 0)
    out[0] *= drive
    this.addBranch(el.vcc, el.vee, vs, out)
    const ib = s.ib * drive
    if (ib !== 0 || s.railClamp) for (const input of [el.inp, el.inn]) this.biasStamp(el, input, Math.abs(ib), guess)
    const prev = this.rRegion[i]
    const region = this.frozen ? prev : this.opampRegion(el, i, guess, dt)
    this.rRegion[i] = region
    this.opampTargetRow(el, i, r, region, dt)
    curveAt(s.source, vs, out)
    const source = out[0] * drive
    curveAt(s.sink, vs, out)
    const sink = out[0] * drive
    const demand = (this.x[r] - this.vol(el.out, guess)) / s.rout
    const was = this.oaOut[i]
    const stage = this.frozen ? was : nextStage(was, demand, source, sink)
    this.oaOut[i] = stage
    // The output current is g · (T − V(OUT)) + c.
    const g = stage === OA_DRIVEN ? 1 / s.rout : 0
    const c = stage === OA_SOURCING ? source : stage === OA_SINKING ? -sink : 0
    const io = stage === OA_DRIVEN ? demand : c
    fromPositive(io, out)
    const sp = out[0]
    const dsp = out[1]
    this.opampLeg(el.out, el, r, -1, g, c, 0)
    this.opampLeg(el.vcc, el, r, dsp, g, c, sp - dsp * io)
    this.opampLeg(el.vee, el, r, 1 - dsp, g, c, dsp * io - sp)
    return region !== prev || stage !== was
  }

  /** `scale` times the output current, g · (T − V(OUT)) + c, leaving node `row`, and `extra` amps besides. */
  private opampLeg(row: number, el: Opamp, r: number, scale: number, g: number, c: number, extra: number) {
    if (row === GROUND) return
    const { A, z } = this
    A[this.cell(row, r)] += scale * g
    if (el.out !== GROUND) A[this.cell(row, el.out)] -= scale * g
    z[row] -= scale * c + extra
  }

  /** Volts an op amp's target moves over a whole step per volt of drive. */
  private opampStepGain(el: Opamp): number {
    const k = this.stepDt * 2 * Math.PI * el.spec.gbw
    return k / (1 + k / el.spec.gain)
  }

  /**
   * How much of a change in an op amp's target comes back as drive at its inputs through the
   * circuit, as the last solve linearised it: a unit pushed into the target's row through the
   * factors moves the target by its response there and the drive by its response at the inputs,
   * and their ratio is the circuit's alone, whatever the row's own gain. Positive is positive
   * feedback.
   */
  private opampFeedback(el: Opamp): number {
    if (!this.luValid) return 0
    const unit = (this.unitRhs ??= new Float64Array(this.size))
    const resp = (this.unitOut ??= new Float64Array(this.size))
    const r = this.net.nodes + el.index
    unit.fill(0)
    unit[r] = 1
    if (!this.lu.solve(unit, resp)) return 0
    const drive = (el.inp === GROUND ? 0 : resp[el.inp]) - (el.inn === GROUND ? 0 : resp[el.inn])
    if (resp[r] !== 0) return drive / resp[r]
    return drive > 0 ? Infinity : drive < 0 ? -Infinity : 0
  }

  /**
   * After a span's solve: a free op amp left linear on a loop that tips over within a step sits
   * at an equilibrium it cannot stay at. Backward Euler damps the growing mode the amplifier
   * should follow and settles there instead; the amplifier tips the way its drive pushed it as
   * the span began — the drive at the end, less what the target's move fed back. True when one
   * tipped, for the span to be solved again.
   */
  private opampsTip(): boolean {
    let tipped = false
    const v = this.v
    for (let k = 0; k < this.opamps.length; k++) {
      const i = this.opamps[k]
      if (this.ctl[i] !== OA_FREE || this.rRegion[i] !== OA_LINEAR) continue
      const el = this.net.elements[i] as Opamp
      if (this.vol(el.vcc, v) - this.vol(el.vee, v) < el.spec.vsMin / 2) continue
      const feedback = this.opampFeedback(el)
      if (!(feedback * this.opampStepGain(el) > 1)) continue
      const start = this.opampDrive(el, v) - feedback * (this.x[this.net.nodes + el.index] - this.oaV[i])
      const up = Math.abs(start) > OA_BALANCED ? start > 0 : el.spec.vos >= 0
      this.ctl[i] = up ? OA_TIP_UP : OA_TIP_DOWN
      tipped = true
    }
    return tipped
  }

  /**
   * Where a committed span leaves an op amp's loop: one that tips over within a step is held once
   * it reaches a rail, and free again once it would not; a linear one was judged as soon as it was
   * solved (`opampsTip`). An amplifier without its supply holds nothing.
   */
  private opampLatch(el: Opamp, i: number, region: number, vs: number) {
    const st = this.ctl[i]
    if (vs < el.spec.vsMin / 2) {
      this.ctl[i] = OA_FREE
      return
    }
    if (st === OA_FREE && region === OA_LINEAR) return
    const tips = this.opampFeedback(el) * this.opampStepGain(el) > 1
    if (st === OA_FREE) {
      if (tips) this.ctl[i] = region === OA_HIGH ? OA_HELD_HIGH : region === OA_LOW ? OA_HELD_LOW : region === OA_SLEW_UP ? OA_TIP_UP : OA_TIP_DOWN
    } else if (!tips) this.ctl[i] = OA_FREE
    else if (st === OA_TIP_UP && region === OA_HIGH) this.ctl[i] = OA_HELD_HIGH
    else if (st === OA_TIP_DOWN && region === OA_LOW) this.ctl[i] = OA_HELD_LOW
  }

  /** A regulator's enable input with its hysteresis: on above `enOn`, held on down to `enOff`; always on without one. */
  private regEnabled(el: Extract<Resolved, { kind: "REG" }>, i: number, ven: number): boolean {
    if (el.en === undefined) return true
    return ven > (this.ctl[i] ? el.enOff : el.enOn)
  }

  private regulator(i: number, inN: number, outN: number, gndN: number, r: number, value: number, dropout: number, imax: number, enabled: boolean, rdrop = 0): boolean {
    const { A, z, x } = this
    const g = (k: number) => (k === GROUND ? 0 : this.guess[k])
    let clamped = false
    const vin = g(inN) - g(gndN)
    const vout = g(outN) - g(gndN)
    const iPrev = x[r]
    const avail = vin - dropout - rdrop * Math.max(0, Math.min(iPrev, imax))
    const target = Math.min(value, avail)
    const prev = this.rRegion[i]
    const regOrDrop = avail >= value - 1e-9 ? REG_REGULATE : REG_DROPOUT
    let mode: number
    if (!enabled) mode = REG_OPEN
    // Limiting is left only once the output recovers: its saturating law already gives
    // nothing when the input collapses, and it must not flip to "off" on the way there.
    else if (prev === REG_LIMIT) mode = vout >= value - 1e-3 ? regOrDrop : REG_LIMIT
    else if (avail <= 0.02) mode = REG_OPEN
    else if (prev === REG_OPEN) mode = vout < target - 2e-3 ? regOrDrop : REG_OPEN
    else if (iPrev > imax) mode = REG_LIMIT
    // Sourcing: stay on, picking regulate/dropout by what the input can give. Only a
    // regulator asked to sink, or one idle under an output held higher, switches off.
    else if (iPrev > 1e-6) mode = regOrDrop
    else if (iPrev < -1e-6 || vout > target + 2e-3) mode = REG_OPEN
    else mode = regOrDrop
    if (this.frozen && enabled) mode = prev
    if (mode !== prev) clamped = true
    this.rRegion[i] = mode
    // Through current x[r] leaves `in` and arrives at `out`.
    if (inN !== GROUND) A[this.cell(inN, r)] += 1
    if (outN !== GROUND) A[this.cell(outN, r)] -= 1
    switch (mode) {
      // vout = Vset − R·x (regulating) or vout = vin − dropout − R·x (dropout): a little
      // sag with load, so two regulators on one rail share instead of fighting.
      case REG_REGULATE:
        if (outN !== GROUND) A[this.cell(r, outN)] += 1
        if (gndN !== GROUND) A[this.cell(r, gndN)] -= 1
        A[this.cell(r, r)] += R_REG
        z[r] = value
        break
      case REG_DROPOUT:
        if (outN !== GROUND) A[this.cell(r, outN)] += 1
        if (inN !== GROUND) A[this.cell(r, inN)] -= 1
        A[this.cell(r, r)] += R_REG + rdrop
        z[r] = -dropout
        break
      case REG_LIMIT: {
        // The pass element saturating: x = imax·(1 − e^(−d/vsat)) of the headroom
        // d = vin − vout, linearized at the previous headroom and stepped at most vsat at
        // a time, the way junctions are limited. Smooth, so a limiter fed by an upstream
        // limiter settles on passing what it gets instead of demanding the impossible.
        const vsat = Math.max(dropout, 0.2)
        let d = vin - vout
        const dPrev = prev === REG_LIMIT ? this.jA[i] : d
        if (d > dPrev + vsat) {
          d = dPrev + vsat
          clamped = true
        } else if (d < dPrev - vsat) {
          d = dPrev - vsat
          clamped = true
        }
        this.jA[i] = d
        let f: number
        let gk: number
        if (d <= 0) {
          f = 0
          gk = (imax / vsat) * 0.01
        } else {
          const e = Math.exp(-d / vsat)
          f = imax * (1 - e)
          gk = Math.max(1e-6, (imax / vsat) * e)
        }
        A[this.cell(r, r)] = 1
        if (inN !== GROUND) A[this.cell(r, inN)] -= gk
        if (outN !== GROUND) A[this.cell(r, outN)] += gk
        z[r] = f - gk * d
        break
      }
      default:
        A[this.cell(r, r)] = 1
        z[r] = 0
    }
    return clamped
  }

  private boost(i: number, el: Extract<Resolved, { kind: "BOOST" }>): boolean {
    const { A, z, x } = this
    const n = this.net.nodes
    const g = (k: number) => (k === GROUND ? 0 : this.guess[k])
    const r = n + el.index
    const prev = this.rRegion[i]
    const running = prev === BOOST_REGULATE || prev === BOOST_LIMIT
    let clamped = false
    const step = (now: number, last: number) => {
      if (!running || Math.abs(now - last) <= BOOST_STEP) return now
      clamped = true
      return last + Math.sign(now - last) * BOOST_STEP
    }
    const bal = el.vcc ?? el.in
    const vi = step(g(bal) - g(el.gnd), this.jA[i])
    const vo = step(g(el.out) - g(el.gnd), this.jB[i])
    this.jA[i] = vi
    this.jB[i] = vo
    const vfb = g(el.fb) - g(el.gnd)
    const xPrev = x[r]
    const viE = Math.max(vi, 0.05)
    const up = vo > el.eff * viE
    const iinPrev = (up ? vo / (el.eff * viE) : 1) * xPrev
    const off = el.en !== undefined && g(el.en) - g(el.gnd) < BOOST_EN
    const headroom = off ? -1 : vi - el.uvlo
    const fold = headroom > 0 ? Math.exp(-headroom / BOOST_FOLD) : 1
    const limit = headroom > 0 ? el.ilim * (1 - fold) : 0
    let mode: number
    if (off) mode = BOOST_UVLO
    else if (prev === BOOST_UVLO) mode = vi < el.uvlo + BOOST_UVLO_HYST ? BOOST_UVLO : vfb < el.vref - 1e-3 ? BOOST_REGULATE : BOOST_IDLE
    else if (prev === BOOST_LIMIT) mode = vfb >= el.vref - 1e-3 && headroom > 0 ? BOOST_REGULATE : BOOST_LIMIT
    else if (prev === BOOST_IDLE) mode = vi < el.uvlo ? BOOST_UVLO : vfb < el.vref - 1e-3 ? BOOST_REGULATE : BOOST_IDLE
    else if (iinPrev > limit || headroom <= 0) mode = BOOST_LIMIT
    else if (xPrev < -1e-6 || vfb > el.vref + 1e-3) mode = BOOST_IDLE
    else mode = BOOST_REGULATE
    if (this.frozen) mode = prev
    this.rRegion[i] = mode
    if (mode === BOOST_UVLO || mode === BOOST_IDLE || (mode === BOOST_LIMIT && headroom <= 0)) {
      A[this.cell(r, r)] = 1
      z[r] = 0
      if (mode === BOOST_IDLE) this.addI(el.in, el.gnd, el.iq)
      return mode !== prev || clamped
    }
    if (el.out !== GROUND) A[this.cell(el.out, r)] -= 1
    if (el.gnd !== GROUND) A[this.cell(el.gnd, r)] += 1
    let a1 = 0
    let a2 = 1
    let a3 = 0
    if (up) {
      a1 = xPrev / (el.eff * viE)
      a2 = vo / (el.eff * viE)
      a3 = -(vo * xPrev) / (el.eff * viE * viE)
    }
    const c = iinPrev - a1 * vo - a2 * xPrev - a3 * vi
    this.boostInput(el.in, 1, el, r, a1, a2, a3, c + el.iq)
    this.boostInput(el.gnd, -1, el, r, a1, a2, a3, c + el.iq)
    if (mode === BOOST_REGULATE) {
      if (el.fb !== GROUND) A[this.cell(r, el.fb)] += 1
      if (el.gnd !== GROUND) A[this.cell(r, el.gnd)] -= 1
      A[this.cell(r, r)] += BOOST_DROOP
      z[r] = el.vref
    } else {
      const slope = (el.ilim / BOOST_FOLD) * fold
      if (el.out !== GROUND) A[this.cell(r, el.out)] += a1
      if (el.gnd !== GROUND) A[this.cell(r, el.gnd)] -= a1 + a3 - slope
      if (bal !== GROUND) A[this.cell(r, bal)] += a3 - slope
      A[this.cell(r, r)] += a2
      z[r] = limit - slope * vi - c
    }
    return mode !== prev || clamped
  }

  private boostInput(node: number, s: number, el: Extract<Resolved, { kind: "BOOST" }>, r: number, a1: number, a2: number, a3: number, c: number) {
    if (node === GROUND) return
    const { A, z } = this
    if (el.out !== GROUND) A[this.cell(node, el.out)] += s * a1
    if (el.gnd !== GROUND) A[this.cell(node, el.gnd)] -= s * (a1 + a3)
    const bal = el.vcc ?? el.in
    if (bal !== GROUND) A[this.cell(node, bal)] += s * a3
    A[this.cell(node, r)] += s * a2
    z[node] -= s * c
  }

  /** The operating points by switch/pad state, a few of the last distinct ones. */
  private readonly memo = new Map<number, OperatingPoint>()
  private frozen = false
  /**
   * Whether the last Newton iteration stopped on a singular matrix after its first: the step's
   * own matrix factorized, but an iterate linearized it into one that does not (MOSFETs flung into
   * saturation with only GMIN under a node). The anchors of `pseudoTransient` make that regular
   * again, so the step is not given up as one with a singular circuit would be.
   */
  private strayedSingular = false
  private remember(mask: number) {
    const live = this.liveElements
    const point = this.memo.get(mask) ?? {
      v: new Float64Array(this.v.length),
      x: new Float64Array(this.x.length),
      region: new Uint8Array(this.rRegion.length),
      jA: new Float64Array(this.jA.length),
      jB: new Float64Array(this.jB.length),
      live: new Float64Array(live.length),
    }
    point.v.set(this.v)
    point.x.set(this.x)
    point.region.set(this.rRegion)
    point.jA.set(this.jA)
    point.jB.set(this.jB)
    for (let k = 0; k < live.length; k++) point.live[k] = this.liveValue(live[k])
    this.memo.delete(mask)
    this.memo.set(mask, point)
    if (this.memo.size > MEMO_POINTS) this.memo.delete(this.memo.keys().next().value!)
  }
  /** The mask rounds live resistances and leaves DAC voltages out: those must match exactly. */
  private memoMatches(point: OperatingPoint): boolean {
    const live = this.liveElements
    for (let k = 0; k < live.length; k++) if (point.live[k] !== this.liveValue(live[k])) return false
    return true
  }

  private liveValue(i: number): number {
    const el = this.net.elements[i]
    if (el.kind === "V") return this.sourceOver(el, this.solveDt)
    return el.kind === "GPIO" ? this.gpioVolts[i] : this.ohms[i]
  }

  /**
   * Nodes to measure between, two entries per probe. Setting them is cheap and may happen
   * mid-run; the statistics start over whenever the pairs change.
   */
  setProbes(nodes: ArrayLike<number>) {
    let same = this.probeNodes.length === nodes.length
    for (let i = 0; same && i < nodes.length; i++) same = this.probeNodes[i] === nodes[i]
    if (same) return
    this.probeNodes = Int32Array.from(nodes as ArrayLike<number>)
    this.probeAcc = new Float64Array((nodes.length >> 1) * 4)
    this.probeLast = new Float64Array((nodes.length >> 1) * 4)
    this.probeEnd = new Float64Array(nodes.length >> 1).fill(NaN)
    this.resetProbeWindow()
    this.probeLastSamples = 0
    this.probeLastSeconds = 0
    this.resetTrace()
  }

  /** Start (or stop, with 0) collecting oscilloscope buckets of `bucket` seconds. */
  setTrace(bucket: number) {
    if (bucket === this.traceBucket) return
    this.traceBucket = bucket
    this.resetTrace()
  }

  private resetTrace() {
    const probes = this.probeNodes.length >> 1
    this.traceAcc = new Float64Array(probes * 2)
    for (let p = 0; p < probes; p++) {
      this.traceAcc[p * 2] = Infinity
      this.traceAcc[p * 2 + 1] = -Infinity
    }
    this.traceSeconds = 0
    this.traceOut = []
    this.traceSamples = []
    this.traceStart = this.time
  }

  /** Hand over the buckets finished since the last call. */
  drainTrace(): TraceChunk {
    const probes = this.probeNodes.length >> 1
    const stride = probes * 2
    const count = stride ? this.traceOut.length / stride : 0
    const chunk = {
      start: this.traceStart, bucket: this.traceBucket, count,
      data: Float32Array.from(this.traceOut), samples: Float32Array.from(this.traceSamples),
    }
    this.traceOut = []
    this.traceSamples = []
    this.traceStart += count * this.traceBucket
    return chunk
  }

  private resetProbeWindow() {
    for (let p = 0; p < this.probeAcc.length; p += 4) {
      this.probeAcc[p] = 0
      this.probeAcc[p + 1] = 0
      this.probeAcc[p + 2] = Infinity
      this.probeAcc[p + 3] = -Infinity
    }
    this.probeSeconds = 0
    this.probeSamples = 0
  }

  /**
   * Accumulate what every probe sees this step.
   *
   * Over a window rather than through a running mean: a mean that is quick enough to follow
   * the circuit still ripples at the signal's own frequency, and a decaying peak sags between
   * one cycle's crest and the next. Summing a whole window and reporting the last finished one
   * gives an exact RMS, mean and pair of extremes, refreshed a few times a second.
   */
  private updateProbes(dt: number) {
    const nodes = this.probeNodes
    if (nodes.length === 0) return
    if (this.precision) return this.updateProbesTimed(dt)
    const acc = this.probeAcc
    const tracing = this.traceBucket > 0
    const trace = this.traceAcc
    // The instant a gap struck is a real point of the waveform, if not a whole sample of it:
    // it sets the extremes so the spike shows, and nothing else.
    if (this.struck) {
      const sv = this.strikeV
      for (let p = 0; p < nodes.length >> 1; p++) {
        const d = this.vol(nodes[p * 2], sv) - this.vol(nodes[p * 2 + 1], sv)
        const s = p * 4
        if (d < acc[s + 2]) acc[s + 2] = d
        if (d > acc[s + 3]) acc[s + 3] = d
        if (tracing) {
          if (d < trace[p * 2]) trace[p * 2] = d
          if (d > trace[p * 2 + 1]) trace[p * 2 + 1] = d
        }
      }
    }
    for (let p = 0; p < nodes.length >> 1; p++) {
      const d = this.vol(nodes[p * 2], this.v) - this.vol(nodes[p * 2 + 1], this.v)
      const s = p * 4
      acc[s] += d
      acc[s + 1] += d * d
      if (d < acc[s + 2]) acc[s + 2] = d
      if (d > acc[s + 3]) acc[s + 3] = d
      if (tracing) {
        if (d < trace[p * 2]) trace[p * 2] = d
        if (d > trace[p * 2 + 1]) trace[p * 2 + 1] = d
      }
    }
    if (tracing) {
      this.traceSeconds += dt
      if (this.traceSeconds >= this.traceBucket - 1e-12) {
        for (let p = 0; p < trace.length; p += 2) {
          this.traceOut.push(trace[p], trace[p + 1])
          this.traceSamples.push(this.vol(nodes[p], this.v) - this.vol(nodes[p + 1], this.v))
          trace[p] = Infinity
          trace[p + 1] = -Infinity
        }
        this.traceSeconds -= this.traceBucket
      }
    }
    this.probeSeconds += dt
    this.probeSamples++
    // A window is a few cycles of the slowest source, and at least RMS_MIN_TAU on DC.
    if (this.probeSeconds >= Math.max(RMS_MIN_TAU, this.tau)) {
      this.probeLast.set(acc)
      this.probeLastSamples = this.probeSamples
      this.resetProbeWindow()
    }
  }

  /**
   * The probes over a step of adaptive length: each one's voltage runs straight from where the
   * last step left it to where this one does, so the window takes its mean and mean square over
   * the step (a step of a millisecond weighs fifty of 20 µs), and the oscilloscope gets a bucket
   * for every bucket length the step spans, read off that line at the bucket's edge — a long step
   * across a still circuit fills the screen instead of leaving one sample for it.
   */
  private updateProbesTimed(dt: number) {
    const nodes = this.probeNodes
    const probes = nodes.length >> 1
    const acc = this.probeAcc
    const tracing = this.traceBucket > 0
    const trace = this.traceAcc
    const end = this.probeEnd
    if (this.struck) {
      const sv = this.strikeV
      for (let p = 0; p < probes; p++) {
        const d = this.vol(nodes[p * 2], sv) - this.vol(nodes[p * 2 + 1], sv)
        const s = p * 4
        if (d < acc[s + 2]) acc[s + 2] = d
        if (d > acc[s + 3]) acc[s + 3] = d
        if (tracing) {
          if (d < trace[p * 2]) trace[p * 2] = d
          if (d > trace[p * 2 + 1]) trace[p * 2 + 1] = d
        }
      }
    }
    // A step that begins with a change starts where it ends: a node with nothing to hold it jumps
    // with the change (a capacitor's node moves, but such a step is short for it, `firstStepAfter`).
    const jumped = this.lastBreak
    for (let p = 0; p < probes; p++) {
      const d1 = this.vol(nodes[p * 2], this.v) - this.vol(nodes[p * 2 + 1], this.v)
      const d0 = jumped || Number.isNaN(end[p]) ? d1 : end[p]
      const s = p * 4
      acc[s] += ((d0 + d1) / 2) * dt
      acc[s + 1] += ((d0 * d0 + d0 * d1 + d1 * d1) / 3) * dt
      if (d1 < acc[s + 2]) acc[s + 2] = d1
      if (d1 > acc[s + 3]) acc[s + 3] = d1
    }
    if (tracing) {
      const bucket = this.traceBucket
      let into = 0
      while (this.traceSeconds + (dt - into) >= bucket - 1e-15) {
        into += bucket - this.traceSeconds
        const f = Math.min(1, into / dt)
        for (let p = 0; p < probes; p++) {
          const d1 = this.vol(nodes[p * 2], this.v) - this.vol(nodes[p * 2 + 1], this.v)
          const d0 = jumped || Number.isNaN(end[p]) ? d1 : end[p]
          const d = d0 + (d1 - d0) * f
          this.traceOut.push(Math.min(trace[p * 2], d), Math.max(trace[p * 2 + 1], d))
          this.traceSamples.push(d)
          trace[p * 2] = d
          trace[p * 2 + 1] = d
        }
        this.traceSeconds = 0
      }
      this.traceSeconds += dt - into
      for (let p = 0; p < probes; p++) {
        const d1 = this.vol(nodes[p * 2], this.v) - this.vol(nodes[p * 2 + 1], this.v)
        if (d1 < trace[p * 2]) trace[p * 2] = d1
        if (d1 > trace[p * 2 + 1]) trace[p * 2 + 1] = d1
      }
    }
    for (let p = 0; p < probes; p++) end[p] = this.vol(nodes[p * 2], this.v) - this.vol(nodes[p * 2 + 1], this.v)
    this.probeSeconds += dt
    this.probeSamples++
    if (this.probeSeconds >= Math.max(RMS_MIN_TAU, this.tau)) {
      this.probeLast.set(acc)
      this.probeLastSamples = this.probeSamples
      this.probeLastSeconds = this.probeSeconds
      this.resetProbeWindow()
    }
  }

  /** What each probe reads now, in the order the pairs were given. */
  probeReadings(): ProbeReading[] {
    // Before the first window closes the partial one still beats showing nothing.
    const done = this.probeLastSamples > 0
    const src = done ? this.probeLast : this.probeAcc
    // Adaptive steps weigh each sample by its step: the sums are over seconds, not samples.
    const count = this.precision ? (done ? this.probeLastSeconds : this.probeSeconds) : done ? this.probeLastSamples : this.probeSamples
    const out: ProbeReading[] = []
    for (let p = 0; p < this.probeNodes.length >> 1; p++) {
      const s = p * 4
      const v = this.vol(this.probeNodes[p * 2], this.v) - this.vol(this.probeNodes[p * 2 + 1], this.v)
      out.push(
        count > 0
          ? { v, rms: Math.sqrt(src[s + 1] / count), avg: src[s] / count, min: src[s + 2], max: src[s + 3] }
          : { v, rms: Math.abs(v), avg: v, min: v, max: v },
      )
    }
    return out
  }

  /** Energy-storage state, terminal currents and the operating point of every element. */
  private updateState(dt: number, parts: PartReader) {
    const { x } = this
    const n = this.net.nodes
    const elements = this.net.elements
    const tc = this.termCurrent
    tc.fill(0)
    if (this.struck) this.strikeRatings()

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      const base = i * TERM_SLOTS
      switch (el.kind) {
        case "R": {
          const vd = this.vol(el.a, this.v) - this.vol(el.b, this.v)
          const cur = vd / this.ohms[i]
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          this.record(el, i, dt, cur, vd, vd * cur)
          if (el.ptc && this.converged) this.ptcWarm(i, el.ptc, dt, cur, vd, true)
          break
        }
        case "C": {
          const vNow = this.vol(el.a, this.v) - this.vol(el.b, this.v)
          const theta = (this.precision ? this.stiff[i] : el.euler) ? 1 : this.capTheta
          const cur = (el.value / (theta * dt)) * (vNow - this.capV[i]) - ((1 - theta) / theta) * this.capI[i]
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          this.capV[i] = vNow
          this.capI[i] = cur
          this.record(el, i, dt, cur, vNow, 0)
          break
        }
        case "L": {
          const vd = this.vol(el.a, this.v) - this.vol(el.b, this.v)
          const theta = this.stiff[i] ? 1 : this.capTheta
          const cur = this.indI[i] + (dt / el.value) * (theta * vd + (1 - theta) * this.indV[i])
          this.indI[i] = cur
          this.indV[i] = vd
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          this.record(el, i, dt, cur, vd, 0)
          break
        }
        case "V": {
          const cur = x[n + el.index]
          const vs = this.sourceOver(el, dt)
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          this.record(el, i, dt, cur, vs, Math.abs(cur * vs))
          break
        }
        case "BAT": {
          // The node leak (GMIN) through an open circuit is not a load.
          const cur = Math.abs(x[n + el.index]) < BAT_LEAK ? 0 : x[n + el.index]
          const vt = this.vol(el.plus, this.v) - this.vol(el.minus, this.v)
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          this.record(el, i, dt, cur, vt, Math.abs(cur * vt))
          if (!this.converged) break
          const chem = el.chem
          const drain = -cur
          const temp = this.batT[i]
          // Coulomb counting per cell with the chemistry's rate loss — the same current through
          // every cell, so a smaller one drains faster; an exhausted cell stops at the floor.
          // The cell that matters is the one that empties first on discharge, fills first on charge.
          let worst = drain >= 0 ? -Infinity : Infinity
          for (let k = 0; k < el.cells; k++) {
            const rate = drainRate(chem, this.cellCapacity(el, i, k), drain, temp)
            if (drain >= 0 ? rate > worst : rate < worst) worst = rate
            const at = i * MAX_CELLS + k
            this.batSoc[at] = Math.max(-DEAD_SOC, this.batSoc[at] - rate * dt)
          }
          this.batThru[i] += Math.abs(drain) * dt
          // Diffusion: each RC pair charges towards drain × R with its own time constant.
          const r0 = this.batR[i]
          const pol = chem.polarization
          this.batV1[i] += ((drain * pol.r1 * r0 - this.batV1[i]) * dt) / pol.tau1
          this.batV2[i] += ((drain * pol.r2 * r0 - this.batV2[i]) * dt) / pol.tau2
          // Self-heating: the ohmic and diffusion losses warm the cell; it cools to the air through its surface.
          const heat = drain * drain * r0 + drain * (this.batV1[i] + this.batV2[i])
          this.batT[i] += ((heat - (temp - el.temp) / thermalResistance(chem, el.capacity)) * dt) / thermalMass(chem, el.capacity)
          this.batAge[i] += dt
          // Sliding window: the charge of this step goes into the bucket being filled.
          const slot = i * BAT_AVG_BUCKETS + this.batWinAt[i]
          this.batWinI[slot] += drain * dt
          this.batWinRate[slot] += worst * dt
          this.batWinFill[i] += dt
          if (this.batWinFill[i] >= BAT_AVG_BUCKET) {
            this.batWinFill[i] -= BAT_AVG_BUCKET
            this.batWinAt[i] = (this.batWinAt[i] + 1) % BAT_AVG_BUCKETS
            const next = i * BAT_AVG_BUCKETS + this.batWinAt[i]
            this.batWinI[next] = 0
            this.batWinRate[next] = 0
          }
          this.batteryState(i)
          const [lo, hi] = this.batteryCells(el, i)
          if (this.batT[i] > chem.thermal.tVent) {
            this.failWith(el, chem.thermal.fail, `reached ${this.batT[i].toFixed(0)} °C: ${chem.thermal.what}`)
          } else if (chem.chargeEfficiency === 0) {
            // A primary cell cannot take a charge: the current forced in makes gas until the seal gives.
            if (drain < 0) this.batCharged[i] -= drain * dt
            if (this.batCharged[i] > PRIMARY_CHARGE_LIMIT * el.capacity * 3600)
              this.failWith(el, "open", `charged with ${formatSI(-drain, "A")}: a primary cell, it vented`)
          } else if (chem.overcharge && hi > 1 + chem.overcharge.soc) {
            this.failWith(el, chem.overcharge.fail, `${el.cells > 1 ? "a cell " : ""}overcharged to ${formatSI(cellOcv(chem, hi), "V")}: ${chem.overcharge.what}`)
          } else if (chem.deepDischarge && lo < -chem.deepDischarge.soc) {
            this.failWith(el, "open", `${el.cells > 1 ? "a cell " : ""}discharged below ${formatSI(cellOcv(chem, 0), "V")}: ${chem.deepDischarge.what}`)
          }
          break
        }
        case "XFMR": {
          const is = x[n + el.index]
          const vs = this.vol(el.s1, this.v) - this.vol(el.s2, this.v)
          tc[this.termOf[base]] += -el.ratio * is
          tc[this.termOf[base + 1]] += el.ratio * is
          tc[this.termOf[base + 2]] += is
          tc[this.termOf[base + 3]] -= is
          // Readings are the secondary side; the power is what passes through.
          this.record(el, i, dt, is, vs, Math.abs(vs * is))
          break
        }
        case "SW": {
          const closed = switchClosed(el.closed, parts(this.partKeys[i]))
          const arcing = !closed && this.arc[i] !== 0
          const vd = this.vol(el.a, this.v) - this.vol(el.b, this.v)
          const pol = this.arc[i] === 2 ? -1 : 1
          const cur = closed ? vd / el.ron : arcing ? (vd - pol * V_ARC) / R_ARC : 0
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          // The arc goes out once the load can no longer feed it.
          if (arcing && pol * cur < ARC_HOLD) this.arc[i] = 0
          this.rRegion[i] = closed ? 1 : arcing ? 2 : 0
          this.record(el, i, dt, cur, vd, Math.abs(vd * cur))
          break
        }
        case "GPIO": {
          const st = this.gpioState[i]
          const vn = this.vol(el.node, this.v)
          const rated = el.gndNet === undefined ? vn : vn - this.vol(el.gndNet, this.v)
          const voltageMax = this.padVoltageMax(el, this.v)
          if (st === 0) {
            this.record(el, i, dt, 0, vn, 0, rated, voltageMax)
            break
          }
          const back = this.padReturnSlot(i, el, st)
          if (st === GPIO_VOLTS) {
            const cur = (vn - this.gpioVolts[i]) / R_DAC
            tc[this.termOf[base]] += cur
            if (back >= 0) tc[back] -= cur
            this.record(el, i, dt, cur, vn, Math.abs(cur * cur * R_DAC), rated, voltageMax)
            break
          }
          const r = st <= 2 ? this.ohms[i] : el.pull || R_PULL
          const high = st === 1 || st === 3
          const rail = high ? (el.vddNet !== undefined ? this.vol(el.vddNet, this.v) : el.vdd) : el.gndNet !== undefined ? this.vol(el.gndNet, this.v) : 0
          const cur = (vn - rail) / r
          tc[this.termOf[base]] += cur
          if (back >= 0) tc[back] -= cur
          this.record(el, i, dt, cur, vn, Math.abs(cur * cur * r), rated, voltageMax)
          break
        }
        case "REG": {
          const cur = x[n + el.index]
          const vin = this.vol(el.in, this.v) - this.vol(el.gnd, this.v)
          const vout = this.vol(el.out, this.v) - this.vol(el.gnd, this.v)
          const own = (this.regEnabled(el, i, el.en === undefined ? 0 : this.vol(el.en, this.v) - this.vol(el.gnd, this.v)) ? el.gq : el.gqOff) * vin
          tc[this.termOf[base]] += cur + own
          tc[this.termOf[base + 1]] -= cur
          tc[this.termOf[base + 2]] -= own
          if (this.converged && el.en !== undefined) this.ctl[i] = this.regEnabled(el, i, this.vol(el.en, this.v) - this.vol(el.gnd, this.v)) ? 1 : 0
          // A regulator's voltage rating is its input's: the output is what it makes.
          this.record(el, i, dt, cur, vout, Math.max(0, (vin - vout) * cur), vin)
          if (el.thermal && this.converged) this.regWarm(i, el.thermal, dt, this.rPower[i] + own * vin, true)
          break
        }
        case "CHG": {
          const ich = x[n + el.index]
          const iprog = Math.max(0, -x[n + el.prog])
          const vin = this.vol(el.in, this.v) - this.vol(el.gnd, this.v)
          const vb = this.vol(el.bat, this.v) - this.vol(el.gnd, this.v)
          const st = this.ctl[i]
          const sink = (pin: number | undefined, on: boolean) => (on && pin !== undefined ? (this.vol(pin, this.v) - this.vol(el.gnd, this.v)) / CHG_OD_R : 0)
          const ichrg = sink(el.chrg, st === CHG_TRICKLING || st === CHG_CHARGING)
          const istdby = sink(el.stdby, st === CHG_DONE)
          tc[this.termOf[base]] += ich
          tc[this.termOf[base + 1]] -= ich
          tc[this.termOf[base + 2]] += iprog - ichrg - istdby
          tc[this.termOf[base + 3]] -= iprog
          tc[this.termOf[base + 4]] += ichrg
          tc[this.termOf[base + 5]] += istdby
          this.rIb[i] = iprog
          this.record(el, i, dt, ich, vb, Math.max(0, (vin - vb) * ich), vin)
          if (this.converged) this.charger(el, i, dt, vin, vb, ich, iprog)
          else if (vin < CHG_UVLO - CHG_UVLO_HYST) this.ctl[i] = CHG_OFF
          break
        }
        case "PROT": {
          const vdd = this.vol(el.vdd, this.v)
          const vss = this.vol(el.vss, this.v)
          const cs = this.vol(el.cs, this.v)
          const st = this.ctl[i]
          const drive = (slot: number, pin: number, rail: number) => {
            const cur = (this.vol(pin, this.v) - this.vol(rail, this.v)) / PROT_DRIVE_R
            tc[this.termOf[base + slot]] += cur
            tc[this.termOf[base + (rail === el.vdd ? 0 : rail === el.vss ? 1 : 2)]] -= cur
          }
          drive(3, el.od, st & (PROT_DISCHARGE_OFF | PROT_OVERCURRENT_OFF) ? el.vss : el.vdd)
          drive(4, el.oc, st & PROT_CHARGE_OFF ? el.cs : el.vdd)
          if (st & PROT_OVERCURRENT_OFF) {
            tc[this.termOf[base + 2]] += (cs - vss) / el.spec.releaseR
            tc[this.termOf[base + 1]] -= (cs - vss) / el.spec.releaseR
          }
          this.rVbe[i] = cs - vss
          this.record(el, i, dt, 0, vdd - vss, 0)
          if (this.converged) this.protection(el, i, dt, vdd - vss, cs - vss)
          break
        }
        case "BOOST": {
          const xo = x[n + el.index]
          const vi = this.vol(el.vcc ?? el.in, this.v) - this.vol(el.gnd, this.v)
          const vo = this.vol(el.out, this.v) - this.vol(el.gnd, this.v)
          const mode = this.rRegion[i]
          const on = mode === BOOST_REGULATE || (mode === BOOST_LIMIT && vi > el.uvlo)
          const iin = on ? Math.max(vo / (el.eff * Math.max(vi, 0.05)), 1) * xo + el.iq : mode === BOOST_IDLE ? el.iq : 0
          const out = on ? xo : 0
          tc[this.termOf[base]] += iin
          tc[this.termOf[base + 1]] -= out
          tc[this.termOf[base + 2]] += out - iin
          this.rIb[i] = iin
          this.record(el, i, dt, out, vo, Math.max(0, vi * iin - vo * out))
          break
        }
        case "TMR":
          this.timerState555(el, i, dt, base)
          break
        case "OPAMP":
          this.opampState(el, i, dt, base)
          break
        case "D": {
          const vd = this.vol(el.anode, this.v) - this.vol(el.cathode, this.v)
          const nvt = el.n * VT
          let cur = el.is * (Math.exp(Math.min(vd / nvt, diodeExpCap(Math.log(nvt / (Math.SQRT2 * el.is))))) - 1)
          if (el.zener) cur -= el.is * (Math.exp(Math.min(-(vd + el.zener) / nvt, 80)) - 1)
          this.diodeI[i] = cur
          // What the eye makes of it, for the diodes that are lights.
          if (el.part) this.see(i, cur, dt)
          tc[this.termOf[base]] += cur
          tc[this.termOf[base + 1]] -= cur
          const across = el.anodePin === undefined || el.anodePin === el.anode ? vd : this.vol(el.anodePin, this.v) - this.vol(el.cathode, this.v)
          // Reverse voltage counts against the rating only for plain diodes; zeners are meant to break down.
          this.record(el, i, dt, cur, across, Math.abs(across * cur), el.zener ? 0 : Math.min(0, across))
          break
        }
        case "Q": {
          const s = el.polarity
          const vbe = this.vol(el.b, this.v) - this.vol(el.e, this.v)
          const vce = this.vol(el.c, this.v) - this.vol(el.e, this.v)
          const ef = Math.exp(Math.min((s * vbe) / VT, 80))
          const er = Math.exp(Math.min((s * (vbe - vce)) / VT, 80))
          const iF = Q_IS * (ef - 1)
          const iR = Q_IS * (er - 1)
          const ic = iF - iR - iR / Q_BR
          const ib = iF / el.beta + iR / Q_BR
          tc[this.termOf[base]] += s * ib
          tc[this.termOf[base + 1]] += s * ic
          tc[this.termOf[base + 2]] += -s * (ic + ib)
          this.rVbe[i] = vbe
          this.rIb[i] = ib
          this.rRegion[i] =
            s * vbe < 0.5 ? 0 : Math.abs(vce) < 0.3 ? 1 : s * (vbe - vce) > 0.5 ? 2 : 3
          // Pin to pin: the drop across the collector resistance is the part's, and so is its heat.
          const vcePin = this.vol(el.cPin, this.v) - this.vol(el.e, this.v)
          this.record(el, i, dt, ic, vcePin, Math.abs(vcePin * ic) + Math.abs(vbe * ib))
          break
        }
        case "M": {
          const s = el.polarity
          const vdsRaw = s * (this.vol(el.d, this.v) - this.vol(el.s, this.v))
          const swap = vdsRaw < 0
          const sn = swap ? el.d : el.s
          const vgs = s * (this.vol(el.g, this.v) - this.vol(sn, this.v))
          const [id, , , region] = this.mosfet(el, vgs, Math.abs(vdsRaw))
          // Current into the drain terminal; it comes out of the source. Gate draws nothing.
          const into = (swap ? -1 : 1) * s * id
          tc[this.termOf[base + 1]] += into
          tc[this.termOf[base + 2]] -= into
          this.rVbe[i] = s * (this.vol(el.g, this.v) - this.vol(el.s, this.v))
          this.rRegion[i] = swap && id > 0 ? 2 : region
          this.record(el, i, dt, into, vdsRaw, Math.abs(vdsRaw * id))
          break
        }
      }
    }
    if (this.precision && this.theta === 1) this.releaseCoils(dt)
  }

  /**
   * Adaptive steps, after the first part of one that began with a change: a coil whose current was
   * cut off in it (a transistor let go with nothing to catch the kick) shows the voltage that took,
   * hundreds of volts or thousands, and it is gone once the current is. The trapezoid would hold
   * half of it on into the next step and drive a current that is not there, so such a coil starts
   * from the voltage it has in one more part like this one. `boundTaus` cannot tell: a transistor
   * that is off looks like the resistance in its lead.
   */
  private releaseCoils(dt: number) {
    const p = this.precision!
    const elements = this.net.elements
    const inds = this.inductors
    if (!inds.some((i) => dt * Math.abs(this.indV[i]) > p.amps * (elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>).value)) return
    for (const list of this.stores) for (const i of list) this.rateOf[i] = elements[i].kind === "L" ? this.indV[i] : this.capI[i]
    const move = this.nextMove(this.rateOf)
    if (!move) return
    for (let k = 0; k < inds.length; k++) {
      const i = inds[k]
      const el = elements[i] as Extract<Resolved, { kind: "R" | "C" | "L" }>
      const then = this.indV[i] + this.vol(el.a, move) - this.vol(el.b, move)
      // As in `firstStepWithin`: one that did all but nothing of what it had to do has less of a time constant than is resolved.
      if (dt * Math.abs(then) < p.resolve * Math.abs(this.indV[i] - then)) this.indV[i] = then
    }
  }

  private timerState555(el: Timer, i: number, dt: number, base: number) {
    const tc = this.termCurrent
    const out = this.branchOut
    const st = this.ctl[i]
    const high = (st & TMR_HIGH) !== 0
    const v = this.v
    const vcc = this.vol(el.vcc, v)
    const gnd = this.vol(el.gnd, v)
    const supply = vcc - gnd
    quiescent(supply, high, out)
    const iq = out[0]
    const vo = this.vol(el.out, v) - gnd
    const vd = this.vol(el.dis, v) - gnd
    const vtrig = this.vol(el.trig, v)
    const vthres = this.vol(el.thres, v) - gnd
    const vreset = this.vol(el.reset, v) - gnd
    let source = 0
    let sink = 0
    let discharge = 0
    let trig = 0
    let thres = 0
    let reset = 0
    if (st & TMR_POWERED) {
      if (high) {
        outputSource(supply - vo, out)
        source = out[0]
      } else {
        outputSink(vo, supply, out)
        sink = out[0]
        dischargeSink(vd, supply, out)
        discharge = out[0]
      }
      bias(NE555.triggerBias * supplyShare(supply), vcc - vtrig, out)
      trig = out[0]
      bias(NE555.thresholdBias * supplyShare(supply), vthres, out)
      thres = out[0]
      reset = NE555.resetGrounded - ((NE555.resetGrounded + NE555.resetAtSupply) / supply) * vreset
    }
    tc[this.termOf[base]] += iq + source + trig + reset
    tc[this.termOf[base + 1]] -= iq + sink + discharge + thres
    tc[this.termOf[base + 2]] += sink - source
    tc[this.termOf[base + 3]] += discharge
    tc[this.termOf[base + 4]] -= trig
    tc[this.termOf[base + 5]] += thres
    tc[this.termOf[base + 6]] -= reset
    const power = iq * supply + source * (supply - vo) + sink * vo + discharge * vd + trig * (vcc - vtrig) + thres * vthres + reset * (supply - vreset)
    this.record(el, i, dt, source - sink, supply, power)
  }

  /**
   * An op amp's committed span: its terminal currents (the output current from V+ or into V−,
   * the quiescent current through, the bias currents), its dissipation, the target it ends at,
   * and where its loop now stands.
   */
  private opampState(el: Opamp, i: number, dt: number, base: number) {
    const tc = this.termCurrent
    const s = el.spec
    const out = this.branchOut
    const v = this.v
    const vcc = this.vol(el.vcc, v)
    const vee = this.vol(el.vee, v)
    const vo = this.vol(el.out, v)
    const vs = vcc - vee
    const drive = supplyDrive(s, vs)
    curveAt(s.iq, vs, out)
    const iq = out[0] * drive
    const mag = Math.abs(s.ib * drive)
    // Signed as `ib` is: into the pins positive.
    const sign = s.ib < 0 ? -1 : 1
    const ibp = s.ib === 0 && !s.railClamp ? 0 : sign * this.biasAt(el, el.inp, mag, v)[0]
    const ibn = s.ib === 0 && !s.railClamp ? 0 : sign * this.biasAt(el, el.inn, mag, v)[0]
    const target = this.x[this.net.nodes + el.index]
    const stage = this.oaOut[i]
    curveAt(stage === OA_SINKING ? s.sink : s.source, vs, out)
    const io = stage === OA_SOURCING ? out[0] * drive : stage === OA_SINKING ? -out[0] * drive : (target - vo) / s.rout
    fromPositive(io, out)
    const sp = out[0]
    const sn = sp - io
    tc[this.termOf[base]] += ibp
    tc[this.termOf[base + 1]] += ibn
    tc[this.termOf[base + 2]] -= io
    tc[this.termOf[base + 3]] += sp + iq - Math.min(0, ibp + ibn)
    tc[this.termOf[base + 4]] -= sn + iq + Math.max(0, ibp + ibn)
    this.record(el, i, dt, io, vs, sp * (vcc - vo) + sn * (vo - vee) + iq * vs)
    this.oaV[i] = target
    if (this.converged) this.opampLatch(el, i, this.rRegion[i], vs)
  }

  private opampReadout(el: Opamp, i: number): Record<string, string> {
    const s = el.spec
    const v = this.v
    const vcc = this.vol(el.vcc, v)
    const vee = this.vol(el.vee, v)
    const vs = vcc - vee
    const inp = this.vol(el.inp, v)
    const inn = this.vol(el.inn, v)
    const extra: Record<string, string> = {}
    if (vs < s.vsMin / 2) extra.Output = "no supply"
    else {
      const limited = this.oaOut[i] !== OA_DRIVEN ? ", current limited" : ""
      const held = this.ctl[i] === OA_HELD_HIGH || this.ctl[i] === OA_HELD_LOW ? ", held there by its positive feedback" : ""
      extra.Output = `${OA_REGIONS[this.rRegion[i]]}${limited}${held}`
    }
    extra["IN+ − IN−"] = formatSI(inp - inn, "V")
    if (vs < s.vsMin) extra.Supply = `below the ${formatSI(s.vsMin, "V")} minimum`
    else if (vs > s.vsMax) extra.Supply = `above the ${formatSI(s.vsMax, "V")} maximum`
    const inputs = [
      ["IN+", inp],
      ["IN−", inn],
    ] as const
    const past = inputs.filter(([, x]) => x < vee - s.inputs[0] || x > vcc + s.inputs[1] || (s.inputMax !== undefined && x - vee > s.inputMax))
    const outside = inputs.filter(([, x]) => x < vee + s.cm[0] - OA_INPUT_SLACK || x > vcc - s.cm[1] + OA_INPUT_SLACK)
    const railed = (rail: string, by: number) => (by === 0 ? rail : `${rail} ${by > 0 ? "+" : "−"} ${formatSI(Math.abs(by), "V")}`)
    if (past.length) extra.Inputs = `${past.map(([pin]) => pin).join(", ")} past the absolute maximum`
    else if (outside.length) extra.Inputs = `${outside.map(([pin]) => pin).join(", ")} outside the common-mode range, ${railed("V−", s.cm[0])} to ${railed("V+", -s.cm[1])}`
    return extra
  }

  private charger(el: Extract<Resolved, { kind: "CHG" }>, i: number, dt: number, vin: number, vb: number, ich: number, iprog: number) {
    const st = this.ctl[i]
    const at = (pin: number) => this.vol(pin, this.v) - this.vol(el.gnd, this.v)
    const enabled = el.ce === undefined || at(el.ce) > CHG_CE
    const temp = el.temp === undefined ? 0 : at(el.temp)
    const cool = temp < CHG_TEMP_OFF * vin || (temp > CHG_TEMP_LOW * vin && temp < CHG_TEMP_HIGH * vin)
    const powered = enabled && cool && (st === CHG_OFF ? vin >= CHG_UVLO && vin - vb >= CHG_WAKE : vin >= CHG_UVLO - CHG_UVLO_HYST && vin - vb >= CHG_SLEEP)
    let next = st
    if (!powered) next = CHG_OFF
    else if (st === CHG_OFF) next = vb < CHG_TRICKLE ? CHG_TRICKLING : CHG_CHARGING
    else if (st === CHG_TRICKLING) {
      if (vb >= CHG_TRICKLE) next = CHG_CHARGING
    } else if (st === CHG_CHARGING) {
      if (vb < CHG_TRICKLE - CHG_TRICKLE_HYST) next = CHG_TRICKLING
      else if (this.hold(i * 3, this.rRegion[i] === REG_REGULATE && ich < CHG_TERM * CHG_GAIN * iprog, dt, CHG_TERM_TIME)) next = CHG_DONE
    } else if (vb < el.value - CHG_RECHARGE) next = CHG_CHARGING
    if (next !== st) {
      this.ctl[i] = next
      this.ctlT[i * 3] = 0
    }
  }

  private protection(el: Extract<Resolved, { kind: "PROT" }>, i: number, dt: number, vcell: number, vcs: number) {
    let st = this.ctl[i]
    const t = i * 3
    const s = el.spec
    if (st & PROT_CHARGE_OFF) {
      if (vcell < s.overchargeRelease || (vcs > PROT_LOAD && vcell <= s.overcharge)) st &= ~PROT_CHARGE_OFF
    } else if (this.hold(t, vcell > s.overcharge, dt, s.overchargeDelay)) st |= PROT_CHARGE_OFF
    const charger = vcs < -s.charger
    if (st & PROT_DISCHARGE_OFF) {
      if (vcell > s.overdischargeRelease || (charger && vcell > s.overdischarge)) st &= ~PROT_DISCHARGE_OFF
    } else if (this.hold(t + 1, vcell < s.overdischarge, dt, s.overdischargeDelay)) st |= PROT_DISCHARGE_OFF
    if (st & PROT_OVERCURRENT_OFF) {
      if (vcs < s.overcurrent) st &= ~(PROT_OVERCURRENT_OFF | PROT_SHORTED)
    } else if (st & PROT_DISCHARGE_OFF) this.ctlT[t + 2] = 0
    else if (vcs > s.short && this.hold(t + 2, true, dt, s.shortDelay)) st |= PROT_OVERCURRENT_OFF | PROT_SHORTED
    else if (vcs <= s.short && this.hold(t + 2, vcs > s.overcurrent, dt, s.overcurrentDelay)) st |= PROT_OVERCURRENT_OFF
    this.ctl[i] = st
  }

  private hold(slot: number, cond: boolean, dt: number, delay: number): boolean {
    this.ctlT[slot] = Math.max(0, this.ctlT[slot] + (cond ? dt : -dt))
    if (this.ctlT[slot] < delay) return false
    this.ctlT[slot] = 0
    return true
  }

  /** An element past a rating works on without its ratings: on the graph nothing burns, and once is enough to say so. */
  spare(object: string, element: number) {
    this.net.elements.forEach((el, i) => {
      if (el.object !== object || el.element !== element || !el.limits) return
      el.limits = undefined
      this.limitsOf[i] = undefined
      this.stress[i] = this.rRatio[i] = this.overstressed[i] = 0
      this.rLoad[i] = -1
    })
    this.overstressElements = this.overstressElements.filter((i) => this.limitsOf[i] !== undefined)
  }

  /** Record the operating point and check it against the ratings; records a failure when it breaks. */
  private padVoltageMax(el: Pad, v: Float64Array): number | undefined {
    const lim = el.limits
    if (lim?.aboveSupply === undefined) return lim?.voltage
    const gnd = el.gndNet === undefined ? 0 : this.vol(el.gndNet, v)
    const supply = (el.vddNet === undefined ? el.vdd : this.vol(el.vddNet, v)) - gnd
    return Math.min(lim.voltage ?? Infinity, Math.max(0, supply) + lim.aboveSupply)
  }

  private record(el: Resolved, i: number, dt: number, cur: number, v: number, p: number, ratedV = v, voltageMax = this.limitsOf[i]?.voltage) {
    this.rCurrent[i] = cur
    this.rVoltage[i] = v
    this.rPower[i] = p
    this.rRated[i] = ratedV
    // A step the solver could not settle is not evidence of anything: an exponential evaluated
    // at a stray iterate reads megawatts. Such a step still shows its (flagged) numbers, but it
    // must not heat a part, break one, or poison the running averages.
    if (!this.converged) return
    let iLoad = Math.abs(cur)
    let pLoad = p
    if (this.ac) {
      if (this.msPrimed) {
        this.msI[i] = this.ema(this.msI[i], cur * cur, dt)
        this.msV[i] = this.ema(this.msV[i], v * v, dt)
        this.msP[i] = this.ema(this.msP[i], p, dt)
      } else {
        this.msI[i] = cur * cur
        this.msV[i] = v * v
        this.msP[i] = p
      }
      iLoad = Math.sqrt(this.msI[i])
      pLoad = this.msP[i]
    }
    const lim = this.limitsOf[i]
    if (!lim) {
      this.rLoad[i] = -1
      this.rRatio[i] = 0
      return
    }
    let load = lim.current !== undefined ? iLoad / lim.current : 0
    if (lim.power !== undefined && pLoad / lim.power > load) load = pLoad / lim.power
    if (voltageMax !== undefined && Math.abs(ratedV) / voltageMax > load) load = Math.abs(ratedV) / voltageMax
    if (lim.reverse !== undefined && -ratedV / lim.reverse > load) load = -ratedV / lim.reverse
    this.rLoad[i] = load

    const os = lim.overstress
    if (os) {
      if (os.surgeVoltage !== undefined && ratedV > os.surgeVoltage) {
        if (this.peaksCount || this.instant(i, dt)) return this.fail(el, lim.fail, "surge voltage", ratedV, os.surgeVoltage, "V")
      } else if (os.reverseSurge !== undefined && -ratedV > os.reverseSurge) {
        if (this.peaksCount || this.instant(i, dt)) return this.fail(el, lim.fail, "reverse voltage", -ratedV, os.reverseSurge, "V")
      }
      const over = voltageMax !== undefined && ratedV > voltageMax
      this.overstressed[i] = this.overstressTime(i, dt)
      if (this.overstressed[i] > os.seconds) {
        const [what, actual, rated] = over ? ["voltage", ratedV, voltageMax!] : ["reverse voltage", -ratedV, lim.reverse!]
        return this.failWith(el, lim.fail, `${what} ${formatSI(actual, "V")} past the ${formatSI(rated, "V")} rating for over ${formatSI(os.seconds, "s")}`)
      }
    } else {
      if (voltageMax !== undefined && Math.abs(ratedV) > voltageMax) {
        if (this.peaksCount || this.instant(i, dt)) return this.fail(el, lim.fail, "voltage", Math.abs(ratedV), voltageMax, "V")
      } else if (lim.reverse !== undefined && -ratedV > lim.reverse) {
        // Polarity: an electrolytic the wrong way round breaks down long before its rating.
        if (this.peaksCount || this.instant(i, dt)) return this.fail(el, lim.fail, "reverse voltage", -ratedV, lim.reverse, "V")
      }
    }
    if (el.kind === "SW") {
      const weldCurrent = lim.surge ?? Infinity
      const melt = Math.abs(cur) / weldCurrent
      if (this.warm(i, dt, melt * melt, lim.tau) > 1) this.weld(el, lim.fail, Math.abs(cur), weldCurrent)
      return
    }
    const heatsThroughItsBody = el.kind === "R" || el.kind === "L" || lim.slow === true
    let heating = 0
    let what = "current"
    let actual = 0
    let rated = 0
    let unit = "A"
    if (lim.current !== undefined) {
      if ((lim.surge !== undefined ? Math.abs(cur) > lim.surge : !heatsThroughItsBody && iLoad > SURGE * lim.current) && this.instant(i, dt))
        return lim.surge !== undefined ? this.fail(el, lim.fail, "surge current", Math.abs(cur), lim.surge, "A") : this.fail(el, lim.fail, "current", iLoad, lim.current, "A")
      const r = Math.abs(cur) / lim.current
      heating = this.isDiode[i] ? r : r * r
      actual = iLoad
      rated = lim.current
    }
    if (lim.power !== undefined) {
      if (!heatsThroughItsBody && pLoad > SURGE * lim.power && this.instant(i, dt)) return this.fail(el, lim.fail, "power", pLoad, lim.power, "W")
      if (Math.abs(p) / lim.power > heating) {
        heating = Math.abs(p) / lim.power
        what = "power"
        actual = pLoad
        rated = lim.power
        unit = "W"
      }
    }
    if (this.warm(i, dt, heating, lim.tau) > 1) this.fail(el, lim.fail, what, actual, rated, unit)
  }

  /**
   * Whether a rating a part breaks at at once (a surge, a voltage, a current far past its own)
   * breaks it now, past it as it is over the span from `time` of `dt`. At a fixed step, at
   * once: the step is 20 µs, and its solution has already let what is faster than that by.
   * Adaptive steps resolve that too — the inrush into a rail's capacitors through a supply's
   * 0.1 Ω, tens of amps for a microsecond — so the part breaks once it has been past the rating
   * for a fixed step's worth of time without a break.
   */
  private instant(i: number, dt: number): boolean {
    if (!this.precision) return true
    const t = this.time
    if (this.overUntil[i] < t) {
      if (this.overUntil[i] === -Infinity || this.overFor[i] === 0) this.overList.push(i)
      this.overFor[i] = 0
    }
    if (this.overUntil[i] < t + dt) {
      this.overFor[i] += dt
      this.overUntil[i] = t + dt
    }
    return this.overFor[i] >= DT * (1 - 1e-9)
  }

  private warm(i: number, dt: number, heating: number, tau: number): number {
    if (this.heatDt[i] !== dt) {
      this.heatDt[i] = dt
      this.heatShare[i] = -Math.expm1(-dt / tau)
    }
    const heat = this.stress[i] + (heating - this.stress[i]) * this.heatShare[i]
    this.stress[i] = heat
    this.rRatio[i] = heating
    return heat
  }

  private weld(el: Extract<Resolved, { kind: "SW" }>, how: "open" | "short", cur: number, weldCurrent: number) {
    this.failWith(el, how, `contacts welded: ${formatSI(cur, "A")} puts ${formatSI(cur * el.ron, "V")} across them, past the ${formatSI(weldCurrent * el.ron, "V")} that melts the contact spot`)
  }

  private fail(el: Resolved, how: "open" | "short", what: string, actual: number, rated: number, unit: string) {
    this.failWith(el, how, `${what} ${formatSI(actual, unit)} exceeds the ${formatSI(rated, unit)} rating`)
  }

  private failWith(el: Resolved, how: "open" | "short", reason: string) {
    for (const f of this.failures) if (f.object === el.object && f.damage.element === el.element) return
    this.failures.push({
      object: el.object,
      ref: el.ref,
      damage: { element: el.element, fail: how, fatal: el.limits?.fatal ?? true, reason },
    })
  }

  /**
   * Voltage ratings against the state at the instant a gap struck: the circuit was there,
   * however briefly, and a junction rated below the spike breaks down on the way up.
   */
  private strikeRatings() {
    const v = this.strikeV
    const elements = this.net.elements
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      const lim = el.limits
      const voltageMax = el.kind === "GPIO" ? this.padVoltageMax(el, v) : lim?.voltage
      if (!lim || !voltageMax) continue
      let mag: number
      switch (el.kind) {
        case "R":
        case "C":
        case "L":
          mag = Math.abs(this.vol(el.a, v) - this.vol(el.b, v))
          break
        case "D":
          if (el.zener) continue
          mag = Math.max(0, this.vol(el.cathode, v) - this.vol(el.anodePin ?? el.anode, v))
          break
        case "Q":
          mag = Math.abs(this.vol(el.cPin, v) - this.vol(el.e, v))
          break
        case "M":
          mag = Math.abs(this.vol(el.d, v) - this.vol(el.s, v))
          break
        case "GPIO":
          mag = Math.abs(this.vol(el.node, v) - (el.gndNet === undefined ? 0 : this.vol(el.gndNet, v)))
          break
        case "OPAMP":
          mag = Math.abs(this.vol(el.vcc, v) - this.vol(el.vee, v))
          break
        default:
          continue
      }
      if (mag > voltageMax) this.fail(el, lim.fail, "voltage", mag, voltageMax, "V")
    }
  }

  // --- readouts; built on demand, not on every step ---

  /** Operating point of every element, in netlist order. */
  readings(): Reading[] {
    return this.net.elements.map((el, i) => {
      const load = this.rLoad[i]
      const reading: Reading = {
        object: el.object,
        element: el.element,
        kind: el.kind,
        current: this.rCurrent[i],
        voltage: this.rVoltage[i],
        power: this.rPower[i],
        load: load < 0 ? undefined : load,
        limits: el.limits,
        hidden: el.hidden,
      }
      if (el.kind === "Q") {
        reading.extra = {
          Vbe: formatSI(this.rVbe[i], "V"),
          Ib: formatSI(this.rIb[i], "A"),
          region: BJT_REGIONS[this.rRegion[i]],
        }
      } else if (el.kind === "M") {
        reading.extra = { Vgs: formatSI(this.rVbe[i], "V"), region: MOS_REGIONS[this.rRegion[i]] }
      } else if (el.kind === "R" && el.ptc) {
        reading.extra = { state: this.ptcTripped[i] ? "tripped" : "conducting", heat: `${Math.round(this.ptcHeat[i] * 100)} %` }
      } else if (el.kind === "SW") {
        reading.extra = { state: this.rRegion[i] === 1 ? "closed" : this.rRegion[i] === 2 ? "arcing" : "open" }
      } else if (el.kind === "REG") {
        reading.extra = { mode: this.regHot[i] ? "thermal shutdown" : (REG_MODES[this.rRegion[i]] ?? "off") }
        if (el.thermal) reading.extra.Tj = `${this.regTj[i].toFixed(1)} °C`
      } else if (el.kind === "CHG") {
        const st = this.ctl[i]
        const vin = this.vol(el.in, this.v) - this.vol(el.gnd, this.v)
        const state =
          st === CHG_TRICKLING
            ? "trickle"
            : st === CHG_CHARGING
              ? this.rRegion[i] === REG_LIMIT
                ? "constant current"
                : "constant voltage"
              : st === CHG_DONE
                ? "charged"
                : vin < CHG_UVLO
                  ? "no input"
                  : "sleep"
        reading.extra = { State: state, "Set current": formatSI(this.rIb[i] * CHG_GAIN, "A") }
      } else if (el.kind === "PROT") {
        const st = this.ctl[i]
        const off = [
          st & PROT_SHORTED ? "short circuit" : st & PROT_OVERCURRENT_OFF ? "overcurrent" : "",
          st & PROT_DISCHARGE_OFF ? "over-discharge" : "",
          st & PROT_CHARGE_OFF ? "overcharge" : "",
        ].filter(Boolean)
        reading.extra = { State: off.length ? off.join(", ") : "normal", "CS drop": formatSI(this.rVbe[i], "V") }
      } else if (el.kind === "BOOST") {
        reading.extra = { mode: BOOST_MODES[this.rRegion[i]], "Input current": formatSI(this.rIb[i], "A") }
      } else if (el.kind === "TMR") {
        reading.extra = this.timerReadout(el, i)
      } else if (el.kind === "OPAMP") {
        reading.extra = this.opampReadout(el, i)
      } else if (el.kind === "V" && el.amplitude > 0) {
        reading.extra = { Frequency: formatSI(el.frequency, "Hz") }
        if (el.shape === "pulse") {
          reading.extra.Duty = `${Number((el.duty * 100).toFixed(3))} %`
          reading.extra["Pulse width"] = formatSI(el.duty / el.frequency, "s")
          if (el.delay > 0) reading.extra.Delay = formatSI(el.delay, "s")
        }
      } else if (el.kind === "XFMR") {
        reading.extra = { Ratio: `1 : ${formatSI(el.ratio, "")}` }
      } else if (el.kind === "BAT") {
        // The pack is as empty as its weakest cell and as full as its strongest.
        const [lo, hi] = this.batteryCells(el, i)
        const [avg, rate] = this.batteryAverage(i)
        let weakest = 0
        let capNow = Infinity
        for (let k = 0; k < el.cells; k++) {
          const c = this.cellCapacity(el, i, k)
          if (c < capNow) {
            capNow = c
            weakest = k
          }
        }
        const nominal = el.capacity * this.cellSize(el, weakest)
        reading.charge = Math.max(0, lo)
        reading.extra = {
          Chemistry: `${el.chem.name}, ${el.cells} × ${formatSI(el.chem.nominal, "V")}`,
          "Open-circuit": formatSI(this.batOcv[i], "V"),
          "Internal R": formatSI(this.batR[i], "Ω"),
          Polarization: formatSI(this.batV1[i] + this.batV2[i], "V"),
          Temperature: `${this.batT[i].toFixed(1)} °C`,
          Capacity: `${formatSI(capNow, "Ah")} (${Math.round((capNow / nominal) * 100)} %)`,
          ...(el.cells > 1 && el.spread > 0 ? { Cells: `${Math.round(Math.max(0, lo) * 100)} – ${Math.round(Math.max(0, hi) * 100)} %` } : {}),
          [avg < 0 ? "Charging (avg)" : "Load (avg)"]: formatSI(Math.abs(avg), "A"),
          "Time left": batteryTimeLeft(lo, hi, rate, avg, el.chem.chargeEfficiency > 0),
        }
      }
      if (this.ac) {
        reading.rms = { current: Math.sqrt(this.msI[i]), voltage: Math.sqrt(this.msV[i]), power: this.msP[i] }
      }
      return reading
    })
  }

  private timerReadout(el: Timer, i: number): Record<string, string> {
    const st = this.ctl[i]
    const gnd = this.vol(el.gnd, this.v)
    const supply = this.vol(el.vcc, this.v) - gnd
    const extra: Record<string, string> = {
      Output: !(st & TMR_POWERED) ? "off" : st & TMR_HIGH ? "high" : "low",
      Discharge: st & TMR_POWERED && !(st & TMR_HIGH) ? "on" : "off",
      Thresholds: `${formatSI(this.vol(el.lo, this.v) - gnd, "V")} / ${formatSI(this.vol(el.ctrl, this.v) - gnd, "V")}`,
    }
    const t = i * 3
    const [rise0, rise1, fall] = [this.ctlT[t], this.ctlT[t + 1], this.ctlT[t + 2]]
    const period = rise1 - rise0
    if (period > 0 && this.time - rise1 < 3 * period) {
      const high = fall > rise0 && fall < rise1 ? fall - rise0 : fall > rise1 ? fall - rise1 : NaN
      extra.Frequency = formatSI(1 / period, "Hz")
      extra.Period = formatSI(period, "s")
      if (high > 0) extra.Duty = `${((high / period) * 100).toFixed(1)} %`
    } else if (fall > rise1) extra["Last pulse"] = formatSI(fall - rise1, "s")
    if (st & TMR_POWERED && supply < NE555.minimum) extra.Supply = `below the ${formatSI(NE555.minimum, "V")} minimum`
    else if (supply > NE555.maximum) extra.Supply = `above the ${formatSI(NE555.maximum, "V")} maximum`
    const outside = (
      [
        ["TRIG", el.trig],
        ["THRES", el.thres],
        ["RESET", el.reset],
        ["CONT", el.ctrl],
      ] as const
    ).filter(([, node]) => this.vol(node, this.v) - gnd > supply + TMR_INPUT_MARGIN || this.vol(node, this.v) - gnd < -TMR_INPUT_MARGIN)
    if (outside.length) extra.Inputs = `${outside.map(([name]) => name).join(", ")} outside 0 V…VCC, the absolute maximum`
    if (this.burstSeen[i]) extra.Timing = "too fast for the solver: transitions were deferred"
    this.burstSeen[i] = 0
    return extra
  }

  /** Current leaving the net into an element, per terminal node key. */
  terminalCurrents(): Map<string, number> {
    const out = new Map<string, number>()
    for (let i = 0; i < this.termKeys.length; i++) out.set(this.termKeys[i], this.termCurrent[i])
    return out
  }

  /** Terminal current slots after the last step, and the slot of a terminal key. */
  get terminalSlots(): { current: Float64Array; index: Map<string, number>; keys: string[] } {
    return { current: this.termCurrent, index: this.termIndex, keys: this.termKeys }
  }

  private cell(row: number, col: number): number {
    const at = row * this.size + col
    this.lu.touch(at)
    return at
  }

  private factorize(): boolean {
    this.luValid = this.lu.factorize(this.A)
    this.factorizations++
    return this.luValid
  }

  private factorizations = 0
  private unitRhs: Float64Array | null = null
  private unitOut: Float64Array | null = null
  private capacitorsAt: Map<number, number[]> | null = null

  get factorizationCount(): number {
    return this.factorizations
  }

  get orderingCount(): number {
    return this.lu.orderings + (this.tailLu?.orderings ?? 0)
  }

  /**
   * Estimate the two levels a push-pull output can produce at another node. At
   * the current operating point, with the rails held steady, toggling the pad
   * changes its Norton current by VDD / Rout. Reuse the circuit factors so that
   * series resistors and other loads between the pads count too.
   */
  padLevels(index: number, at: number): { low: number; high: number } | null {
    const pad = this.net.elements[index]
    if (pad?.kind !== "GPIO" || pad.node === GROUND || at === GROUND || !this.luValid) return null
    const state = this.gpioState[index]
    if (state !== GPIO_CODE.high && state !== GPIO_CODE.low) return null
    // A virtual terminal with a fixed supply starts disconnected. Its leaf
    // can switch on without updating the factors. For board-powered drivers
    // keep the full circuit response, including the activity LED branches.
    if (pad.vddNet === undefined && this.leafOf[index] === at) {
      const low = this.leafSolve(at, this.luDt, index, GPIO_CODE.low)
      const high = this.leafSolve(at, this.luDt, index, GPIO_CODE.high)
      if (Number.isFinite(low) && Number.isFinite(high)) return { low, high }
    }
    const vdd = pad.vddNet === undefined ? pad.vdd : this.vol(pad.vddNet, this.v)
    const gnd = pad.gndNet === undefined ? 0 : this.vol(pad.gndNet, this.v)
    const rhs = (this.unitRhs ??= new Float64Array(this.size))
    const out = (this.unitOut ??= new Float64Array(this.size))
    rhs.fill(0)
    rhs[pad.node] = (vdd - gnd) / this.ohms[index]
    if (!this.lu.solve(rhs, out)) return null
    const low = this.v[at] - (state === GPIO_CODE.high ? out[at] : 0)
    return { low, high: low + out[at] }
  }

  drawnFrom(index: number, end: number): number {
    const el = this.net.elements[index]
    const amps = el.kind === "Q" ? el.polarity * (this.rCurrent[index] + end * this.rIb[index]) : this.rCurrent[index]
    return end ? -amps : amps
  }

  sourceAt(node: number): { ohms: number; farads: number } | null {
    if (node === GROUND || !this.luValid || !(this.luDt > 0)) return null
    const unit = (this.unitRhs ??= new Float64Array(this.size))
    const out = (this.unitOut ??= new Float64Array(this.size))
    unit.fill(0)
    unit[node] = 1
    if (!this.lu.solve(unit, out) || !(out[node] > 0)) return null
    if (!this.capacitorsAt) {
      this.capacitorsAt = new Map()
      this.net.elements.forEach((el, i) => {
        if (el.kind !== "C") return
        for (const end of [el.a, el.b]) if (end !== GROUND) this.capacitorsAt!.set(end, [...(this.capacitorsAt!.get(end) ?? []), i])
      })
    }
    let farads = 0
    let companion = 0
    for (const i of this.capacitorsAt.get(node) ?? []) {
      const el = this.net.elements[i]
      if (el.kind !== "C") continue
      farads += el.value
      companion += this.precision ? this.capG[i] : el.value / ((el.euler ? 1 : this.theta) * this.luDt)
    }
    const conductance = 1 / out[node] - companion
    return { ohms: conductance > 0 ? 1 / conductance : Infinity, farads }
  }

  private substitute(): boolean {
    return this.luValid && this.lu.solve(this.z, this.x)
  }
}

export type { Resolved }

export function currentEnds(el: Resolved): [number, number] | null {
  switch (el.kind) {
    case "R":
    case "SW":
      return [el.a, el.b]
    case "V":
      return [el.plus, el.minus]
    case "D":
      return [el.anode, el.cathode]
    case "Q":
      return [el.c, el.e]
    case "M":
      return [el.d, el.s]
    default:
      return null
  }
}

/** The nodes an element's terminals are on. */
function nodesOf(el: Resolved): (number | undefined)[] {
  switch (el.kind) {
    case "R":
    case "C":
    case "L":
    case "SW":
      return [el.a, el.b]
    case "V":
    case "BAT":
      return [el.plus, el.minus]
    case "XFMR":
      return [el.p1, el.p2, el.s1, el.s2]
    case "D":
      return [el.anode, el.cathode, el.anodePin]
    case "Q":
      return [el.b, el.c, el.e, el.cPin]
    case "M":
      return [el.g, el.d, el.s]
    case "GPIO":
      return [el.node, el.vddNet, el.gndNet]
    case "REG":
      return [el.in, el.out, el.gnd, el.en]
    case "CHG":
      return [el.in, el.bat, el.gnd, el.progNet, el.chrg, el.stdby, el.ce, el.temp]
    case "PROT":
      return [el.vdd, el.vss, el.cs, el.od, el.oc]
    case "BOOST":
      return [el.in, el.out, el.gnd, el.fb, el.vcc, el.en]
    case "TMR":
      return [el.vcc, el.gnd, el.trig, el.thres, el.ctrl, el.lo, el.reset, el.out, el.dis]
    case "OPAMP":
      return [el.inp, el.inn, el.out, el.vcc, el.vee]
  }
}

/**
 * Leaf nodes and their elements: a pad's node with only fixed resistors, capacitors and pads on
 * it, whose resistors and capacitors end on ground or on a node that is not
 * a leaf candidate. Everything a leaf carries then flows through its rails.
 */
function findLeaves(net: Netlist): (Int32Array | null)[] {
  const on: number[][] = Array.from({ length: net.nodes }, () => [])
  net.elements.forEach((el, i) => {
    for (const node of new Set(nodesOf(el))) if (node !== undefined && node !== GROUND) on[node].push(i)
  })
  const fits = (node: number, i: number) => {
    const el = net.elements[i]
    return ((el.kind === "R" && !el.live) || el.kind === "C") ? el.a !== el.b : el.kind === "GPIO" && el.node === node && el.vddNet !== node && el.gndNet !== node
  }
  // A pad on it is what makes a leaf: a node of resistors and capacitors alone may be slow (a capacitor behind its ESR).
  const candidate = on.map((els, node) => els.some((i) => net.elements[i].kind === "GPIO") && els.every((i) => fits(node, i)))
  const other = (el: Resolved, node: number) => (el.kind === "R" || el.kind === "C" ? (el.a === node ? el.b : el.a) : GROUND)
  return on.map((els, node) => {
    if (!candidate[node]) return null
    for (const i of els) {
      const o = other(net.elements[i], node)
      if (o !== GROUND && candidate[o]) return null
    }
    return Int32Array.from(els)
  })
}
