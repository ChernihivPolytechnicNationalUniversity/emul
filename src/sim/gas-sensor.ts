/**
 * Heated tin-oxide gas sensors of the MQ family. The sensing resistance is the clean-air value times
 * the ratio read off the maker's sensitivity chart, a straight line between its points on two log axes.
 * The heater warms the element with a time constant, and a cold element conducts poorly.
 *
 * From the sheets: heater resistance, rated voltages, the charts, the resistance in air (from VRL on the
 * 4.7 kΩ load, Fig. 5, or the middle of the printed range), the response time (Fig. 6).
 * Estimates: the warm-up time, the resistance of a cold element, the overload that burns the heater.
 */
import type { PartStatus } from "@/schematic/types"
import type { DigitalEdge, DigitalPart } from "./digital-part"
import { formatSI } from "./units"

export const GAS_SENSOR_KEY = "$rs"

type Point = readonly [concentration: number, ratio: number]
type Curve = readonly Point[]
export type GasSensorProfile = {
  id: string
  name: string
  /** Heater: resistance, rated voltage, the largest consumption the sheet allows. Where the resistance at room temperature (`cold`) would exceed that consumption, `ohms` is what meets it. */
  heater: { ohms: number; cold?: number; volts: number; watts: number; /** The phase CO is measured in, on sensors heated in a cycle. */ low?: number; /** The most the sheet puts on a cold heater for the first seconds. */ boost?: number }
  loopVolts: number
  /** The loop the sheet asks for where it gives no largest one; `loopVolts` is then an assumption. */
  loop?: { min: number; typ: number; max: number }
  /** Sensing resistance in clean air. */
  air: number
  unit: "ppm" | "ppb"
  max: number
  curves: Readonly<Record<string, Curve>>
  /** Time constants of the answer to gas arriving and leaving. */
  response: readonly [rise: number, fall: number]
  warmUp: number
}

const over = (air: number, curve: Curve): Curve => curve.map(([c, ratio]) => [c, ratio / air])

const FLAMMABLE = {
  Propane: [[300, .215], [1000, .093], [5000, .031], [10000, .018]],
  Methane: [[300, .31], [1000, .165], [5000, .063], [10000, .043]],
  Smoke: [[300, .265], [1000, .125], [5000, .041], [10000, .024]],
  Alcohol: [[300, .44], [1000, .225], [5000, .095], [10000, .063]],
} satisfies Record<string, Curve>
const LPG = {
  Propane: [[300, .225], [1000, .105], [5000, .031], [10000, .018]],
  Methane: [[300, .31], [1000, .165], [5000, .063], [10000, .043]],
  Alcohol: [[300, .43], [1000, .225], [10000, .083]],
} satisfies Record<string, Curve>
const METHANE = {
  Methane: [[300, .24], [1000, .1], [5000, .041], [10000, .027]],
  Propane: [[300, .43], [1000, .225], [10000, .083]],
  Alcohol: [[300, .49], [1000, .31], [10000, .16]],
} satisfies Record<string, Curve>
const METHANE_HANWEI = {
  Methane: over(4.4, [[200, 1.8], [1000, 1], [5000, .57], [10000, .44]]),
  LPG: over(4.4, [[200, 2.6], [1000, 1.5], [5000, .9], [10000, .73]]),
  Hydrogen: over(4.4, [[200, 3.8], [1000, 2.9], [5000, 2.15], [10000, 1.9]]),
}
const ALCOHOL = {
  Alcohol: [[50, .165], [100, .087], [200, .046], [500, .0225]],
  "Carbon monoxide": [[50, .93], [100, .9], [200, .85], [500, .75]],
  Hydrogen: [[50, .9], [100, .8], [200, .75], [500, .68]],
} satisfies Record<string, Curve>
const MONOXIDE = {
  "Carbon monoxide": [[10, .25], [100, .065], [400, .031], [1000, .021]],
  Methane: [[400, .165], [1000, .11], [10000, .047]],
  Hydrogen: [[100, .97], [400, .66], [1000, .5], [10000, .3]],
} satisfies Record<string, Curve>
const MONOXIDE_HANWEI = {
  "Carbon monoxide": over(9.8, [[200, 1.65], [500, 1.08], [1000, .78]]),
  LPG: over(9.8, [[200, 2.1], [500, 1.4], [1000, 1], [10000, .33]]),
  Methane: over(9.8, [[200, 3.2], [500, 2.3], [1000, 1.8], [10000, .7]]),
}

