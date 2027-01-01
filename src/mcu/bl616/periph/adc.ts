import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const DEPTH = 32
const POWER_UP = 1e-6
/** The pins of ADC channels 0 to 10 (Bouffalo SDK, board_adc_gpio_init). */
export const ADC_PINS = [20, 19, 2, 3, 14, 13, 12, 10, 1, 0, 27] as const
const CHANNEL = { DAC_A: 12, DAC_B: 13, SENSOR: 14, REFERENCE: 16, HALF_SUPPLY: 18 } as const
const RATIO = [1, 4, 8, 12, 16, 20, 24, 32]
const SAMPLES = [1, 16, 64, 128, 256, 256, 256, 256]
const KEPT_BITS = [0xfff0, 0xfffc, 0xfffc, 0xffff, 0xffff, 0xffff, 0xffff, 0xffff]
const GAIN = [1, 1, 2, 4, 8, 16, 32, 32]
/** An oversampled result is the mean of this many looks at the input at most. */
const MOST_LOOKS = 16
const LEVELS = [1, 4, 8, 16]
const SCALE = 0x10000
const ON = 1
const START = 2
const HELD = 4
const NEGATIVE_GROUND = 1 << 13
const CONTINUOUS = 2
const BY_PWM = 1 << 11
const SCAN = 1 << 25
const DIFFERENTIAL = 4
const LOW_REFERENCE = 8
const SUPPLY_ON = 16
const OUTSIDE_DIODE = 32
const SENSOR_ON = 64
const PGA_ON = 1 << 13
const LOW_CURRENT = 1 << 31
const READY = 1
const OVERRUN = 2
const UNDERRUN = 4
const GPIP_KEPT = 0x00c07701
/** The sensor's two readings differ by 7.753 codes a degree and this many at 0 °C (BL616 reference manual 0.98 §5.3.10; Bouffalo SDK, bflb_efuse.c). */
const SENSOR = { slope: 7.753, offset: 2042, volts: 2 / SCALE } as const
const RESET = { command: 0xf78, config1: 0xc0002, config2: 0x19100, sequence: 0x1ef7bdef, result: 0x1ef0000 } as const

/** The GPADC: its converter in the always-on page and its FIFO in GPIP (BL616 reference manual 0.98 §5). */
export class Adc implements Peripheral {
  private readonly soc: Soc
  private readonly clock: () => number
  private command = 0
  private config1 = 0
  private config2 = 0
  private readonly sequence = [0, 0, 0, 0]
  private saturation = 0
  private saturationControl = 0
  private result = 0
  private raw = 0
  private calibration = 0
  private done = false
  private control = 0
  private flags = 0
  private readonly fifo: number[] = []
  private step = 0
  private left = NEVER
  private looks = 0
  private sum = 0
  private since = 0
  private poweredAt = 0
  private again = false
  temperature = 27
  supply = 3.3
  /** What the VREF channel carries. */
  bandgap = 1.25
  volts: (pin: number, time: number) => number = () => 0
  dac: (channel: number) => number = () => 0

