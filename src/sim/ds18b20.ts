/**
 * The DS18B20 programmable-resolution 1-Wire thermometer (Analog Devices/Maxim data sheet
 * 19-7487; emul-kb protocols/research/ds18b20.md): the 1-Wire slave of `onewire.ts` with the
 * thermometer's function layer on top.
 *
 *  - Scratchpad (9 bytes): temperature LSB/MSB, TH, TL, configuration, three reserved bytes,
 *    CRC. At power-on the temperature register holds +85 °C (0x0550) and TH, TL and the
 *    configuration are recalled from EEPROM.
 *  - CONVERT T (0x44) takes tCONV by resolution (9–12 bits: 93.75/187.5/375/750 ms max). An
 *    externally powered sensor answers read slots with 0 while converting and 1 when done;
 *    a parasite-powered one cannot, so the master waits tCONV with the line held high (a
 *    strong pull-up). A conversion starved of current (DQ sagging under VPU's 3.0 V minimum
 *    through a resistor pull-up) does not complete: the register keeps what it had — 85 °C after
 *    power-on, the trap every DS18B20 tutorial warns about.
 *  - WRITE SCRATCHPAD (0x4E) takes TH, TL and the configuration (only R1/R0 are writable);
 *    READ SCRATCHPAD (0xBE) sends the 9 bytes; COPY SCRATCHPAD (0x48) writes TH, TL and the
 *    configuration to EEPROM in tWR (10 ms); RECALL E² (0xB8) brings them back; READ POWER
 *    SUPPLY (0xB4): a parasite-powered sensor pulls the read slot low.
 *  - ALARM SEARCH finds the sensor when its last conversion's integer part is ≥ TH or ≤ TL.
 *
 * Power is sensed, not declared: VDD tied to ground (below 0.5 V) is parasite mode, the sensor
 * living off DQ. Its current shows in the circuit as live loads: from VDD in external power,
 * from DQ in parasite mode — so a 4.7 kΩ pull-up really does sag under a conversion.
 */
import { OneWireSlave, crc8, romCode } from "./onewire"
import type { PartStatus } from "@/schematic/types"
import { formatSI } from "./units"

export const DS18B20_FAMILY = 0x28

/** Live load keys: the sensor's current from VDD (external power) and from DQ (parasite power). */
export const DS18B20_VDD_KEY = "$idd"
export const DS18B20_DQ_KEY = "$idq"

/** tCONV by resolution, 9–12 bits: the data sheet's maximum (AC Electrical Characteristics) — what a parasite-powered master waits. */
export const DS18B20_TCONV_MAX = [93.75e-3, 187.5e-3, 375e-3, 750e-3] as const
/** What a genuine part takes (Petrich, family A1: 584–615 ms at 12 bits, proportionally less below): an externally powered one says done after this. */
export const DS18B20_TCONV = [75e-3, 150e-3, 300e-3, 600e-3] as const
/** EEPROM write cycle (tWR). */
export const DS18B20_TWR = 10e-3
/** Recall E² completes within this; the data sheet gives no figure, a genuine part takes microseconds. */
const RECALL_TIME = 100e-6

/** Supply: VDD 3.0–5.5 V; parasite power needs DQ (VPU) ≥ 3.0 V while converting or copying. */
const VDD_MIN = 3.0
const VDD_MAX = 5.5
const VPU_MIN = 3.0
/** Below this VDD counts as tied to ground: parasite power. */
const PARASITE_VDD = 0.5
/** The die resets below this (its internal supply, VDD or DQ through the parasite diode): a conversion sagging DQ under it ends in a power-on reset, 85 °C (Petrich). */
const POR_VOLTS = 2.8
/** Parasite power: a reset pulse longer than this may power-on-reset the part (data sheet note 13: tRSTL > 960 µs). */
const PARASITE_RESET_POR = 960e-6
/** Parasite power: the internal capacitor keeps the die alive through slots and reset pulses; a line low longer than this discharges it. */
const PARASITE_HOLDUP = 5e-3