const STEADY = { ohms: 29, volts: 5, watts: .9 }
const CYCLED = { ...STEADY, low: 1.5 }
const base = { loopVolts: 24, unit: "ppm", response: [1, 2.5], warmUp: 5 } as const
const slow = { response: [2.5, 7] } as const

const profile = (id: string, name: string, own: Omit<GasSensorProfile, "id" | "name" | keyof typeof base> & Partial<GasSensorProfile>): GasSensorProfile => ({ ...base, ...own, id, name })

const LIST: readonly GasSensorProfile[] = [
  profile("mq-2", "MQ-2", { heater: { ...STEADY, watts: .95 }, air: 34.8e3, max: 10000, curves: FLAMMABLE }),
  profile("mq-2b", "MQ-2B", { heater: STEADY, air: 34.8e3, max: 10000, curves: FLAMMABLE }),
  profile("mq-5", "MQ-5", { heater: { ohms: 26, volts: 5, watts: .95 }, air: 32.4e3, max: 10000, curves: LPG }),
  profile("mq-5b", "MQ-5B", { heater: STEADY, air: 32.4e3, max: 10000, curves: LPG }),
  profile("mq-6", "MQ-6", { heater: { ohms: 26, volts: 5, watts: .95 }, air: 32.4e3, max: 10000, curves: LPG }),
  profile("mq-4", "MQ-4", { heater: { ohms: 31, volts: 5, watts: .9 }, air: 48.8e3, max: 10000, curves: METHANE_HANWEI }),
  profile("mq-4b", "MQ-4B", { heater: { ohms: 26, volts: 5, watts: .95 }, air: 53.9e3, max: 10000, curves: METHANE }),
  profile("mq-8", "MQ-8", { heater: STEADY, air: 29.4e3, max: 10000, curves: {
    Hydrogen: [[100, .25], [300, .145], [1000, .09], [10000, .04]],
    Alcohol: [[100, .94], [1000, .86], [10000, .72]],
    Methane: [[100, .9], [500, .78], [10000, .68]],
  } }),
  profile("mq-7", "MQ-7", { ...slow, heater: CYCLED, loopVolts: 10, air: 29.9e3, max: 10000, curves: MONOXIDE }),
  profile("mq-7b", "MQ-7B", { ...slow, heater: CYCLED, air: 29.9e3, max: 10000, curves: MONOXIDE }),
  profile("mq-9", "MQ-9", { ...slow, heater: { ohms: 31, volts: 5, watts: .9, low: 1.5 }, loopVolts: 10, air: 27e3, max: 10000, curves: MONOXIDE_HANWEI }),
  profile("mq-9b", "MQ-9B", { ...slow, heater: CYCLED, loopVolts: 10, air: 29.9e3, max: 10000, curves: MONOXIDE }),
  profile("mq-3", "MQ-3", { heater: STEADY, air: 34.2e3, max: 500, curves: ALCOHOL }),
  profile("mq-3b", "MQ-3B", { heater: STEADY, air: 34.2e3, max: 500, curves: ALCOHOL }),
  profile("mq303b", "MQ303B", { heater: { ohms: 5.8, cold: 4, volts: .9, watts: .14, boost: 2.2 }, loopVolts: 6, air: 33.2e3, max: 500, curves: ALCOHOL, warmUp: 1 }),
  profile("mq316", "MQ316", { heater: { ohms: 5.4, cold: 4, volts: .9, watts: .15, boost: 2.2 }, loopVolts: 6, loop: { min: 2.9, typ: 3, max: 3.1 }, air: 16e3, max: 200, warmUp: 1, curves: {
    Alcohol: [[1, .72], [3, .488], [10, .313], [30, .223], [100, .131], [300, .089], [1000, .0565]],
    Methanethiol: [[1, .654], [3, .42], [10, .253], [30, .164], [100, .1], [300, .0626], [1000, .036]],
    "Hydrogen sulfide": [[10, .39], [30, .272], [100, .171], [300, .119], [1000, .085]],
  } }),
  profile("mq135", "MQ135", { heater: { ohms: 33, volts: 5, watts: .8 }, air: 279e3, max: 1000, curves: {
    Ammonia: over(3.6, [[10, 2.55], [100, 1], [200, .76]]),
    "Carbon dioxide": over(3.6, [[10, 2.3], [100, 1.05], [200, .8]]),
    Alcohol: over(3.6, [[10, 1.9], [100, .93], [200, .74]]),
    Toluene: over(3.6, [[10, 1.55], [100, .8], [200, .64]]),
    Acetone: over(3.6, [[10, 1.42], [100, .74], [200, .59]]),
    "Carbon monoxide": over(3.6, [[10, 2.9], [100, 1.55], [200, 1.35]]),
  } }),
  profile("mq136", "MQ136", { heater: STEADY, air: 40.2e3, max: 200, response: [2, 2.5], curves: {
    "Hydrogen sulfide": [[1, .58], [10, .32], [50, .208], [100, .17], [200, .145]],
    "Carbon monoxide": [[1, .85], [10, .76], [50, .71], [100, .67], [200, .64]],
  } }),
  profile("mq137", "MQ137", { heater: STEADY, air: 40.2e3, max: 500, response: [2, 2.5], curves: {
    Ammonia: [[1, .58], [10, .32], [50, .208], [100, .17], [200, .145]],
  } }),
  profile("mq138", "MQ138", { heater: { ohms: 31, volts: 5, watts: .85 }, air: 632e3, max: 10000, curves: {
    Benzene: over(10, [[200, 2.1], [1000, 1], [5000, .46], [10000, .33]]),
    Hexane: over(10, [[200, 1.6], [1000, .78], [5000, .36], [10000, .26]]),
    Alcohol: over(10, [[200, 2.9], [1000, 1.6], [5000, .88], [10000, .65]]),
    Propane: over(10, [[200, 1.7], [1000, .82], [5000, .39], [10000, .27]]),
    Methane: over(10, [[200, 3.1], [1000, 1.8], [5000, .95], [10000, .7]]),
    "Carbon monoxide": over(10, [[200, 5.3], [1000, 3.2], [10000, 1.4]]),
  } }),
  profile("mq131-l", "MQ131-L", { heater: { ohms: 34, volts: 5, watts: .9 }, air: 250e3, unit: "ppb", max: 1000, response: [2, 5], curves: {
    Ozone: [[10, 1.2], [50, 1.95], [100, 2.6], [200, 4], [500, 6], [1000, 7.8]],
  } }),
  profile("mq131-h", "MQ131-H", { heater: { ohms: 31, volts: 5, watts: .9 }, air: 6.6e3, max: 1000, response: [2, 5], curves: {
    Ozone: [[5, 2.86], [10, 5], [20, 9.2], [50, 24], [100, 43]],
  } }),
]

