import { IRQ, NEVER, type Soc } from "../soc"
import { Deglitch } from "./deglitch"
import { FifoPort } from "./fifo-port"

const MASTER = 1
const SLAVE = 1 << 1
const SENDS = 1 << 2
const RECEIVES = 1 << 3
const MONO = 1 << 4
const MUTED = 1 << 5
const SHORT_SYNC = 1 << 6
const LSB_FIRST = 1 << 18
const HEARS_RIGHT = 19
const OFFSET = 1 << 25
const MERGED = 1 << 8
const EXCHANGED = 1 << 9
const TO_LEFT = 1 << 10
const SENDS_INVERTED = 1
const RECEIVES_INVERTED = 1 << 1
const SYNC_INVERTED = 1 << 2
const CLOCK_INVERTED = 1 << 3
const FILTERED = 1 << 7
const DEPTH = 16
const CHANNELS = [2, 3, 4, 6]

/** The BL616 I²S and TDM port, master and slave (reference manual 0.98 §14). */
export class I2s extends FifoPort {
  private readonly clock: () => number
  private config = 0
  private divider = 0
  private pins = 0
  private at = NEVER
  private high = false
  private place = -1
  private frames = 0
  private restarts = false
  private sending = false
  private receiving = false
  private entry = 0
  private shown = false
  private got = 0
  private first = 0
  private readonly last = new Int32Array(6)
  private readonly clockIn: Deglitch
  private readonly syncIn: Deglitch
  private readonly dataIn: Deglitch
  protected readonly unit = 1
  protected readonly depth = DEPTH
  private line = { bclk: false, fs: false, data: false }
  onOutput: () => void = () => {}

  constructor(soc: Soc, clock: () => number) {
    super(soc, { line: IRQ.I2S, flags: 3, ready: 0, threshold: 15, clears: 0, options: MERGED | EXCHANGED | TO_LEFT })
    this.clock = clock
    const hold = () => (this.pins & FILTERED ? (((this.pins >> 4) & 7) + 1) / this.clock() : 0)
    this.clockIn = new Deglitch(soc, false, hold, () => this.clocked())
    this.syncIn = new Deglitch(soc, false, hold, () => this.synced())
    this.dataIn = new Deglitch(soc, false, hold, () => {})
  }
  reset() {
    super.reset()
    this.config = (1 << 12) | (1 << 14)
    this.divider = 0x00010001
    this.pins = 0
    this.last.fill(0)
    this.halt()
    this.update()
  }
  get master() {
    return (this.config & MASTER) !== 0
  }
  private get slave() {
    return (this.config & (MASTER | SLAVE)) === SLAVE
  }
  private get slot() {
    return 8 * (((this.config >> 12) & 3) + 1)
  }
  private get width() {
    return 8 * (((this.config >> 14) & 3) + 1)
  }
  private get channels() {
    return CHANNELS[(this.config >> 7) & 3]
  }
  private get offset() {
    return this.config & OFFSET ? ((this.config >> 20) & 31) + 1 : 0
  }
  /** Whether a FIFO entry serves two channels. */
  private get mono() {
    return (this.config & MONO) !== 0 && this.channels !== 3
  }
  private get merged() {
    return (this.options & MERGED) !== 0 && this.channels !== 3 && this.width < 24
  }
  get bclk() {
    return this.line.bclk !== ((this.pins & CLOCK_INVERTED) !== 0)
  }
  get fs() {
    return this.line.fs !== ((this.pins & SYNC_INVERTED) !== 0)
  }
  get out() {
    return this.line.data !== ((this.pins & SENDS_INVERTED) !== 0)
  }
  private set(bclk: boolean, fs: boolean, data: boolean) {
    const l = this.line
    if (bclk === l.bclk && fs === l.fs && data === l.data) return
    this.line = { bclk, fs, data }
    this.onOutput()
  }
  private halt() {
    this.at = NEVER
    this.high = this.restarts = this.sending = this.receiving = this.shown = false
    this.place = -1
    this.frames = this.got = 0
    this.set(false, false, false)
  }

