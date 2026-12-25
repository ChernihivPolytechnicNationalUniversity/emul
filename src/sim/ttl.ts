/**
 * 74LS low-power Schottky TTL for the digital-logic labs: the 7400, 7404, 7408, 7432 and 7486
 * gates, the 7474 and 7476 flip-flops, the 7490 and 7493 counters and the 7447 BCD-to-seven-
 * segment decoder, each after its TI datasheet (the component file cites them page by page) and
 * TI's "Designing With Logic" (SDYA009C) for what the datasheets leave to the family.
 *
 * Like the 74HC595, a chip is a digital part with a supply of its own: the loop hands it every
 * level on its input nets with its time, and it answers with drives that carry the datasheet's
 * typical propagation delay. What makes it TTL:
 *
 * - An input left open reads high (SDYA009C §3). Its analog model is the datasheets' equivalent
 *   input (a pull-up behind a Schottky diode into a node clamped two base-emitter drops above
 *   ground), so an open input floats near 1.2 V and a resistor to ground has to be small to pull
 *   it low; on a net nothing drives the chip reads the voltage against the family's threshold,
 *   about 1.1 V (SDYA009C §3).
 * - The chip works from about 3.5 V (SDYA009C §2.2) and warns outside 4.75–5.25 V.
 * - An output changes a propagation delay after its cause, and a pulse shorter than that delay
 *   never reaches the pin (the pending edge is withdrawn), as a gate's inertia swallows it.
 */

import type { DigitalEdge, DigitalPart } from "./digital-part"
import { formatSI } from "./units"

/** The parts, by component definition id. */
export const TTL_DEFS = {
  "74ls00": "74LS00",
  "74ls08": "74LS08",
  "74ls32": "74LS32",
  "74ls86": "74LS86",
  "74ls04": "74LS04",
  "74ls74": "74LS74",
  "74ls76": "74LS76",
  "74ls90": "74LS90",
  "74ls93": "74LS93",
  "74ls47": "74LS47",
} as const satisfies Record<string, string>

export type TtlPart = (typeof TTL_DEFS)[keyof typeof TTL_DEFS]

/** The model elements that carry the supply current in and out: the first two of every part's model. */
export const TTL_LINKS = { vcc: 0, gnd: 1 } as const

export const ttlOfDef = (def: string): TtlPart | undefined => (Object.hasOwn(TTL_DEFS, def) ? TTL_DEFS[def as keyof typeof TTL_DEFS] : undefined)

/** Each sheet's recommended operating conditions; the SN74LS76A's prints 5.75 V (SDLS121 p6). */
export const lsSupply = (part: TtlPart): readonly [min: number, max: number] => (part === "74LS76" ? [4.75, 5.75] : [4.75, 5.25])
/** "TTL devices attain stability with a supply voltage of about 3.5 V" (SDYA009C §2.2); off a little lower, so a sagging rail does not chatter. */
export const LS_POWER_ON = 3.5
const LS_POWER_OFF = 3.2
/** VIL max and VIH min (recommended operating conditions). */
export const LS_VIL = 0.8
export const LS_VIH = 2
/** Where an input switches: typically 1.0 V (Motorola DL121 table 2-1), about 1.1 V (SDYA009C §3). */
export const LS_THRESHOLDS: [falling: number, rising: number] = [1.0, 1.05]
/** Where the input circuit rests with nothing on the pin, from the 7474's D to the 7490's CKB. */
export const LS_FLOATING: readonly [number, number] = [1.14, 1.3]
const MEASURING_LINKS_DROP = 0.01
/** The lowest DC input voltage (Motorola DL121 p. 3-6): below it the clamp diode carries milliamps. */
const LS_VI_MIN = -0.5

/**
 * The totem-pole output the component file builds (SDYA009C Table 2's SN74LS00: about 3.5 V behind
 * 100 Ω, 35 mA into a short): a pull-up resistor and the Darlington's two base-emitter drops to the
 * switch's high side, the switch itself, a bleed keeping the pull-up biased; and the load ratings
 * of every SN74LS sheet's recommended operating conditions.
 */
export const LS_OUTPUT = { pullUp: 56, darlington: { vf: 1.65, emission: 2 }, switchOhms: 44, bleed: 180e3, ioh: 0.4e-3, iol: 8e-3 } as const

const THERMAL_VOLTAGE = 0.025852
/** What a high output sources when its pin sits at `v`: the output stage's curve, inverted. */
function sourced(vcc: number, v: number): number {
  const { pullUp, darlington, switchOhms, bleed } = LS_OUTPUT
  const stage = (i: number) => vcc - pullUp * i - (darlington.vf + darlington.emission * THERMAL_VOLTAGE * Math.log(i / 0.01))
  const intoPin = (i: number) => i - stage(i) / bleed
  const atPin = (i: number) => stage(i) - switchOhms * intoPin(i)
  let lo = 1e-7
  let hi = 0.2
  if (atPin(lo) <= v) return 0
  for (let k = 0; k < 40; k++) {
    const mid = Math.sqrt(lo * hi)
    if (atPin(mid) > v) lo = mid
    else hi = mid
  }
  return Math.max(0, intoPin(lo))
}

const WARNING_HOLD = 0.25
const STUCK_STEPS = 50
const STABLE = 40e-6
/** Two edges this close are one instant: the loop delivers same-time edges one after another. */
const SAME = 1e-12

/** A reading without trailing zeros: "10 ns", "25 MHz", "1.24 V". */
const si = (v: number, unit: string) => formatSI(v, unit).replace(/\.(\d*?)0+ /, (_, d: string) => (d ? `.${d} ` : " "))
const volts = (v: number) => si(Math.round(v * 1e3) / 1e3, "V")

export type TtlRow = { label: string; value: string }

export type TtlSnapshot = {
  part: TtlPart
  powered: boolean
  vcc: number
  /** Input levels as the chip reads them, in pin order; an open input reads high. */
  inputs: { pin: string; label: string; level: boolean; open: boolean }[]
  /** What each output drives: high, low, or nothing (unpowered, or an open collector off). */
  outputs: { pin: string; label: string; level: boolean | null }[]
  /** What a sequential part holds (a flip-flop's Q, a counter's count, the decoder's digit). */
  state: TtlRow[]
  warnings: string[]
}