export const GAS_SENSORS: Readonly<Record<string, GasSensorProfile>> = Object.fromEntries(LIST.map(p => [p.id, p]))
export const gasSensorProfile = (def: string): GasSensorProfile | undefined => Object.hasOwn(GAS_SENSORS, def) ? GAS_SENSORS[def] : undefined

/** Sensing resistance over that in clean air: the chart, its end segments drawn on, never past clean air. */
export function gasRatio(curve: Curve, concentration: number): number {
  if (!(concentration > 0)) return 1
  const at = Math.log(concentration)
  let i = 0
  while (i < curve.length - 2 && concentration > curve[i + 1][0]) i++
  const [c0, r0] = curve[i], [c1, r1] = curve[i + 1]
  const slope = Math.log(r1 / r0) / Math.log(c1 / c0)
  const ratio = r0 * Math.exp(slope * (at - Math.log(c0)))
  return slope < 0 ? Math.min(1, ratio) : Math.max(1, ratio)
}

export type GasAir = { gas: string; concentration: number }

export function gasAir(profile: GasSensorProfile, props: Record<string, string>): GasAir {
  const gas = props.gas !== undefined && Object.hasOwn(profile.curves, props.gas) ? props.gas : Object.keys(profile.curves)[0]
  const typed = Number(props.concentration)
  return { gas, concentration: Number.isFinite(typed) ? Math.max(0, Math.min(profile.max, typed)) : 0 }
}

