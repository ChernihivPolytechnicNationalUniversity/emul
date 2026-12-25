import type { PartState, PartStatus } from "@/schematic/types"
import type { DigitalEdge, DigitalPart } from "./digital-part"
import { UartReceiver, encodeFrame, frameSeconds, uartFormat } from "./uart-frame"

export type SonarProfile = {
  id: string
  name: string
  minVolts: number
  maxVolts: number
  triggerMin: number
  echoDelay: number
  noEcho: number
  minCm: number
  maxCm: number
  holdoff: number
  compensated: number | null
  singlePin: boolean
  uart: "us-100" | "jsn" | null
  idle: number
  running: number
}

const CLASSIC: SonarProfile = {
  id: "hc-sr04",
  name: "HC-SR04",
  minVolts: 4.5,
  maxVolts: 5.5,
  triggerMin: 10e-6,
  echoDelay: 450e-6,
  noEcho: 38e-3,
  minCm: 2,
  maxCm: 400,
  holdoff: 0,
  compensated: null,
  singlePin: false,
  uart: null,
  idle: 2e-3,
  running: 15e-3,
}

export const SONARS: Record<string, SonarProfile> = {
  "hc-sr04": CLASSIC,
  "hc-sr04-slow": { ...CLASSIC, id: "hc-sr04-slow", name: "HC-SR04 (slow revision)", echoDelay: 2250e-6 },
  "hc-sr04p": { ...CLASSIC, id: "hc-sr04p", name: "HC-SR04P", minVolts: 3, echoDelay: 20e-3, maxCm: 450, idle: 2.2e-3 },
  "rcwl-1601": { ...CLASSIC, id: "rcwl-1601", name: "RCWL-1601", minVolts: 3, maxCm: 450, idle: 2.2e-3 },
  "parallax-ping": { ...CLASSIC, id: "parallax-ping", name: "PING)))", triggerMin: 2e-6, echoDelay: 750e-6, noEcho: 18.5e-3, maxCm: 300, holdoff: 200e-6, singlePin: true, running: 30e-3 },
  "us-100": { ...CLASSIC, id: "us-100", name: "US-100", minVolts: 2.4, triggerMin: 5e-6, noEcho: 66e-3, maxCm: 450, compensated: 58.82e-6, uart: "us-100", idle: 2e-3 },
  "jsn-sr04t": { ...CLASSIC, id: "jsn-sr04t", name: "JSN-SR04T", minVolts: 3, noEcho: 40e-3 - 450e-6, minCm: 21, maxCm: 600, uart: "jsn", idle: 5e-3, running: 8e-3 },
}

export const sonarProfile = (def: string): SonarProfile | undefined => SONARS[def]

