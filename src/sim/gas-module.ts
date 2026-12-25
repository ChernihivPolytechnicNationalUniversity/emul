/**
 * MQ gas sensors on a breakout board: the sensor of `gas-sensor.ts` with its load resistor (AO) and a
 * comparator that pulls DO low once AO passes the trimmer's voltage. The comparator is an LM393 with an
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
  /** Resistor between the heater and ground, and the load the sensor divides against. */
  heaterSeries: number
  load: number
}

/** The node between the heater and its series resistor. */
export const HEATER_LOW = "$heater"

const fc22 = (sensor: string): GasModuleProfile => ({ id: `fc22-${sensor}`, board: "FC-22", sensor: GAS_SENSORS[sensor], heaterSeries: 5.1, load: 1e3 })

export const GAS_MODULES: Readonly<Record<string, GasModuleProfile>> = Object.fromEntries(["mq-2", "mq-3", "mq-9", "mq135"].map(fc22).map(m => [m.id, m]))
export const gasModuleOf = (def: string): GasModuleProfile | undefined => Object.hasOwn(GAS_MODULES, def) ? GAS_MODULES[def] : undefined

export const DEFAULT_THRESHOLD = 20

export function gasThreshold(props: Record<string, string>): number {
  const typed = props.threshold?.trim() ? Number(props.threshold) : NaN
  return Number.isFinite(typed) ? Math.max(0, Math.min(100, typed)) : DEFAULT_THRESHOLD
}

export type GasModuleSnapshot = GasSensorSnapshot & {
  /** Volts on AO and on the trimmer's wiper, and whether the comparator holds DO low. */
  alarm: { ao: number; threshold: number; low: boolean }
}

export class GasModule extends GasSensor {
  override readonly pins: readonly string[] = ["DO"]
  override readonly outputs: readonly string[] = ["DO"]
  override readonly senses: readonly string[] = ["VCC", "GND", "AO", HEATER_LOW]
  private wiper: number
  private ao = 0
  private vcc = 0
  private low = false

  constructor(object: string, module: GasModuleProfile, props: Record<string, string> = {}) {
    super(object, module.sensor, props, ["VCC", HEATER_LOW])
    this.wiper = gasThreshold(props) / 100
  }

  override configure(props: Record<string, string>) {
    super.configure(props)
    this.wiper = gasThreshold(props) / 100
  }

  override reset() {
    super.reset()
    this.ao = this.vcc = 0
    this.low = false
    this.out.length = 0
  }

  override drive(pin: string): boolean | null {
    return pin === "DO" && this.low ? false : null
  }

  override sense(volts: (pin: string) => number, time: number) {
    super.sense(volts, time)
    const ground = volts("GND")
    this.vcc = volts("VCC") - ground
    this.ao = volts("AO") - ground
    const low = this.vcc >= LM393.minVolts && this.ao > this.wiper * this.vcc
    if (low === this.low) return
    this.low = low
    this.out.push({ pin: "DO", level: low ? false : null, time } satisfies DigitalEdge)
  }

  override snapshot(): GasModuleSnapshot {
    return { ...super.snapshot(), alarm: { ao: this.ao, threshold: this.wiper * this.vcc, low: this.low } }
  }
}
