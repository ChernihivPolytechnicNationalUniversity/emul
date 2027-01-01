import { Cyw43439 } from "@/mcu/cyw43/chip"
import { boardMac } from "@/net/air"
import { RadioSeat } from "@/net/radio"
import type { PartStatus } from "@/schematic/types"
import type { DigitalEdge, DigitalPart, WordBus } from "./digital-part"

/** Raspberry Pi's address block. */
const RASPBERRY_PI = [0x28, 0xcd, 0xc1] as const
const LINES = ["GPIO0", "GPIO1", "GPIO2"] as const
const PINS = ["SCLK", "DI", "DO", "CS", "IRQ", "WL_ON", "BT_ON", ...LINES] as const
/** RM2 datasheet, RP-008943-DS-7, section 2.6: the supplies it takes, and below what the radio gets worse. */
export const RM2_SUPPLY = { vin: { min: 3, good: 3.2, max: 4.8 }, vddio: [{ typ: 1.8, min: 1.71, max: 1.89 }, { typ: 3.3, min: 3.135, max: 3.465 }] } as const
export const RM2_LOAD = "$irm2"
const OFF_OHMS = 1e9
/** Table 1 of the datasheet: how DO and nIRQ join the data line. */
export const RM2_THROUGH = { DO: 470, IRQ: 10e3 } as const
/** Tables 3 and 4 of the datasheet: what a pin loses of VDDIO at 2 mA; table 20 of the CYW43439's: how far over it an input may go. */
const LOSES = 0.4
const OVER = 0.5
/** The least VIN at which the regulators still hold: assumed, the datasheet only says what is allowed. */
const GONE = 2.7

export type Rm2Snapshot = { powered: boolean; running: boolean; wifi: boolean; vin: number; vddio: number; troubles: { key: string; title: string; detail: string; fix: string }[]; refused: string[]; status: PartStatus }

/** Raspberry Pi Radio Module 2: a CYW43439 whose bus and lines are pins on the sheet. */
export class Rm2 implements DigitalPart {
  readonly object: string
  readonly pins = PINS
  readonly outputs = ["DO", "IRQ", ...LINES]
  readonly senses = ["VIN", "VDDIO", "GND"]
  readonly supply = { vcc: "VDDIO", gnd: "GND" }
  readonly out: DigitalEdge[] = []
  readonly wordBus: WordBus = {
    clock: "SCLK",
    data: "DI",
    through: RM2_THROUGH,
    sound: (volts, high) => this.inRange && volts - LOSES >= this.thresholds()[1] && volts <= this.vddio + OVER && this.vddio - LOSES >= high,
    take: (value, count) => this.chip.take(value, count),
    give: (count) => this.chip.give(count),
    level: () => this.chip.output,
  }
  private readonly chip: Cyw43439
  private readonly seat = new RadioSeat()
  private readonly levels = new Map<string, boolean>()
  private readonly drives = new Map<string, boolean | null>(this.outputs.map((pin) => [pin, null]))
  private readonly refused = new Set<string>()
  private now = 0
  private vin = 0
  private vddio = 0
  private dead = false
  private amps = -1

