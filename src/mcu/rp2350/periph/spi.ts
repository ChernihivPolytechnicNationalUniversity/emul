import { NEVER, type Peripheral, type Soc } from "../soc"

const DEPTH = 8
const TIMEOUT_BITS = 32
const ROR = 1
const RT = 2
const RX = 4
const TX = 8

type Frame = { word: number; got: number; edge: number; bits: number; start: number }

/** The PL022 synchronous serial port, Motorola frames, as master and as slave (RP2350 datasheet §12.3). */
export class Spi implements Peripheral {
  private readonly soc: Soc
  private readonly line: number
  private cr0 = 0
  private cr1 = 0
  private prescale = 0
  private mask = 0
  private raw = 0
  private dma = 0
  private readonly tx: number[] = []
  private readonly rx: number[] = []
  private frame: Frame | null = null
  private at = NEVER
  private quietAt = NEVER
  private slaveBit = 0
  private slaveIn = 0
  private slaveOut = 0
  private loaded = false
  private selected = false
  sck = false
  mosi = false
  cs = true
  input: () => boolean = () => false
  onOutput: () => void = () => {}
  onUnsupported: (what: string) => void = () => {}

  constructor(soc: Soc, line: number) {
    this.soc = soc
    this.line = line
  }
  reset() {
    this.cr0 = this.cr1 = this.prescale = this.mask = this.raw = this.dma = 0
    this.tx.length = this.rx.length = 0
    this.frame = null
    this.loaded = this.selected = false
    this.slaveBit = this.slaveIn = this.slaveOut = 0
    this.at = this.quietAt = NEVER
    this.idle()
    this.update()
  }
  get master() {
    return (this.cr1 & 4) === 0
  }
  private get enabled() {
    return (this.cr1 & 2) !== 0
  }
  get bits() {
    return (this.cr0 & 15) + 1
  }
  get mode() {
    return (this.cr0 & 0x40 ? 2 : 0) | (this.cr0 & 0x80 ? 1 : 0)
  }
  get hz() {
    return this.prescale ? this.soc.peripheralHz / (this.prescale * (((this.cr0 >> 8) & 255) + 1)) : 0
  }
  get requests() {
    return { tx: (this.dma & 2) !== 0 && this.tx.length < DEPTH, rx: (this.dma & 1) !== 0 && this.rx.length > 0 }
  }
  private idle() {
    this.set(this.polarity, this.mosi, true)
  }
  private get polarity() {
    return (this.cr0 & 0x40) !== 0
  }
  private set(sck: boolean, mosi: boolean, cs: boolean) {
    if (sck === this.sck && mosi === this.mosi && cs === this.cs) return
    this.sck = sck
    this.mosi = mosi
    this.cs = cs
    this.onOutput()
  }
  get expiry() {
    return Math.min(this.at, this.quietAt)
  }
  expire() {
    const now = this.soc.time
    if (this.quietAt <= now) {
      this.quietAt = NEVER
      if (this.rx.length) this.raw |= RT
      this.update()
    }
    if (this.at <= now) this.advance()
  }
  private begin(at: number, held = false) {
    if (this.frame || !this.tx.length || !this.enabled || !this.master || !this.hz) return
    if ((this.cr0 >> 4) & 3) this.onUnsupported("SPI frame formats other than Motorola")
    this.frame = { word: this.tx.shift()! & (2 ** this.bits - 1), got: 0, edge: held ? 1 : 0, bits: this.bits, start: held ? at - 0.5 / this.hz : at }
    this.at = at
    this.advance()
  }
  private advance() {
    const f = this.frame
    if (!f) return
    const half = 0.5 / this.hz
    const late = (this.cr0 & 0x80) !== 0
    const { bits, edge } = f
    const bit = (k: number) => ((f.word >> (bits - 1 - k)) & 1) !== 0
    f.edge++
    this.at = f.start + f.edge * half
    if (edge === 0) this.set(this.polarity, this.mosi, false)
    else if (!late) {
      const clock = edge - 2
      if (edge === 1) this.set(this.polarity, bit(0), false)
      else if (clock < 2 * bits) {
        const leading = clock % 2 === 0
        this.set(this.polarity !== leading, leading || (clock + 1) / 2 >= bits ? this.mosi : bit((clock + 1) / 2), false)
        if (leading) this.capture(f)
      } else if (clock === 2 * bits) this.set(this.polarity, this.mosi, true)
      else return this.finish(f.start + edge * half, false)
      if (clock === 2 * bits - 2) this.receive(f.got)
    } else {
      const clock = edge - 1
      if (clock < 2 * bits) {
        const leading = clock % 2 === 0
        this.set(this.polarity !== leading, leading ? bit(clock / 2) : this.mosi, false)
        if (!leading) this.capture(f)
        if (clock === 2 * bits - 1) this.receive(f.got)
      } else if (clock === 2 * bits && this.tx.length && this.enabled) return this.finish(f.start + edge * half, true)
      else if (clock === 2 * bits + 1) {
        this.set(this.polarity, this.mosi, true)
        return this.finish(f.start + (edge + 1) * half, false)
      }
    }
    this.soc.reschedule()
  }
  private capture(f: Frame) {
    f.got = (f.got << 1) | ((this.cr1 & 1 ? this.mosi : this.input()) ? 1 : 0)
  }
  private finish(at: number, held: boolean) {
    this.frame = null
    this.at = NEVER
    this.begin(at, held)
    this.update()
  }
  private receive(v: number) {
    if (this.rx.length < DEPTH) this.rx.push(v)
    else this.raw |= ROR
    this.quietAt = this.hz ? this.soc.time + TIMEOUT_BITS / this.hz : NEVER
    this.update()
  }
  /** The master's lines when this port is the slave. */
  setLines(cs: boolean, sck: boolean, mosi: boolean) {
    const clocked = sck !== this.sck
    this.sck = sck
    if (this.master || !this.enabled) return
    if (cs) {
      if (this.slaveBit) this.loaded = false
      this.slaveBit = this.slaveIn = 0
      this.selected = false
      return
    }
    const late = (this.cr0 & 0x80) !== 0
    if (!this.selected) {
      this.selected = true
      if (!late) this.presentSlave()
    }
    if (!clocked) return
    const leading = sck !== this.polarity
    if (leading === late) return this.presentSlave()
    this.slaveIn = (this.slaveIn << 1) | (mosi ? 1 : 0)
    if (++this.slaveBit < this.bits) return
    const got = this.slaveIn & (2 ** this.bits - 1)
    this.slaveBit = this.slaveIn = 0
    this.loaded = false
    this.receive(got)
  }
  private presentSlave() {
    if (!this.slaveBit && !this.loaded) {
      this.loaded = this.tx.length > 0
      this.slaveOut = this.tx.shift() ?? 0
      this.update()
    }
    this.mosi = ((this.slaveOut >> (this.bits - 1 - this.slaveBit)) & 1) !== 0
    this.onOutput()
  }
  private update() {
    const on = this.levels & this.mask
    this.soc.interrupt(this.line, on !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  private get levels() {
    return this.raw | (this.rx.length >= DEPTH / 2 ? RX : 0) | (this.tx.length <= DEPTH / 2 ? TX : 0)
  }
  peek(offset: number) {
    return offset === 0x08 ? (this.rx[0] ?? 0) : this.read(offset)
  }
  read(offset: number) {
    switch (offset) {
      case 0x00: return this.cr0
      case 0x04: return this.cr1
      case 0x08: {
        const v = this.rx.shift() ?? 0
        if (!this.rx.length) this.quietAt = NEVER
        this.update()
        return v
      }
      case 0x0c: return (this.tx.length ? 0 : 1) | (this.tx.length < DEPTH ? 2 : 0) | (this.rx.length ? 4 : 0) | (this.rx.length === DEPTH ? 8 : 0) | (this.frame || this.tx.length ? 16 : 0)
      case 0x10: return this.prescale
      case 0x14: return this.mask
      case 0x18: return this.levels
      case 0x1c: return this.levels & this.mask
      case 0x24: return this.dma
      case 0xfe0: return 0x22
      case 0xfe4: return 0x10
      case 0xfe8: return 0x34
      case 0xff0: return 0x0d
      case 0xff4: return 0xf0
      case 0xff8: return 0x05
      case 0xffc: return 0xb1
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x00:
        this.cr0 = v & 0xffff
        if (!this.frame && this.master) this.idle()
        break
      case 0x04:
        this.cr1 = v & 15
        this.begin(this.soc.time)
        break
      case 0x08:
        if (this.tx.length < DEPTH) this.tx.push(v & 0xffff)
        this.begin(this.soc.time)
        break
      case 0x10: this.prescale = v & 0xfe; break
      case 0x14: this.mask = v & 15; break
      case 0x20: this.raw &= ~(v & 3); break
      case 0x24: this.dma = v & 3; break
    }
    this.update()
  }
}
export const spiPin = (pin: number) => ({ unit: (pin >> 3) & 1, role: (["rx", "cs", "sck", "tx"] as const)[pin & 3] })