/** Currents (§DC Electrical Characteristics): active 1 mA typical, standby 750 nA typical. */
const I_ACTIVE = 1e-3
const I_STANDBY = 750e-9
/** Open (no load): what a live resistor with nothing to carry is. */
const OPEN = 1e9

/** Factory EEPROM contents of a genuine part: TH +75 °C, TL +70 °C, 12-bit resolution. */
export const DS18B20_FACTORY = { th: 0x4b, tl: 0x46, config: 0x7f } as const
/** Reserved scratchpad bytes 5 and 7 of a genuine part; byte 6 is 0x0C at power-on and 0x10 − (LSB & 0x0F) after a conversion (Petrich, family A1). */
const RESERVED_5 = 0xff
const RESERVED_7 = 0x10
const BYTE6_POR = 0x0c

export const DS18B20_COMMANDS: Record<number, string> = {
  0x44: "CONVERT T",
  0x4e: "WRITE SCRATCHPAD",
  0xbe: "READ SCRATCHPAD",
  0x48: "COPY SCRATCHPAD",
  0xb8: "RECALL E²",
  0xb4: "READ POWER SUPPLY",
}

export type Ds18b20Power = "off" | "external" | "parasite"

export type Ds18b20Snapshot = {
  rom: number[]
  /** The temperature the sensor is at (°C), as set on the field. */
  ambient: number
  /** The temperature register (°C), what a READ SCRATCHPAD returns. */
  reading: number
  resolution: 9 | 10 | 11 | 12
  scratchpad: number[]
  power: Ds18b20Power
  /** Busy with a conversion, a copy or a recall: what and until when (loop seconds). */
  busy: { what: "convert" | "copy" | "recall"; from: number; until: number } | null
  /** The last conversion did not complete (parasite power without a strong pull-up). */
  starved: boolean
  alarm: boolean
  conversions: number
  warnings: string[]
  /** The alarm limits in the scratchpad, °C (signed bytes). */
  th: number
  tl: number
  /** The field's tag over the sensor. */
  status: PartStatus
}

const degrees = (c: number) => `${c.toFixed(1)} °C`

/** The tag over a sensor: what it feels, and — when a read now would not return that — why. */
export function ds18b20Status(s: Omit<Ds18b20Snapshot, "status">, time: number, ref = "The sensor"): PartStatus {
  const feels = degrees(s.ambient)
  const reg = `register ${degrees(s.reading)}`
  if (s.power === "off") return { text: feels, tone: "off", title: `${ref}: no power — VDD and DQ are low` }
  if (s.busy?.what === "convert") {
    const ms = (v: number) => Math.round(v * 1e3)
    const length = s.busy.until - s.busy.from
    const done = Math.max(0, Math.min(length, time - s.busy.from))
    return { text: feels, tone: s.starved ? "warn" : "busy", progress: done / length, title: `Converting · ${s.resolution}-bit · ${ms(done)} of ${ms(length)} ms${s.starved ? " · starved: it will not complete" : ""}` }
  }
  if (s.starved) return { text: `⚡${feels} →85`, tone: "warn", title: `Parasite power starved: DQ fell below 3.0 V during the conversion and the register kept ${degrees(s.reading)}. Hold DQ high (a strong pull-up) for tCONV, or power VDD.` }
  if (!s.conversions && s.reading === 85) return { text: `↺${feels} →85`, tone: "warn", title: `Power-on value: no conversion yet, a read returns 85.0 °C` }
  // The alarm flag is a register state, not a fault (a factory part, TL +70 °C, raises it at room temperature): marked, not alarmed.
  if (s.alarm) return { text: `${feels} ▲`, tone: "idle", title: `${ref} feels ${feels} · alarm flag set: the last conversion, ${degrees(s.reading)}, is ≥ TH ${s.th} °C or ≤ TL ${s.tl} °C (ALARM SEARCH finds it)` }
  return { text: feels, tone: "idle", title: `${ref} feels ${feels} · ${s.power} power · ${reg}` }
}

