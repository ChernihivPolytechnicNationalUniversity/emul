/**
 * MQ gas sensors on a breakout board: the sensor of `gas-sensor.ts` with its load resistor (the analog output)
 * and a comparator that pulls the digital output low once the analog one passes the trimmer's voltage. The comparator is an LM393 with an
 * open collector: it only ever pulls down, and does nothing below its least supply.
 */
import type { DigitalEdge } from "./digital-part"
import { GAS_SENSORS, GasSensor, type GasSensorProfile, type GasSensorSnapshot } from "./gas-sensor"

/** TI SLCS005AH, §5.2 and §5.8 at 5 V: least supply, supply current, output voltage at 4 mA. */
export const LM393 = { minVolts: 2, maxVolts: 36, supply: .45e-3, sinkOhms: .13 / 4e-3 } as const

export type GasModuleProfile = {
  id: string
  board: string
  sensor: GasSensorProfile
  /** Resistor between the heater and ground; absent, the heater sits straight across the rail. */
  heaterSeries?: number
  /** The load the sensor divides against; absent, a trimmer sets it (`gasLoad`). */
  load?: number
  /** The node that feeds the heater, the divider and the comparator, and the pins of the two outputs. */
  rail: string
  analog: string
  /** Absent on a board without a comparator. */
  digital?: string
}

/** The node between the heater and its series resistor. */
export const HEATER_LOW = "$heater"

const fc22 = (sensor: string): GasModuleProfile => ({ id: `fc22-${sensor}`, board: "FC-22", sensor: GAS_SENSORS[sensor], heaterSeries: 5.1, load: 1e3, rail: "VCC", analog: "AO", digital: "DO" })
/** Its own converter makes the 5 V rail, so the sensor heats the same on a 3.3 V supply. */
const waveshare = (sensor: string): GasModuleProfile => ({ id: `waveshare-${sensor}`, board: "Waveshare", sensor: GAS_SENSORS[sensor], heaterSeries: 5.1, load: 4.7e3, rail: "$rail", analog: "AOUT", digital: "DOUT" })
const gravity = (sensor: string): GasModuleProfile => ({ id: `gravity-${sensor}`, board: "Gravity", sensor: GAS_SENSORS[sensor], rail: "5V", analog: "OUT" })
const grove = (sensor: string): GasModuleProfile => ({ id: `grove-${sensor}`, board: "Grove", sensor: GAS_SENSORS[sensor], rail: "$rail", analog: "SIG" })

/** Keyestudio publishes no schematic of the KS0040; this is the one of its KS4027 kit's module, whose R1 to R3 have the same values. */
const ks0040: GasModuleProfile = { id: "ks0040", board: "KS0040", sensor: GAS_SENSORS["mq-2"], heaterSeries: 5.1, load: 1.5e3, rail: "VCC", analog: "AO", digital: "DO" }

export const GAS_MODULES: Readonly<Record<string, GasModuleProfile>> = Object.fromEntries([
  ...["mq-2", "mq-3", "mq-9", "mq135"].map(fc22),
  ...["mq-2", "mq-3", "mq-5", "mq-7", "mq135"].map(waveshare),
  ...["mq-2", "mq-3b", "mq-4", "mq-5", "mq-6", "mq-7b", "mq-8", "mq-9b"].map(gravity),
  ...["mq-2", "mq-3", "mq-5", "mq-9b"].map(grove),
  ks0040,
].map(m => [m.id, m]))
export const gasModuleOf = (def: string): GasModuleProfile | undefined => Object.hasOwn(GAS_MODULES, def) ? GAS_MODULES[def] : undefined

export const DEFAULT_THRESHOLD = 20

export function gasThreshold(props: Record<string, string>): number {
  const typed = props.threshold?.trim() ? Number(props.threshold) : NaN
  return Number.isFinite(typed) ? Math.max(0, Math.min(100, typed)) : DEFAULT_THRESHOLD
}

/** The trimmer of Gravity and Grove: a 10 kΩ track, never quite down to zero. */
export const GAS_LOAD = { track: 10e3, least: 10, normal: 5 } as const

/** Load resistance from the `load` property, which is in kΩ. */
export function gasLoad(props: Record<string, string>): number {
  const typed = props.load?.trim() ? Number(props.load) : NaN
  return Math.max(GAS_LOAD.least, Math.min(GAS_LOAD.track, (Number.isFinite(typed) ? typed : GAS_LOAD.normal) * 1e3))
}

export type GasModuleSnapshot = GasSensorSnapshot & {
  /** Volts on the analog output and on the trimmer's wiper, and whether the comparator holds the digital output low. */
  alarm: { ao: number; threshold: number; low: boolean }
}

export class GasModule extends GasSensor {
  override readonly pins: readonly string[]
  override readonly outputs: readonly string[]
  override readonly senses: readonly string[]
  private readonly nodes: Pick<GasModuleProfile, "rail" | "analog"> & { digital: string }
  private wiper: number
  private ao = 0
  private rail = 0
  private low = false

  constructor(object: string, module: GasModuleProfile & { digital: string }, props: Record<string, string> = {}) {
    super(object, module.sensor, props, [module.rail, HEATER_LOW])
    this.nodes = module
    this.pins = this.outputs = [module.digital]
    this.senses = [module.rail, "GND", module.analog, HEATER_LOW]
    this.wiper = gasThreshold(props) / 100
  }

  override configure(props: Record<string, string>) {
    super.configure(props)
    this.wiper = gasThreshold(props) / 100
  }

  override reset() {
    super.reset()
    this.ao = this.rail = 0
    this.low = false
    this.out.length = 0
  }

  override drive(pin: string): boolean | null {
    return pin === this.nodes.digital && this.low ? false : null
  }

  override sense(volts: (pin: string) => number, time: number) {
    super.sense(volts, time)
    const ground = volts("GND")
    this.rail = volts(this.nodes.rail) - ground
    this.ao = volts(this.nodes.analog) - ground
    const low = this.rail >= LM393.minVolts && this.ao > this.wiper * this.rail
    if (low === this.low) return
    this.low = low
    this.out.push({ pin: this.nodes.digital, level: low ? false : null, time } satisfies DigitalEdge)
  }

  override snapshot(): GasModuleSnapshot {
    return { ...super.snapshot(), alarm: { ao: this.ao, threshold: this.wiper * this.rail, low: this.low } }
  }
}

const compares = (module: GasModuleProfile): module is GasModuleProfile & { digital: string } => module.digital !== undefined

/** The part behind a board: with a comparator, or the bare sensor between the board's own heater nodes. */
export function gasModulePart(object: string, module: GasModuleProfile, props: Record<string, string> = {}): GasSensor {
  return compares(module) ? new GasModule(object, module, props) : new GasSensor(object, module.sensor, props, [module.rail, module.heaterSeries === undefined ? "GND" : HEATER_LOW])
}
