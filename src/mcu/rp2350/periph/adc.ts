import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const CONVERSION = 96
const DEPTH = 8
const CHANNELS = 5
const SENSOR = 4
const FULL_SCALE = 4096
const FIRST_PIN = 26

/** The 12-bit SAR converter (RP2350 datasheet §12.4). */
export class Adc implements Peripheral {
  private readonly soc: Soc
  private cs = 0
  private result = 0
  private fcs = 0
  private div = 0
  private enable = 0
  private force = 0
  private readonly fifo: number[] = []
  private doneAt = NEVER
  private startAt = NEVER
  temperature = 27
  reference = 3.3
  volts: (pin: number, time: number) => number = () => 0

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.cs = this.result = this.fcs = this.div = this.enable = this.force = 0
    this.fifo.length = 0
    this.doneAt = this.startAt = NEVER
    this.update()
  }
  get request() {
    return (this.fcs & 8) !== 0 && this.reached
  }
  private get reached() {
    return this.fifo.length >= ((this.fcs >> 24) & 15)
  }
  get expiry() {
    return Math.min(this.doneAt, this.startAt)
  }
  private get hz() {
    return this.soc.clock("adc")
  }
  private begin(at: number) {
    this.startAt = NEVER
    if (!(this.cs & 1) || !this.hz) return
    this.doneAt = at + CONVERSION / this.hz
    if (this.cs & 8 && this.period > CONVERSION) this.startAt = at + this.period / this.hz
  }
  private get period() {
    return this.div ? 1 + this.div / 256 : 0
  }
  private pace() {
    this.startAt = this.period > CONVERSION && this.hz ? this.soc.time + this.period / this.hz : NEVER
    if (this.startAt === NEVER && this.doneAt === NEVER) this.begin(this.soc.time)
  }
  private get channel() {
    return (this.cs >> 12) & 15
  }
  private sample(channel: number) {
    const v = channel === SENSOR ? (this.cs & 2 ? 0.706 - 0.001721 * (this.temperature - 27) : 0) : channel < SENSOR ? this.volts(FIRST_PIN + channel, this.soc.time) : 0
    return Math.max(0, Math.min(FULL_SCALE - 1, Math.floor((v / this.reference) * FULL_SCALE)))
  }
  expire() {
    const now = this.soc.time
    if (this.doneAt <= now) {
      const at = this.doneAt
      this.doneAt = NEVER
      this.result = this.sample(this.channel)
      if (this.fcs & 1) {
        if (this.fifo.length < DEPTH) this.fifo.push(this.fcs & 2 ? this.result >> 4 : this.result)
        else this.fcs |= 1 << 11
      }
      this.advance()
      if (this.cs & 8 && this.startAt === NEVER) this.begin(at)
      this.update()
    }
    if (this.startAt <= now) this.begin(this.startAt)
    this.soc.reschedule()
  }
  private advance() {
    const robin = (this.cs >> 16) & 0x1ff
    if (!robin) return
    let next = this.channel
    do next = (next + 1) % 9
    while (!(robin & (1 << next)))
    this.cs = (this.cs & ~0xf000) | (next << 12)
  }
  private update() {
    this.soc.interrupt(IRQ.ADC, ((this.reached && this.fcs & 1 ? 1 : 0) & this.enable) !== 0 || this.force !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  peek(offset: number) {
    return offset === 0x0c ? (this.fifo[0] ?? 0) : this.read(offset)
  }
  read(offset: number) {
    const raw = this.reached && this.fcs & 1 ? 1 : 0
    switch (offset) {
      case 0x00: return this.cs | (this.doneAt === NEVER && this.cs & 1 ? 1 << 8 : 0)
      case 0x04: return this.result
      case 0x08: return this.fcs | (this.fifo.length << 16) | (this.fifo.length === DEPTH ? 1 << 9 : 0) | (this.fifo.length ? 0 : 1 << 8)
      case 0x0c: {
        const v = this.fifo.shift()
        if (v === undefined) this.fcs |= 1 << 10
        this.update()
        return v ?? 0
      }
      case 0x10: return this.div
      case 0x14: return raw
      case 0x18: return this.enable
      case 0x1c: return this.force
      case 0x20: return (raw & this.enable) | this.force
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00: {
        this.cs = (v & 0x01fff00b & ~0x400) | (this.cs & 0x400 & ~v)
        if (!(v & 1)) this.doneAt = this.startAt = NEVER
        else if (v & 12 && this.doneAt === NEVER && this.startAt === NEVER) this.begin(this.soc.time)
        if (!(v & 8)) this.startAt = NEVER
        break
      }
      case 0x08:
        this.fcs = (v & 0x0f00000f) | (this.fcs & 0xc00 & ~v)
        break
      case 0x10:
        this.div = v & 0xffffff
        if (this.cs & 8 && this.cs & 1) this.pace()
        break
      case 0x18: this.enable = v & 1; break
      case 0x1c: this.force = v & 1; break
    }
    this.update()
  }
}
export const ADC_CHANNELS = CHANNELS