/** Heating power below this share of the rated one leaves the element too cold to answer in full. */
const WARM_SHARE = .6
/** Decades of resistance a cold element has above a warm one. */
const COLD_DECADES = 2
/** The heater burns out at this many times the largest consumption the sheet allows. */
export const HEATER_OVERLOAD = 1.5
/** The power that burns the heater. It outlasts the start boost, however long that is left on. */
export const heaterLimit = ({ ohms, watts, boost = 0 }: GasSensorProfile["heater"]) => Math.max(HEATER_OVERLOAD * watts, 1.05 * boost ** 2 / ohms)
/** Seconds between updates while anything still moves. */
const UPDATE = 20e-3
const SETTLED = 1e-3
const VISIBLE = 2e-3

/** The least heating, as a share of the rated power, at which the element answers in full. */
export const warmShare = ({ heater }: GasSensorProfile) => WARM_SHARE * (heater.low === undefined ? 1 : (heater.low / heater.volts) ** 2)

export type GasSensorState = "cold" | "warming" | "ready" | "boost" | "overheated"
export type GasSensorSnapshot = {
  part: string
  air: GasAir
  state: GasSensorState
  /** Heater volts (RMS) and the element's heating as a share of the rated power. */
  heater: number
  heat: number
  ohms: number
  /** Carbon monoxide is read in the low-voltage phase; the heater is held at the high one. */
  wrongPhase: boolean
  status: PartStatus
}

export class GasSensor implements DigitalPart {
  readonly object: string
  readonly pins: readonly string[] = []
  readonly outputs: readonly string[] = []
  readonly senses: readonly string[]
  readonly out: DigitalEdge[] = []
  private readonly profile: GasSensorProfile
  private readonly heaterPins: readonly [string, string]
  private air: GasAir
  private time = 0
  private sensedAt = 0
  /** Heater volts squared: the integral since the last update, and its mean over the update before. */
  private charge = 0
  private lastSquare = 0
  private square = 0
  private heat = 0
  /** Logarithm of the ratio the element has reached. */
  private answer = 0
  private settled = false
  private shown: number

  /** `heaterPins`: the nodes the heater hangs between, which on a module are not pins. */
  constructor(object: string, profile: GasSensorProfile, props: Record<string, string> = {}, heaterPins: readonly [string, string] = ["H1", "H2"]) {
    this.object = object
    this.profile = profile
    this.heaterPins = heaterPins
    this.senses = heaterPins
    this.air = gasAir(profile, props)
    this.shown = this.ohms()
  }

  configure(props: Record<string, string>) {
    const next = gasAir(this.profile, props)
    if (next.gas === this.air.gas && next.concentration === this.air.concentration) return
    this.air = next
    this.settled = false
  }

  reset() {
    this.time = this.sensedAt = this.charge = this.lastSquare = this.square = this.heat = this.answer = 0
    this.settled = false
    this.shown = this.ohms()
  }

  drive(_pin: string): boolean | null {
    return null
  }

  input() {}

