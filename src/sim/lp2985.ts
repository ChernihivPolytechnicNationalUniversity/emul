import type { DigitalEdge, DigitalPart } from "./digital-part"

/** TI SLVS522S: the band gap on BYPASS is 1.2 V (§5.3). It is "biased in the microampere range" (§7.1.3), with no figure for its resistance: 100 kΩ is assumed. */
export const LP2985_BYPASS = { volts: 1.2, ohms: 100e3 } as const
export const LP2985_SETPOINT = "$set"
const SETPOINT_STEP_VOLTS = 1e-3

/** The LP2985's error amplifier: it holds OUT at the chosen voltage in proportion to what is left of the band gap on BP. */
export class Lp2985 implements DigitalPart {
  readonly object: string
  readonly pins = [] as const
  readonly outputs = [] as const
  readonly senses = ["BP", "GND"] as const
  readonly out: DigitalEdge[] = []
  private nominal = 0
  private setpoint = 0
  private moved = false

  constructor(object: string, props: Record<string, string>) {
    this.object = object
    this.configure(props)
  }

  configure(props: Record<string, string>) {
    this.nominal = Number(props.vout ?? "3.3")
  }

  reset() {
    this.setpoint = 0
  }

  input() {}

  drive() {
    return null
  }

  sense(volts: (pin: string) => number) {
    const share = Math.max(0, volts("BP") - volts("GND")) / LP2985_BYPASS.volts
    const next = Math.round((this.nominal * share) / SETPOINT_STEP_VOLTS) * SETPOINT_STEP_VOLTS
    this.moved ||= next !== this.setpoint
    this.setpoint = next
  }

  analog(key: string): number | undefined {
    return key === LP2985_SETPOINT ? this.setpoint : undefined
  }

  tick(): boolean {
    const moved = this.moved
    this.moved = false
    return moved
  }

  snapshot() {
    return null
  }
}
