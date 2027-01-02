import type { DigitalEdge, DigitalPart } from "./digital-part"

/** TI SLVS522S: the band gap on BYPASS is 1.2 V (§5.3). It is "biased in the microampere range" (§7.1.3), with no figure for its resistance: 100 kΩ is assumed. */
export const LP2985_BYPASS = { volts: 1.2, ohms: 100e3 } as const
export const LP2985_SETPOINT = "$set"
export const LP2985_BANDGAP = "$bandgap"
/** ON/OFF, TI SLVS522S §5.5, the new chip. */
const ON = { above: 0.85, below: 0.72 }
const SETPOINT_STEP_VOLTS = 1e-3

/** The LP2985's error amplifier: it holds OUT at the chosen voltage in proportion to what is left of the band gap on BP. */
export class Lp2985 implements DigitalPart {
  readonly object: string
  readonly pins = [LP2985_BANDGAP] as const
  readonly outputs = [LP2985_BANDGAP] as const
  readonly senses = ["IN", "EN", "BP", "GND"] as const
  readonly out: DigitalEdge[] = []
  private nominal = 0
  private setpoint = 0
  private moved = false
  private on = false

  constructor(object: string, props: Record<string, string>) {
    this.object = object
    this.configure(props)
  }

  configure(props: Record<string, string>) {
    this.nominal = Number(props.vout ?? "3.3")
    if (!this.on) this.setpoint = this.nominal
  }

  reset() {
    this.setpoint = this.nominal
    this.on = false
  }

  input() {}

  drive() {
    return null
  }

  sense(volts: (pin: string) => number) {
    const ground = volts("GND")
    const on = volts("IN") - ground > LP2985_BYPASS.volts && volts("EN") - ground > (this.on ? ON.below : ON.above)
    const share = Math.max(0, volts("BP") - ground) / LP2985_BYPASS.volts
    const next = Math.round((this.nominal * share) / SETPOINT_STEP_VOLTS) * SETPOINT_STEP_VOLTS
    this.moved ||= next !== this.setpoint || on !== this.on
    this.on = on
    this.setpoint = next
  }

  analog(key: string): number | undefined {
    if (key === LP2985_BANDGAP) return this.on ? LP2985_BYPASS.volts : 0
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