  constructor(soc: Soc, clock: () => number) {
    this.soc = soc
    this.clock = clock
  }
  reset() {
    this.command = RESET.command
    this.config1 = RESET.config1
    this.config2 = RESET.config2
    this.sequence.fill(RESET.sequence)
    this.result = RESET.result
    this.saturation = this.saturationControl = this.raw = this.calibration = 0
    this.done = false
    this.halt()
    this.resetFifo()
  }
  /** The bus reset of GPIP, which leaves the converter alone. */
  resetFifo() {
    this.control = this.flags = 0
    this.fifo.length = 0
    this.update()
  }
  /** Whether the FIFO asks the DMA for a read. */
  get request() {
    return (this.control & 1) !== 0 && this.fifo.length >= LEVELS[(this.control >> 22) & 3]
  }
  private get resolution() {
    return (this.config1 >> 2) & 7
  }
  private get rate() {
    return this.clock() / RATIO[(this.config1 >> 18) & 7]
  }
  private halt() {
    this.left = NEVER
    this.step = 0
  }
  private begin(at: number) {
    this.since = Math.max(at, this.poweredAt)
    this.left = this.looks = this.sum = 0
  }
  private go(again: boolean) {
    if ((this.command & (ON | HELD)) !== ON) return
    this.again = again
    this.step = 0
    this.done = false
    this.begin(this.soc.time)
    this.soc.reschedule()
  }
  /** The PWM's event, which starts one conversion or one scan. */
  trigger() {
    if (this.config1 & BY_PWM && this.left === NEVER) this.go(false)
  }
  /** Counts a conversion up to now, before its clock changes. */
  hold() {
    if (this.left === NEVER) return
    const now = Math.max(this.soc.time, this.since)
    this.left = Math.max(0, this.left - (now - this.since) * this.rate)
    this.since = now
  }
  get expiry() {
    return this.left === NEVER || !this.rate ? NEVER : this.since + this.left / this.rate
  }
  expire() {
    const at = this.expiry
    const samples = SAMPLES[this.resolution]
    const looks = Math.min(samples, MOST_LOOKS)
    const [positive, negative] = this.inputs
    if (this.looks < looks) {
      this.sum += this.voltsOf(positive) - (this.command & NEGATIVE_GROUND ? 0 : this.voltsOf(negative))
      this.looks++
      this.since = at
      this.left = samples / looks
      return this.soc.reschedule()
    }
    const scan = (this.config1 & SCAN) !== 0
    this.convert(positive, negative, this.sum / this.looks)
    const last = !scan || this.step >= Math.min((this.config1 >> 21) & 15, 11)
    this.step = last ? 0 : this.step + 1
    if (!last || this.again) this.begin(at)
    else this.left = NEVER
    this.update()
  }
  private get inputs() {
    if (!(this.config1 & SCAN)) return [(this.command >> 8) & 31, (this.command >> 3) & 31]
    return [0, 2].map((k) => (this.sequence[k + (this.step > 5 ? 1 : 0)] >>> (5 * (this.step % 6))) & 31)
  }
  private voltsOf(channel: number) {
    const c = this.config2
    if (channel < ADC_PINS.length) return Math.max(0, Math.min(this.supply, this.volts(ADC_PINS[channel], this.soc.time)))
    switch (channel) {
      case CHANNEL.DAC_A: case CHANNEL.DAC_B: return this.dac(channel - CHANNEL.DAC_A)
      case CHANNEL.SENSOR: return c & SENSOR_ON && !(c & OUTSIDE_DIODE) ? this.diode((c & LOW_CURRENT) !== 0) : 0
      case CHANNEL.REFERENCE: return this.bandgap
      case CHANNEL.HALF_SUPPLY: return c & SUPPLY_ON ? this.supply / 2 : 0
    }
    return 0
  }
  private diode(low: boolean) {
    const at = 0.7 - 0.002 * (this.temperature - 25)
    return low ? at - (SENSOR.slope * this.temperature + SENSOR.offset) * SENSOR.volts : at
  }
  private convert(positive: number, negative: number, difference: number) {
    const c = this.config2
    const gain = c & PGA_ON ? GAIN[(c >> 25) & 7] * GAIN[(c >> 22) & 7] : 1
    const signed = (c & DIFFERENTIAL) !== 0
    const full = signed ? SCALE / 2 : SCALE
    const exact = Math.floor(((difference * gain) / (c & LOW_REFERENCE ? 2 : 3.2)) * full + 1e-6)
    const value = Math.max(signed ? -full : 0, Math.min(full - 1, exact))
    if (exact > value) this.saturation |= 2
    else if (exact < value) this.saturation |= 1
    this.raw = (value >> 4) & 0xfff
    this.result = (positive << 21) | (negative << 16) | (value & KEPT_BITS[this.resolution])
    this.done = true
    this.flags |= READY
    if (this.fifo.length < DEPTH) this.fifo.push(this.result)
    else this.flags |= OVERRUN
  }
  private update() {
    this.soc.interrupt(IRQ.GPADC, (this.flags & ~(this.control >> 12) & 7) !== 0 || (this.saturation & ~(this.saturationControl >> 8)) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }

  /** The FIFO side. */
  read(offset: number) {
    if (offset === 0) return this.control | (this.fifo.length << 16) | (this.flags << 4) | (this.fifo.length === DEPTH ? 8 : 0) | (this.fifo.length ? 4 : 0)
    if (offset !== 4) return 0
    const v = this.fifo.shift()
    if (v === undefined) this.flags |= UNDERRUN
    this.update()
    return v ?? 0
  }
  write(offset: number, v: number) {
    if (offset !== 0) return
    this.control = v & GPIP_KEPT
    this.flags &= ~((v >> 8) & 7)
    if (v & 2) this.fifo.length = 0
    this.update()
  }
  /** The converter side: offsets from GPADC_REG_CMD. */
  readAnalog(offset: number) {
    switch (offset) {
      case 0x00: return this.command
      case 0x04: return this.config1
      case 0x08: return this.config2
      case 0x0c: case 0x10: case 0x14: case 0x18: return this.sequence[(offset - 0x0c) >> 2]
      case 0x1c: return this.done ? 1 : 0
      case 0x20: return this.saturation | this.saturationControl
      case 0x24: return this.result
      case 0x28: return this.raw
      case 0x2c: return this.calibration
    }
    return 0
  }
  writeAnalog(offset: number, v: number) {
    switch (offset) {
      case 0x00: this.direct(v); break
      case 0x04:
        this.hold()
        this.config1 = v & 0x7fffff1f
        if (!(v & CONTINUOUS)) this.again = false
        break
      case 0x08: this.config2 = v & ~3; break
      case 0x0c: case 0x10: case 0x14: case 0x18: this.sequence[(offset - 0x0c) >> 2] = v & 0x3fffffff; break
      case 0x20:
        this.saturationControl = v & 0x330
        this.saturation &= ~(v >> 4)
        break
      case 0x2c: this.calibration = v & 0xffff; break
    }
    this.update()
  }
  private direct(v: number) {
    const before = this.command
    this.command = v & 0xf8ffffff
    if (v & ON && !(before & ON)) this.poweredAt = this.soc.time + POWER_UP
    if (v & HELD) {
      this.halt()
      this.done = false
      this.saturation = this.raw = 0
      this.result = RESET.result
    }
    const starts = (c: number) => (c & (ON | START | HELD)) === (ON | START)
    if (!(v & ON) || (starts(before) && !starts(v))) this.halt()
    if (starts(v) && !starts(before)) this.go((this.config1 & CONTINUOUS) !== 0)
  }
}
