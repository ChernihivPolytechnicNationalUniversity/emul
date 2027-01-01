import { FUNC, type Gpio, type PinOutput } from "./periph/gpio"
import { type I2c, i2cRole } from "./periph/i2c"
import { type I2s, I2S_ROLES } from "./periph/i2s"
import { type Spi, SPI_ROLES } from "./periph/spi"
import { PINS } from "./soc"

const SPI_MASTER_PADS = 1 << 12
const SPI_SWAPPED = 1 << 13
const RESET = 0xb00

/** The pins SPI, I2C and I2S are on (BL616 datasheet 2.5, pin table; Bouffalo SDK, glb_reg.h, GLB_PARM_CFG0). */
export class SerialPins {
  private readonly gpio: Gpio
  private readonly spi: Spi
  private readonly i2cs: readonly I2c[]
  private readonly i2s: I2s
  private lanes: Map<string, number[]> | null = null
  config = RESET

  constructor(gpio: Gpio, spi: Spi, i2cs: readonly I2c[], i2s: I2s) {
    this.gpio = gpio
    this.spi = spi
    this.i2cs = i2cs
    this.i2s = i2s
    spi.onOutput = () => this.refresh(FUNC.SPI)
    i2s.onOutput = () => this.refresh(FUNC.I2S)
    i2cs.forEach((bus, n) => (bus.onOutput = () => this.refresh(FUNC.I2C0 + n)))
  }
  reset() {
    this.config = RESET
    this.lanes = null
  }
  changed() {
    this.lanes = null
  }
  /** Takes GLB_PARM_CFG0, which turns the SPI pads round and swaps their data lines. */
  configure(v: number) {
    this.config = v
    this.lanes = null
    this.refresh(FUNC.SPI)
    this.feed(FUNC.SPI)
  }
  private refresh(func: number) {
    this.gpio.refresh((_, f) => f === func)
  }
  private spiRole(pin: number) {
    return SPI_ROLES[(pin & 3) ^ (pin & 2 && this.config & SPI_SWAPPED ? 1 : 0)]
  }
  private role(pin: number, f: number) {
    if (f === FUNC.SPI) return this.spiRole(pin)
    return f === FUNC.I2S ? I2S_ROLES[pin & 3] : i2cRole(pin)
  }
  private on(f: number, role: string) {
    if (!this.lanes) {
      this.lanes = new Map()
      for (let p = 0; p < PINS; p++) {
        const func = this.gpio.func(p)
        if (func !== FUNC.SPI && func !== FUNC.I2S && func !== FUNC.I2C0 && func !== FUNC.I2C1) continue
        const key = `${func}${this.role(p, func)}`
        this.lanes.set(key, [...(this.lanes.get(key) ?? []), p])
      }
    }
    return this.lanes.get(`${f}${role}`)
  }
  private high(f: number, role: string, unconnected = false) {
    return this.on(f, role)?.some((p) => this.gpio.input(p)) ?? unconnected
  }
  private pulledUp(f: number, role: string) {
    return this.on(f, role)?.every((p) => this.gpio.input(p)) ?? true
  }
  private get masterPads() {
    return (this.config & SPI_MASTER_PADS) !== 0
  }
  outputOf(pin: number, f: number): PinOutput | null {
    if (f === FUNC.I2C0 || f === FUNC.I2C1) return { level: false, enabled: !this.i2cs[f - FUNC.I2C0][i2cRole(pin)] }
    if (f === FUNC.I2S) {
      const { i2s } = this
      const role = I2S_ROLES[pin & 3]
      if (role === "di") return null
      return role === "do" ? { level: i2s.out, enabled: true } : { level: i2s[role], enabled: i2s.master }
    }
    if (f !== FUNC.SPI) return null
    const { spi, masterPads } = this
    const role = this.spiRole(pin)
    if (role === "miso") return masterPads ? null : { level: spi.out, enabled: spi.answers }
    return masterPads ? { level: role === "mosi" ? spi.out : spi[role], enabled: true } : null
  }
  /** Tells the port of a pin function what its pins are at. */
  feed(f: number) {
    if (f === FUNC.I2C0 || f === FUNC.I2C1) this.i2cs[f - FUNC.I2C0].setLines(this.pulledUp(f, "scl"), this.pulledUp(f, "sda"))
    else if (f === FUNC.I2S) this.i2s.setLines(!this.i2s.master && this.high(f, "bclk"), !this.i2s.master && this.high(f, "fs"), this.high(f, "di"))
    else if (f === FUNC.SPI) {
      const master = this.masterPads
      this.spi.setLines(master || this.high(f, "ss", true), !master && this.high(f, "sclk"), this.high(f, master ? "miso" : "mosi"))
    }
  }
  feedAll() {
    this.changed()
    for (const f of [FUNC.SPI, FUNC.I2S, FUNC.I2C0, FUNC.I2C1]) this.feed(f)
  }
}