  get expiry() {
    return Math.min(this.at, this.clockIn.expiry, this.syncIn.expiry, this.dataIn.expiry)
  }
  expire() {
    for (const line of [this.dataIn, this.syncIn, this.clockIn]) line.expire()
    if (this.at <= this.soc.time) {
      this.high = !this.high
      this.at += (((this.divider >> (this.high ? 16 : 0)) & 0xfff) + 1) / this.clock()
      if (this.high) {
        this.sample()
        this.set(true, this.line.fs, this.line.data)
      } else this.step((this.place + 1) % (this.channels * this.slot))
    }
    this.soc.reschedule()
  }
  /** Puts out the bit at a place of the frame, with the clock low. */
  private step(place: number) {
    if (!place) this.frames++
    this.place = place
    const fs = this.config & SHORT_SYNC ? !place : place >= 0 && place < this.slot
    this.set(false, this.master && fs, this.bit())
  }
  /** Which bit of which channel is at the place the frame has come to. */
  private get where() {
    const total = this.channels * this.slot
    const { place, offset } = this
    if (place < 0 || place >= total || this.frames * total + place - offset < total) return null
    const at = (((place - offset) % total) + total) % total
    const bit = (at % this.slot) - (((this.config >> 16) & 3) === 1 ? this.slot - this.width : 0)
    return { channel: Math.floor(at / this.slot), bit, at }
  }
  private bit() {
    const w = this.where
    if (w?.at === 0) this.sending = (this.config & SENDS) !== 0
    if (!w || !this.sending || w.bit < 0 || w.bit >= this.width) return false
    if (w.bit === 0) {
      if (this.opens(w.channel)) {
        this.shown = this.tx.length > 0
        this.entry = this.tx[0] ?? 0
      }
      if (!(this.config & MUTED)) this.last[w.channel] = this.part(w.channel)
    }
    return ((this.last[w.channel] >>> this.order(w.bit)) & 1) !== 0
  }
  private opens(channel: number) {
    return !((this.mono || this.merged) && channel & 1)
  }
  private order(bit: number) {
    return this.config & LSB_FIRST ? bit : this.width - 1 - bit
  }
  private half(channel: number) {
    return (channel & 1) !== ((this.options & EXCHANGED) >> 9) ? this.width : 0
  }
  private part(channel: number) {
    if (this.merged) return this.entry >>> this.half(channel)
    return this.width === 24 && this.options & TO_LEFT ? this.entry >>> 8 : this.entry
  }
  private sample() {
    const w = this.where
    if (!w) return
    if (w.at === 0) this.receiving = (this.config & RECEIVES) !== 0
    if (w.bit < 0 || w.bit >= this.width) return
    if (this.sending && !w.bit && this.opens(w.channel) && (this.shown || !this.tx.length)) this.take()
    if (!this.receiving) return
    if (!w.bit) this.got = 0
    if (this.dataIn.level !== ((this.pins & RECEIVES_INVERTED) !== 0)) this.got |= 1 << this.order(w.bit)
    if (w.bit === this.width - 1) this.gather(w.channel)
  }
  private gather(channel: number) {
    if (this.mono) {
      if ((channel & 1) === ((this.config >> HEARS_RIGHT) & 1)) this.received(this.got)
      return
    }
    if (!this.merged) return this.received(this.width === 24 && this.options & TO_LEFT ? this.got << 8 : this.got)
    if (!(channel & 1)) this.first = 0
    this.first |= this.got << this.half(channel)
    if (channel & 1) this.received(this.first)
  }

  /** What the pins bring: the clock and the frame for a slave, the data for either. */
  setLines(bclk: boolean, fs: boolean, data: boolean) {
    this.dataIn.set(data)
    this.syncIn.set(fs)
    this.clockIn.set(bclk)
  }
  private get clockLevel() {
    return this.clockIn.level !== ((this.pins & CLOCK_INVERTED) !== 0)
  }
  private synced() {
    if (!this.slave || this.syncIn.level === ((this.pins & SYNC_INVERTED) !== 0)) return
    if (this.clockLevel) this.restarts = true
    else this.step(0)
  }
  private clocked() {
    if (!this.slave) return
    if (this.clockLevel) return this.sample()
    const next = this.restarts ? 0 : this.place < 0 ? -1 : Math.min(this.place + 1, this.channels * this.slot)
    this.restarts = false
    this.step(next)
  }

  /** Starts a master that is on once its clock runs. */
  retry() {
    if (!this.master || this.at !== NEVER || !this.clock()) return
    this.at = this.soc.time + ((this.divider & 0xfff) + 1) / this.clock()
    this.step(0)
    this.soc.reschedule()
  }
  protected pushed() {}
  protected readOwn(offset: number) {
    switch (offset) {
      case 0x00: return this.config
      case 0x10: return this.divider
      case 0xfc: return this.pins
    }
    return 0
  }
  protected writeOwn(offset: number, v: number) {
    switch (offset) {
      case 0x00: {
        const before = this.config
        this.config = v & 0x03fff1ff
        if ((before ^ v) & (MASTER | SLAVE)) this.halt()
        this.retry()
        break
      }
      case 0x10: this.divider = v & 0x0fff0fff; break
      case 0xfc: this.pins = v & 255; break
    }
    this.onOutput()
  }
}
export const I2S_ROLES = ["bclk", "fs", "di", "do"] as const