/** A pin as the chip names it: an active-low one with its bar ("/CLR"), the rest as they are; `iol` where an output may sink more than 8 mA. */
export type TtlPin = { id: string; label?: string; activeLow?: boolean; iol?: number; pulledUp?: boolean }

type Watch = { inBand: number; floating: number; against: number }

/**
 * The shared part of every LS chip: supply, input levels, warnings, and outputs that change a
 * delay after their cause. A chip says what its outputs should be (`settle`) and what an edge on
 * an input does (`edge`); the base does the rest.
 */
export abstract class TtlChip implements DigitalPart {
  readonly object: string
  readonly part: TtlPart
  readonly pins: readonly string[]
  readonly outputs: readonly string[]
  readonly supply = { vcc: "$vcc", gnd: "$gnd" }
  readonly out: DigitalEdge[] = []
  protected powered = false
  protected vcc = 0
  protected time = 0
  protected poweredAt = -Infinity
  private powerUps = 0
  private seed = 0
  protected readonly level = new Map<string, boolean>()
  /** When each input took its present level (−∞: at power-up, or before). */
  protected readonly changedAt = new Map<string, number>()
  /** When the level an input has just left began: a pulse's width is the time since. */
  protected readonly heldSince = new Map<string, number>()
  /** The level an input had before its last change: what a clock edge at the same instant still sees. */
  protected readonly before = new Map<string, boolean>()
  private readonly inputPins: readonly TtlPin[]
  private readonly outputPins: readonly TtlPin[]
  private readonly isInput: ReadonlySet<string>
  /** Per output: the newest level planned, when it lands, and the level before it. */
  private readonly planned = new Map<string, boolean | null>()
  private readonly plannedAt = new Map<string, number>()
  private readonly plannedFrom = new Map<string, boolean | null>()
  private readonly open = new Set<string>()
  private readonly watch = new Map<string, Watch>()
  /** This sense and the one before: the voltages read now were solved over the time between. */
  private sensedAt = -Infinity
  private sensedBefore = -Infinity
  /** Per output, steps in a row it has been loaded past its rating. */
  private readonly loaded = new Map<string, number>()
  private readonly warnings = new Map<string, { text: string; at: number }>()

  constructor(object: string, part: TtlPart, inputs: readonly TtlPin[], outputs: readonly TtlPin[]) {
    this.object = object
    this.part = part
    this.inputPins = inputs
    this.outputPins = outputs
    this.isInput = new Set(inputs.map((p) => p.id))
    // A pin both read and driven (the 7447's BI/RBO) is listed once.
    this.pins = [...new Set([...inputs.map((p) => p.id), ...outputs.map((p) => p.id)])]
    this.outputs = outputs.map((p) => p.id)
  }

  configure() {}

  reset() {
    this.powered = false
    this.vcc = 0
    this.time = 0
    this.poweredAt = -Infinity
    for (const { id } of this.inputPins) {
      this.level.set(id, true)
      this.before.set(id, true)
      this.changedAt.set(id, -Infinity)
      this.heldSince.set(id, -Infinity)
    }
    for (const { id } of this.outputPins) {
      this.planned.set(id, null)
      this.plannedAt.set(id, -Infinity)
      this.plannedFrom.set(id, null)
    }
    this.out.length = 0
    this.sensedAt = -Infinity
    this.sensedBefore = -Infinity
    this.open.clear()
    this.watch.clear()
    this.loaded.clear()
    this.warnings.clear()
    this.clear(0)
  }

  drive(pin: string): boolean | null {
    return this.planned.get(pin) ?? null
  }

  thresholds(): [falling: number, rising: number] {
    return LS_THRESHOLDS
  }

  /** The live supply load (`icc`): the current the chip draws besides what its input and output models carry. */
  analog(key: string): number | undefined {
    if (key !== "icc") return undefined
    const amps = this.powered ? this.supplyCurrent() : 0
    return amps > 0 ? Math.max(this.vcc, LS_POWER_ON) / amps : 1e9
  }

  burn() {
    this.powered = false
    this.update(this.time)
  }

  snapshot(): TtlSnapshot {
    const warnings: string[] = []
    for (const { text, at } of this.warnings.values()) if (this.time - at <= WARNING_HOLD) warnings.push(text)
    return {
      part: this.part,
      powered: this.powered,
      vcc: this.vcc,
      inputs: this.inputPins.map((p) => ({ pin: p.id, label: this.label(p.id), level: this.level.get(p.id)!, open: this.open.has(p.id) })),
      outputs: this.outputPins.map((p) => ({ pin: p.id, label: this.label(p.id), level: this.planned.get(p.id) ?? null })),
      state: this.powered ? this.rows() : [],
      warnings,
    }
  }