/** The temperature register for `celsius` at `bits` of resolution: two's complement in 1/16 °C, the undefined low bits 0. */
export function ds18b20Raw(celsius: number, bits: 9 | 10 | 11 | 12): number {
  const clamped = Math.max(-55, Math.min(125, celsius))
  const sixteenths = Math.round(clamped * 16)
  const drop = 12 - bits
  return ((sixteenths >> drop) << drop) & 0xffff
}

/** The register back in °C. */
export function ds18b20Celsius(raw: number): number {
  return ((raw << 16) >> 16) / 16
}

const resolutionOf = (config: number) => (9 + ((config >>> 5) & 3)) as 9 | 10 | 11 | 12

/** A serial for the object, stable across runs: the same part keeps its ROM code. */
export function ds18b20Serial(seed: string): number[] {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0
  const g = Math.imul(h ^ 0x5bd1e995, 0x27d4eb2d) >>> 0
  return [h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff, (h >>> 24) & 0xff, g & 0xff, 0]
}

/** Parse a serial given in the inspector: 12 hex digits, most significant first (as printed). */
export function parseSerial(text: string | undefined): number[] | null {
  const t = (text ?? "").replace(/[\s:-]/g, "")
  if (!/^[0-9a-f]{12}$/i.test(t)) return null
  const out: number[] = []
  for (let i = 10; i >= 0; i -= 2) out.push(parseInt(t.slice(i, i + 2), 16))
  return out
}

export class Ds18b20 extends OneWireSlave {
  readonly pins = ["DQ", "VDD", "GND"] as const
  readonly supply = { vcc: "VDD", gnd: "GND" }
  private romBytes: number[]
  private ambient = 22
  /** The temperature register, TH, TL, configuration. */
  private temp = 0x0550
  private byte6 = BYTE6_POR
  private th: number = DS18B20_FACTORY.th
  private tl: number = DS18B20_FACTORY.tl
  private config: number = DS18B20_FACTORY.config
  private eeprom: { th: number; tl: number; config: number } = { ...DS18B20_FACTORY }
  /** WRITE SCRATCHPAD: which of TH, TL, configuration comes next. */
  private writing = -1
  private busy: { what: "convert" | "copy" | "recall"; from: number; until: number } | null = null
  private starved = false
  private power: Ds18b20Power = "off"
  private vdd = 0
  private dqVolts = 0
  private dqHighAt = -Infinity
  private time = 0
  private conversions = 0
  private alarmFlag = false
  private loadVdd = OPEN
  private loadDq = OPEN
  private readonly warnings = new Map<string, { text: string; at: number }>()

  constructor(object: string, props: Record<string, string>) {
    super(object, "DQ")
    this.romBytes = romCode(DS18B20_FAMILY, ds18b20Serial(object))
    this.configure(props)
  }

  configure(props: Record<string, string>) {
    const serial = parseSerial(props.serial) ?? ds18b20Serial(this.object)
    this.romBytes = romCode(DS18B20_FAMILY, serial)
    const t = Number.parseFloat(props.temperature ?? "")
    if (Number.isFinite(t)) this.ambient = t
  }

  /** The temperature the sensor is at, °C (the field's control). */
  setAmbient(celsius: number) {
    this.ambient = celsius
  }

  reset() {
    super.reset()
    this.powerOnReset()
    this.power = "off"
    this.vdd = 0
    this.dqVolts = 0
    this.dqHighAt = -Infinity
    this.time = 0
    this.conversions = 0
    this.loadVdd = this.loadDq = OPEN
    this.warnings.clear()
  }