  constructor(object: string, props: Record<string, string>) {
    this.object = object
    this.chip = new Cyw43439(() => this.now, Uint8Array.from(boardMac(RASPBERRY_PI, object)))
    this.chip.onLine = () => this.show()
    this.chip.onOutputs = () => this.show()
    this.chip.onUnsupported = (what) => this.refused.add(what)
    this.configure(props)
  }
  configure(props: Record<string, string>) {
    this.seat.take(props, { wifi: this.chip.wifi, ble: this.chip.ble }, (board) => (this.chip.control.mac = Uint8Array.from(boardMac(RASPBERRY_PI, board))))
  }
  dispose() {
    this.seat.leave()
  }
  reset() {
    this.now = this.vin = this.vddio = 0
    this.dead = false
    this.levels.clear()
    this.chip.setPower(false)
    for (const pin of this.outputs) this.drives.set(pin, null)
    this.out.length = 0
  }
  burn() {
    this.dead = true
    this.power()
  }
  drive(pin: string) {
    return this.drives.get(pin) ?? null
  }
  private show() {
    const { chip } = this
    const { outputs, driven } = chip.control
    this.set("DO", chip.output)
    this.set("IRQ", chip.interrupt)
    LINES.forEach((pin, n) => this.set(pin, (driven >> n) & 1 ? ((outputs >> n) & 1) === 1 : null))
  }
  private set(pin: string, level: boolean | null) {
    if (this.drives.get(pin) === level) return
    this.drives.set(pin, level)
    this.out.push({ pin, level, time: this.now })
  }
  private power() {
    const fed = !this.dead && this.vin >= GONE && this.vddio >= RM2_SUPPLY.vddio[0].min
    const on = fed && this.levels.get("WL_ON") === true
    if (!on) this.refused.clear()
    this.chip.setPower(on, fed && this.levels.get("BT_ON") === true)
  }
  input(pin: string, level: boolean, time: number) {
    this.now = Math.max(this.now, time)
    this.levels.set(pin, level)
    if (pin === "SCLK") this.chip.setClock(level, this.levels.get("DI") === true)
    else if (pin === "CS") this.chip.setSelected(!level)
    else if (pin === "WL_ON" || pin === "BT_ON") this.power()
    else {
      const n = LINES.indexOf(pin as (typeof LINES)[number])
      if (n >= 0) this.chip.control.inputs = (this.chip.control.inputs & ~(1 << n)) | (level ? 1 << n : 0)
    }
  }
  tick(time: number) {
    while (this.chip.due <= time) {
      this.now = Math.max(this.now, this.chip.due)
      this.chip.run()
    }
    this.now = Math.max(this.now, time)
    const { amps } = this.chip
    if (amps === this.amps) return false
    this.amps = amps
    return true
  }
  quietUntil() {
    return this.chip.due
  }
  analog(key: string) {
    if (key !== RM2_LOAD) return undefined
    return this.amps > 0 ? Math.max(this.vin, GONE) / this.amps : OFF_OHMS
  }
  sense(volts: (pin: string) => number, time: number) {
    const ground = volts("GND")
    this.now = Math.max(this.now, time)
    this.vin = volts("VIN") - ground
    this.vddio = volts("VDDIO") - ground
    this.power()
  }
  /** Tables 3 and 4 of the datasheet. */
  thresholds(vcc = this.vddio): [number, number] {
    return vcc < 2.5 ? [0.35 * vcc, 0.65 * vcc] : [0.8, 2]
  }
  private get inRange() {
    const { vin, vddio } = RM2_SUPPLY
    return !this.dead && this.vin >= vin.min && this.vin <= vin.max && vddio.some((r) => this.vddio >= r.min && this.vddio <= r.max)
  }
  private troubles() {
    const { vin, vddio } = RM2_SUPPLY
    const out: Rm2Snapshot["troubles"] = []
    const off = (name: string, v: number, range: string) => out.push({ key: name, title: `${name} is at ${v.toFixed(2)} V`, detail: `The module is made for ${range}.`, fix: `Feed ${name} with ${range}.` })
    if (this.vin > GONE && (this.vin < vin.min || this.vin > vin.max)) off("VIN", this.vin, `${vin.min} to ${vin.max} V`)
    else if (this.vin >= vin.min && this.vin < vin.good) out.push({ key: "VIN", title: `VIN is at ${this.vin.toFixed(2)} V`, detail: `Below ${vin.good} V the real radio reaches less far. εmul does not show that.`, fix: `Feed VIN with at least ${vin.good} V.` })
    if (this.vddio > 1 && !vddio.some((r) => this.vddio >= r.min && this.vddio <= r.max)) off("VDDIO", this.vddio, "1.8 or 3.3 V, within 5 %")
    return out
  }
  snapshot(): Rm2Snapshot {
    const { chip } = this
    const powered = chip.powered
    const status: PartStatus = !powered
      ? { text: "off", tone: "off", title: "WL_ON is low, or a supply is missing" }
      : chip.ready
        ? { text: "on", tone: "idle", title: "The radio chip runs its firmware" }
        : { text: "no firmware", tone: "idle", title: "The radio chip waits for its firmware" }
    return { powered, running: chip.ready, wifi: chip.control.up, vin: this.vin, vddio: this.vddio, troubles: this.troubles(), refused: [...this.refused], status }
  }
}