  senseSupply(vcc: number, read: (pin: string) => number, time: number) {
    this.time = Math.max(this.time, time)
    if (time > this.sensedAt + SAME) {
      this.sensedBefore = this.sensedAt
      this.sensedAt = time
    }
    this.vcc = vcc
    if (!this.powered && vcc >= LS_POWER_ON) this.powerUp(time)
    else if (this.powered && vcc < LS_POWER_OFF) {
      this.powered = false
      this.update(time)
    }
    if (!this.powered) return
    const [min, max] = lsSupply(this.part)
    if (vcc < min - MEASURING_LINKS_DROP) this.warn("supply", `VCC ${volts(vcc)} is below the ${volts(min)} minimum: TTL only steadies at about 3.5 V and is fully working near 4 V`, time)
    else if (vcc > max) this.warn("supply", `VCC ${volts(vcc)} is above the ${volts(max)} maximum`, time)
    const [falling, rising] = LS_THRESHOLDS
    const wired = (pin: string) => !Number.isNaN(read(pin))
    for (const { id, pulledUp } of this.inputPins) {
      const v = read(id)
      if (Number.isNaN(v)) {
        this.open.add(id)
        if (!this.mayFloat(id) && this.inUse(id, wired))
          this.warn(`open ${id}`, `${this.label(id)} is not connected: an open TTL input reads high, but TI asks for every unused input to be tied high or low`, time)
        continue
      }
      this.open.delete(id)
      const w = this.watch.get(id) ?? { inBand: 0, floating: 0, against: 0 }
      const floats = !pulledUp && v > LS_FLOATING[0] && v < LS_FLOATING[1]
      w.floating = floats ? w.floating + 1 : 0
      w.inBand = !floats && v > LS_VIL && v < LS_VIH ? w.inBand + 1 : 0
      const held = this.level.get(id)!
      const against = held ? v < falling : v > rising
      w.against = against && time - this.changedAt.get(id)! >= STABLE ? w.against + 1 : 0
      this.watch.set(id, w)
      if (w.against >= 2) {
        this.warn(`against ${id}`, `${this.label(id)} is driven ${held ? "high" : "low"} but sits at ${volts(v)}, which this chip reads as ${held ? "low" : "high"}`, time)
        w.against = 0
        this.input(id, !held, time)
      }
      if (w.floating >= STUCK_STEPS && !this.mayFloat(id))
        this.warn(`float ${id}`, `${this.label(id)} sits at ${volts(v)}, where an open TTL input floats: it reads high but picks up noise; drive it, or tie it high or low`, time)
      if (v < LS_VI_MIN)
        this.warn(`below ${id}`, `${this.label(id)} is pulled down to ${volts(v)}: its clamp diode conducts, and a few milliamps for more than 500 ns can upset the chip; keep inputs above ${volts(LS_VI_MIN)}`, time)
      if (w.inBand >= STUCK_STEPS)
        this.warn(`band ${id}`, `${this.label(id)} at ${volts(v)} sits between VIL ${volts(LS_VIL)} and VIH ${volts(LS_VIH)}: the level is undefined on a real part`, time)
      else if (w.inBand >= 2) this.warn(`slow ${id}`, `${this.label(id)} spends more than one solver step between VIL and VIH; TTL wants an edge faster than 15 ns/V, and a slow clock edge can count twice`, time)
    }
    this.senseOutputs(read, time)
  }

  input(pin: string, level: boolean, time: number) {
    if (!this.isInput.has(pin)) return
    const was = this.level.get(pin)!
    if (was === level) return
    // A level timed before the chip came up (found along the step it powered up in) is taken at power-up.
    if (this.powered && time < this.poweredAt) time = this.poweredAt
    this.before.set(pin, was)
    this.heldSince.set(pin, this.changedAt.get(pin)!)
    this.level.set(pin, level)
    // A read against the old level says nothing about the new one.
    const w = this.watch.get(pin)
    if (w) w.against = 0
    this.time = Math.max(this.time, time)
    const settling = !this.powered || time <= this.poweredAt
    this.changedAt.set(pin, settling ? -Infinity : time)
    if (!this.powered) return
    if (settling) this.clear(this.seed)
    else this.edge(pin, level, time)
    this.settle(time, pin)
  }

  // --- for the chips ------------------------------------------------------------------------

  /** Power-on state of a sequential part (`seed` differs chip to chip and power-up to power-up). */
  protected abstract clear(seed: number): void
  /** An input changed (not at power-up): clock edges, timing checks. */
  protected abstract edge(pin: string, level: boolean, time: number): void
  /** Plan every output from the inputs and the state, the change caused by `cause` (absent at power-up). */
  protected abstract settle(time: number, cause?: string): void
  /** The supply current not carried by the input and output models, for the outputs as they are now. */
  protected abstract supplyCurrent(): number
  /** What the inspector lists beside the pins. */
  protected rows(): TtlRow[] {
    return []
  }
  /**
   * Checks on the outputs after a solver step: a totem-pole output sourcing more than its 0.4 mA
   * or sinking more than its 8 mA (the decoder's open collectors check their own).
   */
  protected senseOutputs(read: (pin: string) => number, time: number) {
    for (const { id, iol = LS_OUTPUT.iol } of this.outputPins) {
      const v = read(id)
      const level = this.steady(id)
      if (Number.isNaN(v) || level == null) continue
      const amps = level ? sourced(this.vcc, v) : v / LS_OUTPUT.switchOhms
      const rated = level ? LS_OUTPUT.ioh : iol
      const over = amps > rated * 1.05
      const n = over ? (this.loaded.get(id) ?? 0) + 1 : 0
      this.loaded.set(id, n)
      if (n < 2) continue
      if (level)
        this.warn(`load ${id}`, `${this.label(id)} sources about ${si(amps, "A")}, over the ${si(rated, "A")} a TTL output is rated to source: its high level sags to ${volts(v)}. TTL lights an LED from +5 V into a low output`, time)
      else this.warn(`load ${id}`, `${this.label(id)} sinks about ${si(amps, "A")}, over its ${si(rated, "A")} rating: its low level rises to ${volts(v)}; a larger series resistor brings it down`, time)
    }
  }
  /** Whether an input belongs to something in use: its unit's output is wired. */
  protected inUse(_pin: string, wired: (pin: string) => boolean): boolean {
    return this.outputs.some(wired)
  }
  /** Inputs the datasheet lets float: the 7447's RBI and BI/RBO, "open or held at a high logic level" (SDLS111 p3, note 1). */
  protected mayFloat(_pin: string): boolean {
    return false
  }

  protected high(pin: string) {
    return this.level.get(pin)!
  }

  /** The level `pin` had at `time`: its old level when it changed at that instant. */
  protected levelAt(pin: string, time: number): boolean {
    return this.changedAt.get(pin)! >= time - SAME ? this.before.get(pin)! : this.level.get(pin)!
  }

  /** What an output drives, the newest plan. */
  protected driving(pin: string): boolean | null {
    return this.planned.get(pin) ?? null
  }

  /**
   * What an output has driven since before the previous sense, or undefined while it changes (or
   * a change is on its way): the pin's voltage read now was solved from the drive before it, so
   * a load is judged a sense later.
   */
  protected steady(pin: string): boolean | null | undefined {
    return this.plannedAt.get(pin)! > this.sensedBefore + SAME ? undefined : (this.planned.get(pin) ?? null)
  }