  /** Power-on: 85 °C in the register, TH/TL/configuration from EEPROM, nothing in progress. */
  private powerOnReset() {
    this.temp = 0x0550
    this.byte6 = BYTE6_POR
    this.th = this.eeprom.th
    this.tl = this.eeprom.tl
    this.config = this.eeprom.config
    this.busy = null
    this.writing = -1
    this.alarmFlag = false
    this.expectReads(false)
  }

  protected rom() {
    return this.romBytes
  }

  protected alive() {
    return this.power !== "off"
  }

  protected alarm() {
    return this.alarmFlag
  }

  protected onReset(time: number, low: number) {
    // A reset ends WRITE SCRATCHPAD wherever it was (bytes written so far stay, §WRITE SCRATCHPAD).
    this.writing = -1
    this.expectReads(false)
    this.finish(time)
    if (this.power === "parasite" && low > PARASITE_RESET_POR) {
      this.powerOnReset()
      this.warn("long-reset", `A ${Math.round(low * 1e6)} µs reset on parasite power drained the part: power-on reset, 85 °C (keep tRSTL ≤ 960 µs)`, time)
    }
  }

  protected idleBit(time: number) {
    this.finish(time)
    if (this.pendingPowerAnswer) {
      this.pendingPowerAnswer = false
      return this.power !== "parasite"
    }
    // Busy: 0 until done, then 1 — in external power only; a parasite-powered sensor cannot pull the line it lives on.
    return this.busy === null || this.power === "parasite"
  }
  private pendingPowerAnswer = false

  protected onFunction(command: number, time: number) {
    this.finish(time)
    this.expectReads(false)
    this.writing = -1
    switch (command) {
      case 0x44: {
        const bits = resolutionOf(this.config)
        this.start("convert", time, DS18B20_TCONV[bits - 9])
        return
      }
      case 0x4e:
        this.writing = 0
        return
      case 0xbe:
        this.send(this.scratchpad())
        return
      case 0x48:
        this.start("copy", time, DS18B20_TWR)
        return
      case 0xb8:
        this.start("recall", time, RECALL_TIME)
        return
      case 0xb4:
        this.pendingPowerAnswer = true
        this.expectReads(true)
        return
      default:
        this.warn("command", `Unknown function command 0x${command.toString(16).toUpperCase().padStart(2, "0")}`, time)
    }
  }

  protected onData(byte: number, time: number) {
    if (this.writing < 0) return
    if (this.writing === 0) this.th = byte
    else if (this.writing === 1) this.tl = byte
    else if (this.writing === 2) {
      // Only R1 and R0 are writable; the other bits read 0 and 1s (0x1F).
      this.config = (byte & 0x60) | 0x1f
      this.writing = -1
      return
    }
    this.writing++
    void time
  }

  private start(what: "convert" | "copy" | "recall", time: number, length: number) {
    this.busy = { what, from: time, until: time + length }
    this.starved = false
    this.expectReads(true)
    this.updateLoads()
  }

  /** Finish whatever was in progress by `time`. */
  private finish(time: number) {
    const b = this.busy
    if (!b || time < b.until) return
    this.busy = null
    if (b.what === "convert") {
      if (!this.starved) {
        this.temp = ds18b20Raw(this.ambient, resolutionOf(this.config))
        this.byte6 = 0x10 - (this.temp & 0x0f)
        this.conversions++
        const whole = this.temp << 16 >> 20
        const signed = (v: number) => (v << 24) >> 24
        this.alarmFlag = whole >= signed(this.th) || whole <= signed(this.tl)
      }
    } else if (b.what === "copy") {
      if (!this.starved) this.eeprom = { th: this.th, tl: this.tl, config: this.config }
    } else {
      this.th = this.eeprom.th
      this.tl = this.eeprom.tl
      this.config = this.eeprom.config
    }
    this.updateLoads()
  }