export const HCSR04 = {
  ...CLASSIC,
  soundAt0C: 331.5,
  soundPerC: 0.6,
  minC: -20,
  maxC: 40,
  defaultC: 20,
  defaultCm: 100,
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

export function hcSr04Target(state: PartState | undefined, profile: SonarProfile = CLASSIC): HcSr04Target {
  const raw = state?.value
  const cm = typeof raw === "number" && Number.isFinite(raw) ? raw : HCSR04.defaultCm
  return { cm: Math.max(HCSR04.minCm, Math.min(profile.maxCm, cm)), present: state?.on !== false }
}

export function inRange(target: HcSr04Target, profile: SonarProfile = CLASSIC) {
  return target.present && target.cm >= profile.minCm
}

export function hcSr04EchoWidth(target: HcSr04Target, celsius: number = HCSR04.defaultC, profile: SonarProfile = CLASSIC): number {
  if (!inRange(target, profile)) return profile.noEcho
  const perCm = profile.compensated ?? usPerCm(celsius) / 1e6
  return target.cm * perCm
}

export type SonarMode = "pulse" | "uart" | "uart-auto"

export function sonarMode(profile: SonarProfile, props: Record<string, string>): SonarMode {
  if (profile.uart === "us-100") return props.mode === "uart" ? "uart" : "pulse"
  if (profile.uart === "jsn") return props.mode === "1" ? "uart-auto" : props.mode === "2" ? "uart" : "pulse"
  return "pulse"
}

export type HcSr04Snapshot = {
  part: string
  mode: SonarMode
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
  commands: number
  status: PartStatus
}

const label = (t: HcSr04Target) => (t.present ? `${Math.round(t.cm * 10) / 10} cm` : "no echo")

export function hcSr04Status(s: Omit<HcSr04Snapshot, "status">, time: number, profile: SonarProfile = CLASSIC): PartStatus {
  const text = label(s.target)
  if (!s.powered) return { text, tone: "off", title: `No power: VCC is ${s.vcc.toFixed(2)} V, the module needs ${profile.minVolts}–${profile.maxVolts} V` }
  if (s.busy && time < s.busy.fall) {
    const progress = Math.max(0, Math.min(1, (time - s.busy.from) / (s.busy.fall - s.busy.from)))
    return { text, tone: "busy", progress, title: `Measuring · ECHO ${Math.round((s.busy.fall - s.busy.rise) * 1e6)} µs` }
  }
  if (s.shortTriggers && s.measurements === 0) return { text, tone: "warn", title: `Trigger pulses shorter than ${profile.triggerMin * 1e6} µs are ignored` }
  return { text, tone: "idle", title: `${profile.name} · ${text} · ${s.air} °C` }
}

const UART = uartFormat(9600)
const JSN_PERIOD = 100e-3
const US100_TEMP_OFFSET = 45

export class HcSr04 implements DigitalPart {
  readonly object: string
  readonly pins: readonly string[]
  readonly outputs: readonly string[]
  readonly senses = ["VCC", "GND"] as const
  readonly out: DigitalEdge[] = []
  private readonly profile: SonarProfile
  private readonly trigPin: string
  private readonly echoPin: string
  private mode: SonarMode = "pulse"
  private target: HcSr04Target
  private air: number = HCSR04.defaultC
  private vcc = 0
  private trig = false
  private trigAt = -Infinity
  private busy: HcSr04Snapshot["busy"] = null
  private releaseAt = -Infinity
  private lastTrigger: number | null = null
  private shortTriggers = 0
  private ignoredTriggers = 0
  private measurements = 0
  private lastEcho: number | null = null
  private commands = 0
  private rx = new UartReceiver(UART)
  private rxDue = Infinity
  private rxLast = -Infinity
  private txUntil = -Infinity
  private nextAuto = Infinity
  private time = 0
  private loadCurrent = -1
  private loadOhms = 1e9

  constructor(object: string, profile: SonarProfile, props: Record<string, string> = {}) {
    this.object = object
    this.profile = profile
    this.trigPin = profile.singlePin ? "SIG" : "TRIG"
    this.echoPin = profile.singlePin ? "SIG" : "ECHO"
    this.pins = profile.singlePin ? ["SIG"] : ["TRIG", "ECHO"]
    this.outputs = profile.singlePin ? ["SIG"] : ["ECHO"]
    this.target = hcSr04Target(undefined, profile)
    this.mode = sonarMode(profile, props)
    this.reset()
  }

  configure(props: Record<string, string>) {
    this.mode = sonarMode(this.profile, props)
  }

  outdated(props: Record<string, string>) {
    return sonarMode(this.profile, props) !== this.mode
  }

  reset() {
    this.trig = false
    this.trigAt = -Infinity
    this.busy = null
    this.releaseAt = -Infinity
    this.lastTrigger = null
    this.shortTriggers = 0
    this.ignoredTriggers = 0
    this.measurements = 0
    this.lastEcho = null
    this.commands = 0
    this.rx = new UartReceiver(UART)
    this.rxDue = Infinity
    this.rxLast = -Infinity
    this.txUntil = -Infinity
    this.nextAuto = this.mode === "uart-auto" ? JSN_PERIOD : Infinity
    this.time = 0
    this.out.length = 0
    if (this.mode !== "pulse") this.out.push({ pin: this.echoPin, level: true, time: 0 })
  }

  private get powered() {
    return this.vcc >= this.profile.minVolts
  }

  private setEcho(level: boolean | null, time: number) {
    this.out.push({ pin: this.echoPin, level, time })
  }

  drive(pin: string): boolean | null {
    if (pin !== this.echoPin) return null
    if (this.mode !== "pulse") return true
    if (this.profile.singlePin) {
      if (!this.busy || this.time >= this.releaseAt) return null
      return this.time >= this.busy.rise && this.time < this.busy.fall
    }
    return this.busy !== null && this.time >= this.busy.rise && this.time < this.busy.fall
  }

  thresholds(): [falling: number, rising: number] {
    return [HCSR04.vil, HCSR04.vih]
  }

  interact(part: string, state: PartState) {
    if (part === HCSR04_TARGET) this.target = hcSr04Target(state, this.profile)
    if (part === HCSR04_AIR) this.air = hcSr04Air(state)
  }

  sense(volts: (pin: string) => number, time: number) {
    const was = this.powered
    this.vcc = Math.max(0, volts("VCC") - volts("GND"))
    this.time = Math.max(this.time, time)
    if (was && !this.powered) this.abort(time)
  }

  input(pin: string, level: boolean, time: number) {
    if (pin !== this.trigPin) return
    this.time = Math.max(this.time, time)
    if (this.mode === "uart") {
      if (!this.powered) return
      this.rx.edge({ time, level })
      this.rxLast = time
      if (!level && this.rxDue === Infinity) this.rxDue = time + frameSeconds(UART)
      return
    }
    if (this.mode === "uart-auto") return
    if (this.profile.singlePin && this.busy && time < this.releaseAt) return
    if (level === this.trig) return
    this.trig = level
    if (level) {
      this.trigAt = time
      return
    }
    if (!this.powered) return
    if (time - this.trigAt < this.profile.triggerMin - 1e-9) {
      this.shortTriggers++
      return
    }
    if (this.busy && time < this.busy.fall) {
      this.ignoredTriggers++
      return
    }
    this.lastTrigger = time - this.trigAt
    this.measure(time)
  }

  private measure(time: number) {
    const rise = time + this.profile.echoDelay
    const fall = rise + hcSr04EchoWidth(this.target, this.air, this.profile)
    this.busy = { from: time, rise, fall }
    this.releaseAt = fall + this.profile.holdoff
    this.lastEcho = fall - rise
    this.measurements++
    if (this.profile.singlePin) this.setEcho(false, rise - this.profile.holdoff)
    this.setEcho(true, rise)
    this.setEcho(false, fall)
    if (this.profile.singlePin) this.setEcho(null, this.releaseAt)
  }

  private millimetres(): number {
    if (!inRange(this.target, this.profile)) return 0
    const cm = this.profile.compensated !== null ? this.target.cm : (this.target.cm * usPerCm(this.air)) / usPerCm(HCSR04.defaultC)
    return Math.round(cm * 10)
  }

  private send(bytes: number[], at: number) {
    let t = Math.max(at, this.txUntil)
    for (const b of bytes) {
      for (const e of encodeFrame(b, t, UART)) this.setEcho(e.level, e.time)
      t += frameSeconds(UART)
    }
    this.txUntil = t
    this.measurements++
  }

  private jsnFrame(): number[] {
    const mm = this.millimetres()
    const h = (mm >> 8) & 0xff
    const l = mm & 0xff
    return [0xff, h, l, (0xff + h + l) & 0xff]
  }

  private onCommand(byte: number, time: number) {
    this.commands++
    const profile = this.profile
    if (profile.uart === "us-100") {
      if (byte === 0x55) {
        const mm = this.millimetres()
        const ready = time + profile.echoDelay + hcSr04EchoWidth(this.target, this.air, profile)
        this.send([(mm >> 8) & 0xff, mm & 0xff], ready)
      } else if (byte === 0x50) this.send([Math.max(0, Math.min(255, Math.round(this.air) + US100_TEMP_OFFSET))], time)
    } else if (profile.uart === "jsn" && byte === 0x55) {
      this.send(this.jsnFrame(), time + profile.echoDelay + hcSr04EchoWidth(this.target, this.air, profile))
    }
  }

  private abort(time: number) {
    if (!this.busy) return
    this.busy = null
    this.setEcho(this.profile.singlePin ? null : false, time)
  }

  tick(time: number): boolean {
    this.time = Math.max(this.time, time)
    if (this.busy && time >= this.releaseAt && time >= this.busy.fall) this.busy = null
    if (time >= this.rxDue) {
      this.rx.poll(time)
      for (const w of this.rx.words.splice(0)) if (!w.framingError && !w.break) this.onCommand(w.value, time)
      this.rxDue = this.rxLast > time - frameSeconds(UART) ? this.rxLast + frameSeconds(UART) : Infinity
    }
    if (this.mode === "uart-auto" && this.powered && time >= this.nextAuto) {
      this.send(this.jsnFrame(), time)
      this.nextAuto = time + JSN_PERIOD
    }
    const i = this.current()
    if (i === this.loadCurrent) return false
    this.loadCurrent = i
    this.loadOhms = this.vcc > 0.1 ? this.vcc / i : 1e9
    return true
  }

  quietUntil(): number {
    let next = Math.min(this.rxDue, this.mode === "uart-auto" ? this.nextAuto : Infinity)
    if (this.busy) next = Math.min(next, Math.max(this.busy.fall, this.releaseAt))
    return next
  }

  private current(): number {
    if (!this.powered) return 0
    return this.busy ? this.profile.running : this.profile.idle
  }

  analog(key: string): number | undefined {
    return key === HCSR04_SUPPLY_KEY ? this.loadOhms : undefined
  }

  snapshot(): HcSr04Snapshot {
    const s = {
      part: this.profile.id,
      mode: this.mode,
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
      commands: this.commands,
    }
    return { ...s, status: hcSr04Status(s, this.time, this.profile) }
  }
}
