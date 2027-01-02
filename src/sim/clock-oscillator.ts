import type { DigitalEdge, DigitalPart } from "./digital-part"
import { parseValue } from "./units"

/** SiTime SiT8008B rev 1.08: VOH 90 % of Vdd at −4 mA on 3.3 V (p. 2), Vdd from 1.62 V (p. 1, Vdd_YY). */
export const CLOCK_OSCILLATOR = { outputOhms: (0.1 * 3.3) / 4e-3, minVolts: 1.62 } as const

/** Above this the output is its mean voltage: a clock of megahertz has hundreds of edges in one step of the solver. */
export const FASTEST_DRAWN_HZ = 100e3

export class ClockOscillator implements DigitalPart {
  readonly object: string
  readonly pins = ["OUT"] as const
  readonly outputs = ["OUT"] as const
  readonly senses = ["VCC", "GND"] as const
  readonly out: DigitalEdge[] = []
  private readonly value: string
  private readonly halfPeriod: number
  private readonly drawn: boolean
  private vcc = 0
  private since: number | null = null
  private sent = 0

  constructor(object: string, props: Record<string, string>) {
    this.object = object
    this.value = props.value ?? ""
    const hz = parseValue(this.value)
    this.halfPeriod = hz > 0 ? 1 / (2 * hz) : Infinity
    this.drawn = hz <= FASTEST_DRAWN_HZ
  }

  configure() {}

  outdated(props: Record<string, string>) {
    return (props.value ?? "") !== this.value
  }

  reset() {
    this.vcc = 0
    this.since = null
    this.sent = 0
    this.out.length = 0
  }

  input() {}

  sense(volts: (pin: string) => number, time: number) {
    this.vcc = volts("VCC") - volts("GND")
    const runs = this.vcc >= CLOCK_OSCILLATOR.minVolts && this.halfPeriod < Infinity
    if (runs === (this.since !== null)) return
    this.since = runs ? time : null
    this.sent = 0
    if (this.drawn) this.out.push({ pin: "OUT", level: runs ? false : null, time })
  }

  drive(): boolean | null {
    return this.since === null || !this.drawn ? null : this.sent % 2 === 1
  }

  analog(key: string): number | undefined {
    if (key !== "OUT" || this.drawn) return undefined
    return this.since === null ? 0 : this.vcc / 2
  }

  tick(time: number): boolean {
    if (this.since === null) return false
    if (!this.drawn) return true
    for (let at = this.edge(this.sent + 1); at <= time; at = this.edge(this.sent + 1)) {
      this.sent++
      this.out.push({ pin: "OUT", level: this.sent % 2 === 1, time: at })
    }
    return false
  }

  quietUntil(): number {
    return this.since === null || !this.drawn ? Infinity : this.edge(this.sent + 1)
  }

  snapshot() {
    return null
  }

  private edge(n: number) {
    return this.since! + n * this.halfPeriod
  }
}