  /**
   * Plan `pin` to go to `level` `delay` after `time`. When that undoes a change still on its
   * way, the pending edge is withdrawn instead: a pulse shorter than the delay never shows.
   */
  protected plan(pin: string, level: boolean | null, time: number, delay: number) {
    const now = this.planned.get(pin) ?? null
    if (now === level) return
    const pending = this.plannedAt.get(pin)! > time + SAME
    if (pending && this.plannedFrom.get(pin) === level) {
      // The loop drops a driver's planned edges from the new edge's time on: this one lands now, unchanged.
      this.planned.set(pin, level)
      this.plannedAt.set(pin, time)
      this.out.push({ pin, level, time })
      return
    }
    // A change for the very moment of the one on its way replaces it (a gate at power-up, its
    // inputs found at that instant): the loop drops the old one, and the pin changes from where it was.
    if (!pending || Math.abs(this.plannedAt.get(pin)! - (time + delay)) > SAME) this.plannedFrom.set(pin, now)
    this.planned.set(pin, level)
    this.plannedAt.set(pin, time + delay)
    this.out.push({ pin, level, time: time + delay })
  }

  protected label(pin: string) {
    const p = this.inputPins.find((q) => q.id === pin) ?? this.outputPins.find((q) => q.id === pin)
    const name = p?.label ?? pin
    return p?.activeLow ? `/${name}` : name
  }

  protected warn(key: string, text: string, time: number) {
    this.warnings.set(key, { text, at: time })
  }

  /** A pulse on `pin` that just ended lasted at least `min`. */
  protected checkWidth(pin: string, time: number, min: number, what: string) {
    const from = this.heldSince.get(pin)!
    if (from > -Infinity && time - from < min - SAME) this.warn(`width ${pin}`, `${what} for ${si(time - from, "s")}; the datasheet asks for ${si(min, "s")}`, time)
  }

  /** `pin` held still for `setup` before the clock edge at `time`; one that changes with the edge itself keeps its old level, which a hold time forbids. */
  protected checkSetup(pin: string, time: number, { setup, hold }: { setup: number; hold: number }, clock: string) {
    const withTheEdge = this.changedAt.get(pin)! >= time - SAME
    if (withTheEdge && hold > 0) {
      this.warn(`hold ${pin}`, `${this.label(pin)} changed on the ${clock} edge itself: the old level is taken`, time)
      return
    }
    const still = time - (withTheEdge ? this.heldSince : this.changedAt).get(pin)!
    if (still < setup - SAME) this.warn(`setup ${pin}`, `${this.label(pin)} changed ${si(still, "s")} before ${clock}; it needs ${si(setup, "s")}`, time)
  }

  private powerUp(time: number) {
    this.powered = true
    this.poweredAt = time
    this.powerUps++
    let h = 0x811c9dc5 ^ this.powerUps
    for (let i = 0; i < this.object.length; i++) h = Math.imul(h ^ this.object.charCodeAt(i), 0x01000193)
    this.seed = h >>> 0
    this.clear(this.seed)
    this.update(time)
  }

  /** Outputs as they are now, at once: power coming or going. */
  private update(time: number) {
    if (!this.powered) {
      for (const { id } of this.outputPins) this.plan(id, null, time, 0)
      return
    }
    this.settle(time)
  }
}

// --- gates ----------------------------------------------------------------------------------

type Gate = { inputs: readonly string[]; output: string }

const QUAD: readonly Gate[] = [1, 2, 3, 4].map((g) => ({ inputs: [`${g}A`, `${g}B`], output: `${g}Y` }))
const HEX: readonly Gate[] = [1, 2, 3, 4, 5, 6].map((g) => ({ inputs: [`${g}A`], output: `${g}Y` }))

/** A gate's typical delays (s) to a high and to a low output; the 7486's depend on the other input. */
type GateDelays = { rise: number; fall: number; otherHigh?: { rise: number; fall: number } }

type GateSpec = {
  gates: readonly Gate[]
  fn: (inputs: readonly boolean[]) => boolean
  delays: GateDelays
  /** Typical supply current per gate besides its inputs' own pull-ups, output high and low (A). */
  current: { high: number; low: number }
  name: string
}

/**
 * Typical switching characteristics (VCC 5 V, 25 °C, RL 2 kΩ, CL 15 pF), and the supply current
 * each gate draws besides what the pin models carry (input pull-ups, the output's bias): set so
 * the chip draws the sheet's typical ICCH and ICCL under the sheet's own conditions. Where the
 * pin models alone draw more (the 7400's and 7404's ICCH), nothing is added.
 */
export const GATE_SPECS = {
  "74LS00": { gates: QUAD, fn: ([a, b]) => !(a && b), delays: { rise: 9e-9, fall: 10e-9 }, current: { high: 0, low: 0.402e-3 }, name: "NAND" },
  "74LS08": { gates: QUAD, fn: ([a, b]) => a && b, delays: { rise: 8e-9, fall: 10e-9 }, current: { high: 0.402e-3, low: 0.846e-3 }, name: "AND" },
  "74LS32": { gates: QUAD, fn: ([a, b]) => a || b, delays: { rise: 14e-9, fall: 14e-9 }, current: { high: 0.344e-3, low: 0.74e-3 }, name: "OR" },
  "74LS86": { gates: QUAD, fn: ([a, b]) => a !== b, delays: { rise: 12e-9, fall: 10e-9, otherHigh: { rise: 20e-9, fall: 13e-9 } }, current: { high: 0.763e-3, low: 0.763e-3 }, name: "XOR" },
  "74LS04": { gates: HEX, fn: ([a]) => !a, delays: { rise: 9e-9, fall: 10e-9 }, current: { high: 0, low: 0.402e-3 }, name: "NOT" },
} satisfies Partial<Record<TtlPart, GateSpec>>

export type GatePart = keyof typeof GATE_SPECS