  sense(volts: (pin: string) => number, time: number) {
    const square = (volts(this.heaterPins[0]) - volts(this.heaterPins[1])) ** 2
    if (this.settled) {
      if (Math.abs(square - this.square) <= SETTLED * this.profile.heater.volts ** 2) return
      this.settled = false
      this.time = this.sensedAt = time
      this.charge = 0
      this.lastSquare = square
      return
    }
    this.charge += (square + this.lastSquare) / 2 * Math.max(0, time - this.sensedAt)
    this.sensedAt = Math.max(this.sensedAt, time)
    this.lastSquare = square
  }

  private get target() {
    return this.square / this.profile.heater.volts ** 2
  }

  private get goal() {
    return Math.log(gasRatio(this.profile.curves[this.air.gas], this.air.concentration))
  }

  private ohms() {
    const missing = Math.max(0, 1 - this.heat / warmShare(this.profile))
    return this.profile.air * Math.exp(this.answer) * 10 ** (COLD_DECADES * missing)
  }

  tick(time: number): boolean {
    if (this.settled) {
      this.time = this.sensedAt = time
      return false
    }
    const span = time - this.time
    if (span < UPDATE - 1e-6) return false
    const seen = this.sensedAt - this.time
    this.square = seen > 0 ? this.charge / seen : this.lastSquare
    this.charge = 0
    this.time = time
    this.sensedAt = Math.max(this.sensedAt, time)
    const { warmUp, response } = this.profile
    this.heat += (this.target - this.heat) * (1 - Math.exp(-span / warmUp))
    const { goal } = this
    const arriving = Math.abs(goal) > Math.abs(this.answer)
    this.answer += (goal - this.answer) * (1 - Math.exp(-span / response[arriving ? 0 : 1]))
    if (Math.abs(this.target - this.heat) < SETTLED && Math.abs(goal - this.answer) < SETTLED) {
      this.heat = this.target
      this.answer = goal
      this.settled = true
    }
    const ohms = this.ohms()
    if (!this.settled && Math.abs(ohms / this.shown - 1) < VISIBLE) return false
    const changed = ohms !== this.shown
    this.shown = ohms
    return changed
  }

  quietUntil(): number {
    return this.settled ? Infinity : this.time + UPDATE
  }

  analog(key: string): number | undefined {
    return key === GAS_SENSOR_KEY ? this.shown : undefined
  }

  snapshot(): GasSensorSnapshot {
    const { heater, unit, name } = this.profile
    const volts = Math.sqrt(this.square)
    const enough = warmShare(this.profile)
    const over = this.square > (Math.max(heater.volts * 1.1, heater.volts + .1) + 1e-3) ** 2
    const state: GasSensorState = over ? volts <= (heater.boost ?? 0) + .02 ? "boost" : "overheated" : this.heat >= enough ? "ready" : this.target >= enough ? "warming" : "cold"
    const wrongPhase = heater.low !== undefined && this.air.gas === "Carbon monoxide" && this.square > (2 * heater.low) ** 2
    const text = `${this.air.concentration} ${unit}`
    const status: PartStatus = {
      cold: { text, tone: "off", title: `Heater cold: ${volts.toFixed(2)} V, rated ${heater.volts} V` } as const,
      warming: { text, tone: "busy", progress: Math.min(1, this.heat / enough), title: "Warming up" } as const,
      boost: { text, tone: "busy", title: `Start boost, ${volts.toFixed(2)} V: 5 to 10 s, then ${heater.volts} V` } as const,
      overheated: { text, tone: "warn", title: `Heater over its rated ${heater.volts} V: ${volts.toFixed(2)} V` } as const,
      ready: { text, tone: "idle", title: `${name} · ${this.air.gas} · ${formatSI(this.shown, "Ω")}` } as const,
    }[state]
    return { part: this.profile.id, air: this.air, state, heater: volts, heat: this.heat, ohms: this.shown, wrongPhase, status }
  }
}
