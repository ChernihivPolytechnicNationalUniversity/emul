import type { PartState, PartStatus } from "@/schematic/types"
import type { DigitalEdge, DigitalPart } from "./digital-part"

export const HCSR04 = {
  triggerMin: 10e-6,
  echoDelay: 450e-6,
  soundAt0C: 331.5,
  soundPerC: 0.6,
  minC: -20,
  maxC: 40,
  defaultC: 20,
  noEcho: 38e-3,
  minCm: 2,
  maxCm: 400,
  defaultCm: 100,
  minVolts: 4.5,
  idle: 2e-3,
  running: 15e-3,
  vil: 0.8,
  vih: 2.0,
} as const

export const HCSR04_SUPPLY_KEY = "$isr04"
export const HCSR04_TARGET = "TARGET"
export const HCSR04_AIR = "AIR"

export function hcSr04Air(state: PartState | undefined): number {
  const raw = state?.value
  const c = typeof raw === "number" && Number.isFinite(raw) ? raw : HCSR04.defaultC
  return Math.max(HCSR04.minC, Math.min(HCSR04.maxC, c))
}

export const soundSpeed = (celsius: number) => HCSR04.soundAt0C + HCSR04.soundPerC * celsius

export const usPerCm = (celsius: number) => 2e4 / soundSpeed(celsius)

export type HcSr04Target = { cm: number; present: boolean }

export function hcSr04Target(state: PartState | undefined): HcSr04Target {
  const raw = state?.value
  const cm = typeof raw === "number" && Number.isFinite(raw) ? raw : HCSR04.defaultCm
  return { cm: Math.max(HCSR04.minCm, Math.min(HCSR04.maxCm, cm)), present: state?.on !== false }
}

export const hcSr04EchoWidth = (target: HcSr04Target, celsius: number = HCSR04.defaultC) => (target.present ? (target.cm * usPerCm(celsius)) / 1e6 : HCSR04.noEcho)

export type HcSr04Snapshot = {
  target: HcSr04Target
  air: number
  powered: boolean
  vcc: number
  busy: { from: number; rise: number; fall: number } | null
  lastTrigger: number | null
  shortTriggers: number
  ignoredTriggers: number
  measurements: number
  lastEcho: number | null
  status: PartStatus
}

const label = (t: HcSr04Target) => (t.present ? `${Math.round(t.cm * 10) / 10} cm` : "no echo")

export function hcSr04Status(s: Omit<HcSr04Snapshot, "status">, time: number): PartStatus {
  const text = label(s.target)
  if (!s.powered) return { text, tone: "off", title: `No power: VCC is ${s.vcc.toFixed(2)} V, the module needs ${HCSR04.minVolts}–5.5 V` }
  if (s.busy && time < s.busy.fall) {
    const progress = Math.max(0, Math.min(1, (time - s.busy.from) / (s.busy.fall - s.busy.from)))
    return { text, tone: "busy", progress, title: `Measuring · ECHO ${Math.round((s.busy.fall - s.busy.rise) * 1e6)} µs` }
  }
  if (s.shortTriggers && s.measurements === 0) return { text, tone: "warn", title: `TRIG pulses shorter than ${HCSR04.triggerMin * 1e6} µs are ignored` }
  return { text, tone: "idle", title: s.target.present ? `Obstacle at ${text} · ${s.air} °C · ECHO ${Math.round(hcSr04EchoWidth(s.target, s.air) * 1e6)} µs` : `Nothing in range · ECHO ${HCSR04.noEcho * 1e3} ms` }
}

export class HcSr04 implements DigitalPart {
  readonly object: string
  readonly pins = ["TRIG", "ECHO"] as const
  readonly outputs = ["ECHO"] as const
  readonly senses = ["VCC", "GND"] as const
  readonly out: DigitalEdge[] = []
  private target: HcSr04Target = hcSr04Target(undefined)
  private air: number = HCSR04.defaultC
  private vcc = 0
  private trig = false
  private trigAt = -Infinity
  private busy: HcSr04Snapshot["busy"] = null
  private lastTrigger: number | null = null
  private shortTriggers = 0
  private ignoredTriggers = 0
  private measurements = 0
  private lastEcho: number | null = null
  private time = 0
  private loadCurrent = -1
  private loadOhms = 1e9

  constructor(object: string) {
    this.object = object
  }

  configure() {}

  reset() {
    this.trig = false
    this.trigAt = -Infinity
    this.busy = null
    this.lastTrigger = null
    this.shortTriggers = 0
    this.ignoredTriggers = 0
    this.measurements = 0
    this.lastEcho = null
    this.time = 0
    this.out.length = 0
  }

  private get powered() {
    return this.vcc >= HCSR04.minVolts
  }

  drive(pin: string): boolean | null {
    if (pin !== "ECHO") return null
    return this.busy !== null && this.time >= this.busy.rise && this.time < this.busy.fall
  }

  thresholds(): [falling: number, rising: number] {
    return [HCSR04.vil, HCSR04.vih]
  }

  interact(part: string, state: PartState) {
    if (part === HCSR04_TARGET) this.target = hcSr04Target(state)
    if (part === HCSR04_AIR) this.air = hcSr04Air(state)
  }

  sense(volts: (pin: string) => number, time: number) {
    const was = this.powered
    this.vcc = Math.max(0, volts("VCC") - volts("GND"))
    this.time = Math.max(this.time, time)
    if (was && !this.powered) this.abort(time)
  }

  input(pin: string, level: boolean, time: number) {
    if (pin !== "TRIG" || level === this.trig) return
    this.trig = level
    this.time = Math.max(this.time, time)
    if (level) {
      this.trigAt = time
      return
    }
    if (!this.powered) return
    if (time - this.trigAt < HCSR04.triggerMin - 1e-9) {
      this.shortTriggers++
      return
    }
    if (this.busy && time < this.busy.fall) {
      this.ignoredTriggers++
      return
    }
    this.lastTrigger = time - this.trigAt
    const rise = time + HCSR04.echoDelay
    const fall = rise + hcSr04EchoWidth(this.target, this.air)
    this.busy = { from: time, rise, fall }
    this.lastEcho = fall - rise
    this.measurements++
    this.out.push({ pin: "ECHO", level: true, time: rise })
    this.out.push({ pin: "ECHO", level: false, time: fall })
  }

  private abort(time: number) {
    if (!this.busy) return
    this.busy = null
    this.out.push({ pin: "ECHO", level: false, time })
  }

  tick(time: number): boolean {
    this.time = Math.max(this.time, time)
    if (this.busy && time >= this.busy.fall) this.busy = null
    const i = this.current()
    if (i === this.loadCurrent) return false
    this.loadCurrent = i
    this.loadOhms = this.vcc > 0.1 ? this.vcc / i : 1e9
    return true
  }

  quietUntil(): number {
    return this.busy ? this.busy.fall : Infinity
  }

  private current(): number {
    if (!this.powered) return 0
    return this.busy ? HCSR04.running : HCSR04.idle
  }

  analog(key: string): number | undefined {
    return key === HCSR04_SUPPLY_KEY ? this.loadOhms : undefined
  }

  snapshot(): HcSr04Snapshot {
    const s = {
      target: this.target,
      air: this.air,
      powered: this.powered,
      vcc: this.vcc,
      busy: this.busy,
      lastTrigger: this.lastTrigger,
      shortTriggers: this.shortTriggers,
      ignoredTriggers: this.ignoredTriggers,
      measurements: this.measurements,
      lastEcho: this.lastEcho,
    }
    return { ...s, status: hcSr04Status(s, this.time) }
  }
}