/** No two gates are quite alike: a gate's two delays differ from the sheet's by up to this (s), so a pulse caught in a loop of gates dies out. */
const MISMATCH = 0.05e-9
const scattered = (seed: number, k: number) => {
  let h = Math.imul(seed ^ k ^ (seed >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 31 - 1
}
/** How far apart a chip's gates come alive at power-up (s): well inside one propagation delay. */
const WAKE_SPREAD = 1e-9
/** The golden ratio's fractional part: gate k wakes k of these around the spread from a random start, so no two coincide. */
const WAKE_STRIDE = 0.6180339887498949

export class LsGates extends TtlChip {
  private readonly spec: GateSpec
  /** When each gate drives its output after power-up, past the moment the chip came up (s). */
  private wake: number[] = []
  /** What each gate's delay to a high is over the sheet's, and to a low under it (s). */
  private skew: number[] = []

  constructor(object: string, part: GatePart) {
    const spec: GateSpec = GATE_SPECS[part]
    super(
      object,
      part,
      spec.gates.flatMap((g) => g.inputs.map((id) => ({ id }))),
      spec.gates.map((g) => ({ id: g.output })),
    )
    this.spec = spec
    this.reset()
  }

  /**
   * The gates of a real chip are never quite alike, and at power-up that decides where two of them
   * cross-coupled into a latch come to rest. If all of them woke at once, a latch's two gates would
   * leave power-up in step and stay so: both outputs falling together, then rising together, every
   * 19 ns for ever. Each gate wakes at its own moment within WAKE_SPREAD instead, at least 0.09 ns
   * from the chip's other gates, and drives what its inputs ask for then, those found at the
   * power-up instant included. The first one awake decides, and the latch falls into a state.
   * The moments follow the power-up's seed, so the state can differ from one power-up to the
   * next, as on a bench.
   */
  protected clear(seed: number) {
    const start = seed / 2 ** 32
    this.wake = this.spec.gates.map((_, k) => ((start + k * WAKE_STRIDE) % 1) * WAKE_SPREAD)
    this.skew = this.spec.gates.map((_, k) => scattered(seed, k) * MISMATCH)
  }

  protected edge() {}

  protected settle(time: number, cause?: string) {
    const waking = cause === undefined || time <= this.poweredAt + SAME
    for (const [k, g] of this.spec.gates.entries()) {
      if (cause !== undefined && !g.inputs.includes(cause)) continue
      const y = this.spec.fn(g.inputs.map((p) => this.high(p)))
      let { rise, fall } = this.spec.delays
      const other = cause !== undefined && this.spec.delays.otherHigh ? g.inputs.find((p) => p !== cause) : undefined
      if (other !== undefined && this.high(other)) ({ rise, fall } = this.spec.delays.otherHigh!)
      this.plan(g.output, y, time, waking ? this.wake[k] : y ? rise + this.skew[k] : fall - this.skew[k])
    }
  }

  protected supplyCurrent() {
    let amps = 0
    for (const g of this.spec.gates) amps += this.driving(g.output) ? this.spec.current.high : this.spec.current.low
    return amps
  }

  protected inUse(pin: string, wired: (pin: string) => boolean) {
    const g = this.spec.gates.find((x) => x.inputs.includes(pin))
    return g !== undefined && wired(g.output)
  }
}

// --- flip-flops -------------------------------------------------------------------------------

type FlipFlopTiming = {
  /** Delay to a high and to a low output (s), from PRE, CLR or CLK alike. */
  rise: number
  fall: number
  fmax: number
  clockHigh: number
  presetLow: number
  setup: number
  hold: number
  /** Setup of PRE and CLR going inactive before the clock edge, where the sheet gives one. */
  recovery?: { pre: number; clr: number }
  /** Typical supply current besides the input pull-ups (A). */
  current: number
}

type FlipFlop = { pre: string; clr: string; clk: string; q: string; qn: string; data: readonly string[] }

/**
 * SN74LS74A (SDLS119 p5) and SN74LS76A (SDLS121 p6): typical delays, the minimum widths, setup
 * and hold, and what the chip draws besides its pin models, so ICC comes to the 4 mA typical with
 * the clocks grounded.
 */
export const FLIP_FLOP_TIMING = {
  "74LS74": { rise: 13e-9, fall: 25e-9, fmax: 25e6, clockHigh: 25e-9, presetLow: 25e-9, setup: 20e-9, hold: 5e-9, current: 1.415e-3 },
  "74LS76": { rise: 15e-9, fall: 15e-9, fmax: 30e6, clockHigh: 20e-9, presetLow: 25e-9, setup: 20e-9, hold: 0, recovery: { pre: 25e-9, clr: 20e-9 }, current: 0.616e-3 },
} satisfies Record<"74LS74" | "74LS76", FlipFlopTiming>

/**
 * Dual flip-flops with preset and clear: the 7474 D type, clocked on the rising edge, and the
 * 7476 J-K type, clocked on the falling edge (the 'LS76A is edge-triggered; the standard 7476 is
 * a pulse-triggered master-slave, which this is not). PRE and CLR are asynchronous; both low put
 * both outputs high, a state that does not outlast them.
 */
export class LsFlipFlops extends TtlChip {
  private readonly kind: "D" | "JK"
  private readonly t: FlipFlopTiming
  private readonly units: readonly FlipFlop[]
  private readonly q = [false, false]
  private readonly clockedAt = [-Infinity, -Infinity]

  constructor(object: string, part: "74LS74" | "74LS76") {
    const kind = part === "74LS74" ? "D" : "JK"
    const units: FlipFlop[] = [1, 2].map((n) => ({
      pre: `${n}PRE`,
      clr: `${n}CLR`,
      clk: `${n}CLK`,
      q: `${n}Q`,
      qn: `${n}QN`,
      data: kind === "D" ? [`${n}D`] : [`${n}J`, `${n}K`],
    }))
    super(
      object,
      part,
      units.flatMap((u) => [...u.data.map((id) => ({ id })), { id: u.clk }, { id: u.pre, activeLow: true }, { id: u.clr, activeLow: true }]),
      units.flatMap((u) => [{ id: u.q }, { id: u.qn, label: `${u.q}̄` }]),
    )
    this.kind = kind
    this.t = FLIP_FLOP_TIMING[part]
    this.units = units
    this.reset()
  }

  protected clear(seed: number) {
    this.q[0] = (seed & 1) !== 0
    this.q[1] = (seed & 2) !== 0
    this.clockedAt.fill(-Infinity)
  }

  protected edge(pin: string, level: boolean, time: number) {
    const k = this.units.findIndex((u) => u.clk === pin || u.pre === pin || u.clr === pin || u.data.includes(pin))
    if (k < 0) return
    const u = this.units[k]
    const t = this.t
    if (pin === u.pre || pin === u.clr) {
      if (!level) return
      this.checkWidth(pin, time, t.presetLow, `${this.label(pin)} was low`)
      const other = pin === u.pre ? u.clr : u.pre
      // Both lows let go at one instant: nonstable, the sheets' footnote; the latch falls either way.
      if (this.high(other) && this.changedAt.get(other)! >= time - SAME && this.before.get(other) === false)
        this.warn(`both ${k}`, `${this.label(u.pre)} and ${this.label(u.clr)} went high together after both were low: the state that follows is not defined`, time)
      return
    }
    if (u.data.includes(pin)) {
      const since = time - this.clockedAt[k]
      if (since >= -SAME && since < t.hold - SAME)
        this.warn(`hold ${pin}`, `${this.label(pin)} changed ${si(Math.max(0, since), "s")} after the clock edge; it must hold ${si(t.hold, "s")}`, time)
      return
    }
    // The clock: the 7474 takes its rising edge, the 7476 its falling one; the other edge ends a high pulse.
    const active = this.kind === "D" ? level : !level
    if (!level) this.checkWidth(pin, time, t.clockHigh, `${this.label(pin)} was high`)
    if (!active) return
    if (time - this.clockedAt[k] < 1 / t.fmax - SAME) this.warn(`fmax ${k}`, `${this.label(pin)} clocks faster than the ${si(t.fmax, "Hz")} maximum`, time)
    this.clockedAt[k] = time
    if (!this.high(u.pre) || !this.high(u.clr)) return
    if (t.recovery)
      for (const [p, need] of [
        [u.pre, t.recovery.pre],
        [u.clr, t.recovery.clr],
      ] as const)
        if (time - this.changedAt.get(p)! < need - SAME) this.warn(`recovery ${p}`, `${this.label(p)} went high ${si(time - this.changedAt.get(p)!, "s")} before the clock edge; it needs ${si(need, "s")}`, time)
    for (const p of u.data) this.checkSetup(p, time, t, this.label(pin))
    if (this.kind === "D") this.q[k] = this.levelAt(u.data[0], time)
    else {
      const j = this.levelAt(u.data[0], time)
      const kk = this.levelAt(u.data[1], time)
      if (j && kk) this.q[k] = !this.q[k]
      else if (j || kk) this.q[k] = j
    }
  }

  protected settle(time: number, cause?: string) {
    for (const [k, u] of this.units.entries()) {
      const pre = this.high(u.pre)
      const clr = this.high(u.clr)
      // An active preset or clear sets the latch; with both low it is left as the one released last leaves it.
      if (!pre && clr) this.q[k] = true
      else if (pre && !clr) this.q[k] = false
      const q = !pre ? true : !clr ? false : this.q[k]
      const qn = !clr ? true : !pre ? false : !this.q[k]
      const now = cause === undefined
      this.plan(u.q, q, time, now ? 0 : q ? this.t.rise : this.t.fall)
      this.plan(u.qn, qn, time, now ? 0 : qn ? this.t.rise : this.t.fall)
    }
  }

  protected rows() {
    return this.units.map((u, k) => {
      const pre = this.high(u.pre)
      const clr = this.high(u.clr)
      return { label: u.q, value: !pre && !clr ? "both forced high" : !pre ? "1 (preset)" : !clr ? "0 (cleared)" : this.q[k] ? "1" : "0" }
    })
  }

  protected supplyCurrent() {
    return this.t.current
  }

  protected inUse(pin: string, wired: (pin: string) => boolean) {
    const u = this.units.find((x) => x.clk === pin || x.pre === pin || x.clr === pin || x.data.includes(pin))
    return u !== undefined && (wired(u.q) || wired(u.qn))
  }
}

// --- counters ---------------------------------------------------------------------------------

/** Typical delays to a high and a low output (s). */
type Edge = { rise: number; fall: number }

type CounterTiming = {
  /** CKA → QA, and CKB → QB, QC, QD (the '93's QD ripples through QC). */
  a: Edge
  b: Record<"QB" | "QC" | "QD", Edge>
  /** Set-to-0 → any output; set-to-9 → QA, QD (high) and QB, QC (low). */
  reset: number
  set9: Edge
  fmax: { a: number; b: number }
  width: { a: number; b: number; reset: number }
  /** Reset inactive-state setup before a count edge. */
  recovery: number
  /** CKB's IIL, which QA sinks on top of its 8 mA (SDLS940A p8 and p9, ¶). */
  ckbLoad: number
  /** Typical supply current besides the input pull-ups (A). */
  current: number
}

/**
 * SN74LS90 and SN74LS93 (SDLS940A): typical switching characteristics (p9), recommended timing
 * (p8), and what the chip draws besides its pin models, so ICC comes to the 9 mA typical with
 * every input grounded and the outputs open (Note 3).
 */
export const COUNTER_TIMING = {
  "74LS90": {
    a: { rise: 10e-9, fall: 12e-9 },
    b: { QB: { rise: 10e-9, fall: 14e-9 }, QC: { rise: 21e-9, fall: 23e-9 }, QD: { rise: 21e-9, fall: 23e-9 } },
    reset: 26e-9,
    set9: { rise: 20e-9, fall: 26e-9 },
    fmax: { a: 32e6, b: 16e6 },
    width: { a: 15e-9, b: 30e-9, reset: 30e-9 },
    recovery: 25e-9,
    ckbLoad: 3.2e-3,
    current: 4.322e-3,
  },
  "74LS93": {
    a: { rise: 10e-9, fall: 12e-9 },
    b: { QB: { rise: 10e-9, fall: 14e-9 }, QC: { rise: 21e-9, fall: 23e-9 }, QD: { rise: 34e-9, fall: 34e-9 } },
    reset: 26e-9,
    set9: { rise: 20e-9, fall: 26e-9 },
    fmax: { a: 32e6, b: 16e6 },
    width: { a: 15e-9, b: 30e-9, reset: 30e-9 },
    recovery: 25e-9,
    ckbLoad: 1.6e-3,
    current: 6e-3,
  },
} satisfies Record<"74LS90" | "74LS93", CounterTiming>

const COUNT = ["QA", "QB", "QC", "QD"] as const
type Q = (typeof COUNT)[number]

/**
 * The 7490 decade and 7493 binary ripple counters: a divide-by-two (CKA → QA) and a second
 * section clocked by CKB, every flip-flop taking the falling edge (SDLS940A p4). The '93's second
 * section is three toggles in a ripple (QB clocks QC, QC clocks QD). The '90's divides by five as
 * its logic diagram wires it: QB is a J-K with J = Q̄D and K high, QC toggles on QB falling, and QD
 * takes QB·QC when it is low and clears when it is high, so a state outside the count (101, 110,
 * 111 on QD QC QB after power-up) finds its way back. Both R0 inputs high clear it; on the '90
 * both R9 high set it to 9, which wins over R0 (p3). Count with QA wired to CKB for 0–9 / 0–15.
 */
export class LsCounter extends TtlChip {
  private readonly t: CounterTiming
  private readonly decade: boolean
  private readonly q: Record<Q, boolean> = { QA: false, QB: false, QC: false, QD: false }
  /** Per output, the delay of the change the last event made. */
  private readonly delay: Record<Q, number> = { QA: 0, QB: 0, QC: 0, QD: 0 }
  private readonly clockedAt = { CKA: -Infinity, CKB: -Infinity }
  private releasedAt = -Infinity

  constructor(object: string, part: "74LS90" | "74LS93") {
    const decade = part === "74LS90"
    const resets = [
      { id: "R01", label: "R0(1)" },
      { id: "R02", label: "R0(2)" },
      ...(decade
        ? [
            { id: "R91", label: "R9(1)" },
            { id: "R92", label: "R9(2)" },
          ]
        : []),
    ]
    super(object, part, [{ id: "CKA" }, { id: "CKB" }, ...resets], COUNT.map((id) => (id === "QA" ? { id, iol: LS_OUTPUT.iol + COUNTER_TIMING[part].ckbLoad } : { id })))
    this.t = COUNTER_TIMING[part]
    this.decade = decade
    this.reset()
  }

  /** The count as the outputs hold it, QD the most significant bit. */
  count() {
    return (this.q.QA ? 1 : 0) | (this.q.QB ? 2 : 0) | (this.q.QC ? 4 : 0) | (this.q.QD ? 8 : 0)
  }

  private zero() {
    return this.high("R01") && this.high("R02")
  }

  private nine() {
    return this.decade && this.high("R91") && this.high("R92")
  }

  protected clear(seed: number) {
    this.q.QA = (seed & 1) !== 0
    this.q.QB = (seed & 2) !== 0
    this.q.QC = (seed & 4) !== 0
    this.q.QD = (seed & 8) !== 0
    this.clockedAt.CKA = this.clockedAt.CKB = -Infinity
    this.releasedAt = -Infinity
  }

  protected edge(pin: string, level: boolean, time: number) {
    const t = this.t
    if (pin !== "CKA" && pin !== "CKB") {
      if (level) return
      // A reset let go: it must have lasted, and the next count edge must wait for it.
      this.checkWidth(pin, time, t.width.reset, `${this.label(pin)} was high`)
      if (!this.zero() && !this.nine()) this.releasedAt = time
      return
    }
    const a = pin === "CKA"
    this.checkWidth(pin, time, a ? t.width.a : t.width.b, `${pin} was ${level ? "low" : "high"}`)
    if (level) return
    if (time - this.clockedAt[pin] < 1 / (a ? t.fmax.a : t.fmax.b) - SAME) this.warn(`fmax ${pin}`, `${pin} counts faster than the ${si(a ? t.fmax.a : t.fmax.b, "Hz")} maximum`, time)
    this.clockedAt[pin] = time
    if (this.zero() || this.nine()) return
    if (time - this.releasedAt < t.recovery - SAME) this.warn("recovery", `${pin} fell ${si(time - this.releasedAt, "s")} after the reset let go; it needs ${si(t.recovery, "s")}`, time)
    const q = this.q
    if (a) {
      q.QA = !q.QA
      this.delay.QA = q.QA ? t.a.rise : t.a.fall
      return
    }
    const { QB, QC, QD } = q
    if (this.decade) {
      q.QB = !QD ? !QB : false
      q.QD = QD ? false : QB && QC
    } else q.QB = !QB
    // QC toggles on QB falling; on the '93 QD toggles on QC falling.
    if (QB && !q.QB) q.QC = !QC
    if (!this.decade && QC && !q.QC) q.QD = !QD
    for (const o of ["QB", "QC", "QD"] as const) this.delay[o] = q[o] ? t.b[o].rise : t.b[o].fall
  }

  protected settle(time: number, cause?: string) {
    const q = this.q
    const reset = cause !== undefined && cause !== "CKA" && cause !== "CKB"
    if (this.nine()) {
      q.QA = q.QD = true
      q.QB = q.QC = false
    } else if (this.zero()) q.QA = q.QB = q.QC = q.QD = false
    for (const o of COUNT) {
      const delay = cause === undefined ? 0 : reset ? (q[o] ? this.t.set9.rise : this.nine() ? this.t.set9.fall : this.t.reset) : this.delay[o]
      this.plan(o, q[o], time, delay)
    }
  }

  protected rows() {
    const n = this.count()
    const held = this.nine() ? " (held at 9: R9(1) and R9(2) high)" : this.zero() ? " (held at 0: R0(1) and R0(2) high)" : ""
    return [{ label: "Count", value: `${n.toString(2).padStart(4, "0")} = ${n}${held}` }]
  }

  protected supplyCurrent() {
    return this.t.current
  }
}

// --- the 7447 -------------------------------------------------------------------------------

export const SEGMENTS = ["a", "b", "c", "d", "e", "f", "g"] as const
export type Segment = (typeof SEGMENTS)[number]

/** Segments lit for each code 0–15, a to g (SDLS111 p3, function table and "resultant displays"). */
export const DECODER_GLYPHS: readonly string[] = [
  "abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "cdefg", "abc",
  "abcdefg", "abcfg", "deg", "cdg", "bfg", "adfg", "defg", "",
]

/** The sheet gives only a maximum for the decoder (100 ns, SDLS111 p11): the model takes it. */
const DECODER_DELAY = 100e-9
/** ICC 7 mA typical with every input high and the outputs off (p11): what the input model does not already draw. */
const DECODER_CURRENT = 5.697e-3
/** IO(on) maximum per segment (p11), and the output resistance the component file gives the sinks. */
export const DECODER_SINK = { rated: 24e-3, ohms: 15 }
/** BI/RBO: its two pull-ups (SDLS111 p8), its IOL and the resistance that gives the typical 0.35 V there (p11). */
export const DECODER_RBO = { pullUp: 20e3, inputPullUp: 10e3, rated: 3.2e-3, ohms: 90 }
const INPUT_DIODE_DROP = 0.4

/**
 * The 7447 BCD-to-seven-segment decoder/driver: open-collector outputs a–g that sink a common-anode
 * display's segments, active low. BI/RBO is a wired-AND node (SDLS111 p3 †): pulled low from
 * outside it blanks the display (BI); the chip pulls it low itself when RBI is low, the code is 0
 * and LT is high, blanking that zero and passing the blanking on (RBO). LT low with BI/RBO high
 * lights every segment.
 */
export class LsDecoder extends TtlChip {
  constructor(object: string) {
    super(
      object,
      "74LS47",
      [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }, { id: "LT", activeLow: true }, { id: "RBI", activeLow: true }, { id: "BIRBO", label: "BI/RBO", activeLow: true, pulledUp: true }],
      [...SEGMENTS.map((id) => ({ id, activeLow: true })), { id: "BIRBO", label: "BI/RBO", activeLow: true }],
    )
    this.reset()
  }

  /** The BCD code on A–D. */
  code() {
    return (this.high("A") ? 1 : 0) | (this.high("B") ? 2 : 0) | (this.high("C") ? 4 : 0) | (this.high("D") ? 8 : 0)
  }

  /** What the display shows: the lit segments, a to g. */
  lit(): string {
    return SEGMENTS.filter((s) => this.driving(s) === false).join("")
  }

  /** The low on BI/RBO is the chip's own, so it blanks nothing once RBO lets go. */
  private ownLow = false

  protected clear() {
    this.ownLow = false
  }

  protected edge() {}

  protected settle(time: number, cause?: string) {
    const lt = this.high("LT")
    const rbo = !(lt && !this.high("RBI") && this.code() === 0)
    if (this.high("BIRBO")) this.ownLow = !rbo
    const blank = !rbo || !(this.high("BIRBO") || this.ownLow)
    const glyph = blank ? "" : !lt ? "abcdefg" : DECODER_GLYPHS[this.code()]
    const delay = cause === undefined ? 0 : DECODER_DELAY
    this.plan("BIRBO", rbo ? null : false, time, delay)
    for (const s of SEGMENTS) this.plan(s, glyph.includes(s) ? false : null, time, delay)
  }

  protected rows() {
    const lt = this.high("LT")
    const rbo = this.driving("BIRBO") !== false
    const shows = !this.high("BIRBO") && rbo ? "blank (BI low)" : !rbo ? "blank (zero blanked, RBO low)" : !lt ? "8 (lamp test)" : this.code() === 15 ? "blank (code 15)" : `${this.code()}`
    return [
      { label: "Code", value: `${this.code().toString(2).padStart(4, "0")} = ${this.code()}` },
      { label: "Shows", value: shows },
    ]
  }

  protected senseOutputs(read: (pin: string) => number, time: number) {
    for (const s of SEGMENTS) {
      const v = read(s)
      if (Number.isNaN(v)) continue
      const level = this.steady(s)
      if (level === false && v / DECODER_SINK.ohms > DECODER_SINK.rated)
        this.warn(`sink ${s}`, `segment ${s} sinks about ${si(v / DECODER_SINK.ohms, "A")}, over its ${si(DECODER_SINK.rated, "A")} rating: its series resistor is too small or missing`, time)
      if (level === null && v > 15) this.warn(`off ${s}`, `segment output ${s} sits at ${volts(v)} while off; it is rated 15 V`, time)
    }
    this.senseRbo(read("BIRBO"), time)
  }

  private senseRbo(v: number, time: number) {
    const rbo = this.steady("BIRBO")
    if (rbo === false) {
      const own = (this.vcc - v) / DECODER_RBO.pullUp + (this.vcc - v - INPUT_DIODE_DROP) / DECODER_RBO.inputPullUp
      const sunk = v / DECODER_RBO.ohms - own
      if (sunk < -0.1 * own) this.ownLow = false
      if (sunk > DECODER_RBO.rated * 1.05)
        this.warn("load BIRBO", `/BI/RBO sinks about ${si(sunk, "A")}, over its ${si(DECODER_RBO.rated, "A")} rating: its low level rises to ${volts(v)}; a larger series resistor brings it down`, time)
    } else if (rbo === null && this.ownLow && v < LS_THRESHOLDS[0]) {
      this.ownLow = false
      this.settle(time, "BIRBO")
    }
  }

  protected supplyCurrent() {
    return DECODER_CURRENT
  }

  protected mayFloat(pin: string) {
    return pin === "RBI" || pin === "BIRBO"
  }
}

/** The digital model of a 74LS part. */
export function createTtl(object: string, part: TtlPart): TtlChip {
  switch (part) {
    case "74LS74":
    case "74LS76":
      return new LsFlipFlops(object, part)
    case "74LS90":
    case "74LS93":
      return new LsCounter(object, part)
    case "74LS47":
      return new LsDecoder(object)
    default:
      return new LsGates(object, part)
  }
}