  private scratchpad(): number[] {
    const bytes = [this.temp & 0xff, this.temp >>> 8, this.th, this.tl, this.config, RESERVED_5, this.byte6, RESERVED_7]
    return [...bytes, crc8(bytes)]
  }

  tick(time: number): boolean {
    this.time = time
    this.finish(time)
    return this.updateLoads()
  }

  quietUntil() {
    return this.busy ? this.busy.until : Infinity
  }

  /** The live loads: the die's current from VDD or, in parasite mode, from DQ. True when one changed. */
  private updateLoads(): boolean {
    const current = this.busy && this.busy.what !== "recall" ? I_ACTIVE : I_STANDBY
    let vdd = OPEN
    let dq = OPEN
    if (this.power === "external") vdd = Math.max(this.vdd, 0.1) / current
    else if (this.power === "parasite" && this.busy && this.busy.what !== "recall") dq = Math.max(this.dqVolts, VPU_MIN) / current
    const changed = vdd !== this.loadVdd || dq !== this.loadDq
    this.loadVdd = vdd
    this.loadDq = dq
    return changed
  }

  analog(key: string) {
    if (key === DS18B20_VDD_KEY) return this.loadVdd
    if (key === DS18B20_DQ_KEY) return this.loadDq
    return undefined
  }

  senseSupply(vdd: number, read: (pin: string) => number, time: number) {
    this.time = time
    this.vdd = vdd
    const dq = read("DQ")
    this.dqVolts = Number.isNaN(dq) ? 0 : dq
    if (this.dqVolts >= POR_VOLTS) this.dqHighAt = time
    const before = this.power
    let now: Ds18b20Power
    if (vdd >= POR_VOLTS) now = "external"
    else if (vdd < PARASITE_VDD && time - this.dqHighAt < PARASITE_HOLDUP) now = "parasite"
    else now = "off"
    if (now !== before) {
      if (before === "off") this.powerOnReset()
      if (now === "off") {
        this.dropBus(time)
        this.powerOnReset()
      }
      this.power = now
      this.updateLoads()
    }
    if (now === "external") {
      if (vdd < VDD_MIN) this.warn("supply", `VDD ${formatSI(vdd, "V")} is below the ${formatSI(VDD_MIN, "V")} minimum`, time)
      else if (vdd > VDD_MAX) this.warn("supply", `VDD ${formatSI(vdd, "V")} is above the ${formatSI(VDD_MAX, "V")} maximum`, time)
    }
    if (now === "parasite" && this.busy && this.busy.what !== "recall" && this.dqVolts < POR_VOLTS) {
      // The conversion's current through the pull-up sags DQ under the die's reset level: it resets (Petrich A1), 85 °C again.
      const what = this.busy.what === "convert" ? "conversion" : "EEPROM copy"
      this.starved = true
      this.powerOnReset()
      this.updateLoads()
      this.warn("starved", `Parasite power: DQ sagged to ${formatSI(this.dqVolts, "V")} during a ${what} (needs ≥ ${formatSI(VPU_MIN, "V")}): the part reset, 85 °C. Hold DQ high with a strong pull-up, or power VDD`, time)
    }
  }

  private warn(key: string, text: string, at: number) {
    this.warnings.set(key, { text, at })
  }

  snapshot(): Ds18b20Snapshot {
    const warnings: string[] = []
    for (const { text, at } of this.warnings.values()) if (this.time - at <= 2) warnings.push(text)
    const s = {
      rom: this.romBytes,
      ambient: this.ambient,
      reading: ds18b20Celsius(this.temp),
      resolution: resolutionOf(this.config),
      scratchpad: this.scratchpad(),
      power: this.power,
      busy: this.busy && { ...this.busy },
      starved: this.starved,
      alarm: this.alarmFlag,
      conversions: this.conversions,
      warnings,
      th: (this.th << 24) >> 24,
      tl: (this.tl << 24) >> 24,
    }
    return { ...s, status: ds18b20Status(s, this.time) }
  }
}
