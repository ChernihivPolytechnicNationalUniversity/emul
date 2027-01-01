import { IRQ, NEVER, type Soc } from "../soc"
import { Deglitch } from "./deglitch"
import { FifoPort } from "./fifo-port"

const MASTER = 1
const SLAVE = 1 << 1
const HIGH_IDLE = 1 << 4
const FIRST_EDGE = 1 << 5
const LSB_FIRST = 1 << 6
const LAST_BYTE_FIRST = 1 << 7
const IGNORING = 1 << 8
const CONTINUOUS = 1 << 9
const THREE_PIN = 1 << 10
const FILTERED = 1 << 11
const END = 1
const TIMEOUT = 1 << 3
const TX_LATE = 1 << 4
const FIFO_BYTES = 32

type Stage = "idle" | "start" | "data" | "stop" | "gap"

/** The BL616 SPI as master and as slave (reference manual 0.98 §9). */
export class Spi extends FifoPort {
  private readonly clock: () => number
  private config = 0
  private periods = 0
  private interval = 0
  private ignored = 0
  private patience = 0
  private backup = 0
  private stage: Stage = "idle"
  private at = NEVER
  private edge = 0
  private word = 0
  private next: number | undefined
  private got = 0
  private kept = 0
  private index = 0
  private bit = 0
  private selected = false
  private quietAt = NEVER
  private readonly select: Deglitch
  private readonly serialClock: Deglitch
  private readonly data: Deglitch
  sclk = false
  out = false
  ss = true
  onOutput: () => void = () => {}

  constructor(soc: Soc, clock: () => number) {
    super(soc, { line: IRQ.SPI, flags: 6, ready: 1, threshold: 31, clears: END | TIMEOUT | TX_LATE })
    this.clock = clock
    const hold = () => (this.config & FILTERED ? (((this.config >> 12) & 15) + 1) / this.clock() : 0)
    this.select = new Deglitch(soc, true, hold, () => this.selection())
    this.serialClock = new Deglitch(soc, false, hold, () => this.clocked())
    this.data = new Deglitch(soc, false, hold, () => {})
  }
  reset() {
    super.reset()
    this.config = this.ignored = this.backup = 0
    this.periods = 0x0f0f0f0f
    this.interval = 0x0f
    this.patience = 0xfff
    this.quietAt = NEVER
    this.selected = false
    this.halt()
    this.update()
  }
  get master() {
    return (this.config & MASTER) !== 0
  }
  private get slave() {
    return (this.config & (MASTER | SLAVE)) === SLAVE && this.clock() > 0
  }
  get bytes() {
    return ((this.config >> 2) & 3) + 1
  }
  protected get unit() {
    return this.bytes === 3 ? 4 : this.bytes
  }
  protected get depth() {
    return FIFO_BYTES / this.unit
  }
  private get polarity() {
    return (this.config & HIGH_IDLE) !== 0
  }
  /** Whether the slave drives its output. */
  get answers() {
    return this.slave && this.selected
  }
  private length(shift: number) {
    return (((this.periods >>> shift) & 255) + 1) / this.clock()
  }
  /** The place in a FIFO entry of the bit that is on the line k-th. */
  private place(k: number) {
    const byte = this.config & LAST_BYTE_FIRST ? this.bytes - 1 - (k >> 3) : k >> 3
    return 8 * byte + (this.config & LSB_FIRST ? k & 7 : 7 - (k & 7))
  }
  private level(word: number, k: number) {
    return ((word >>> this.place(k)) & 1) !== 0
  }
  private set(ss: boolean, sclk: boolean, out: boolean) {
    if (ss === this.ss && sclk === this.sclk && out === this.out) return
    this.ss = ss
    this.sclk = sclk
    this.out = out
    this.onOutput()
  }
  private halt() {
    this.stage = "idle"
    this.at = NEVER
    this.next = undefined
    this.got = this.kept = this.index = this.bit = 0
    this.set(true, this.polarity, this.out)
  }

  get expiry() {
    return Math.min(this.at, this.quietAt, this.select.expiry, this.serialClock.expiry, this.data.expiry)
  }
  expire() {
    const now = this.soc.time
    for (const line of [this.data, this.select, this.serialClock]) line.expire()
    if (this.quietAt <= now) {
      this.quietAt = NEVER
      this.raw |= TIMEOUT
      this.update()
    }
    if (this.at <= now) this.advance()
    this.soc.reschedule()
  }
  protected pushed() {
    if (this.master) this.begin(this.soc.time)
    else if (this.answers && !this.bit && this.config & FIRST_EDGE) this.present()
  }
  retry() {
    this.begin(this.soc.time)
  }
  private begin(at: number) {
    if (this.stage !== "idle" || !this.master || !this.tx.length || !this.clock()) return
    this.word = this.tx.shift()!
    this.stage = "start"
    this.index = this.got = this.kept = this.edge = 0
    this.set(false, this.polarity, this.config & FIRST_EDGE ? this.level(this.word, 0) : this.out)
    this.at = at + this.length(0)
    this.update()
  }
  private advance() {
    switch (this.stage) {
      case "start":
        this.stage = "data"
        return this.shift()
      case "data": return this.shift()
      case "stop":
        this.stage = "gap"
        this.at += ((this.interval & 255) + 1) / this.clock()
        this.raw |= END
        this.set(true, this.polarity, this.out)
        return this.update()
      case "gap": {
        const { at } = this
        this.stage = "idle"
        this.at = NEVER
        this.begin(at)
      }
    }
  }
  private following() {
    return this.config & CONTINUOUS ? this.tx.shift() : undefined
  }
  private shift(): void {
    const bits = 8 * this.bytes
    const early = (this.config & FIRST_EDGE) !== 0
    const { edge, polarity } = this
    const k = edge >> 1
    const second = (edge & 1) !== 0
    if (early ? !second && k < bits : !second && k > 0) this.capture(early ? k : k - 1)
    if (k === bits) {
      this.finish()
      const next = early ? this.next : this.following()
      this.next = undefined
      if (next === undefined) {
        this.stage = "stop"
        this.at += this.length(8)
        this.set(false, polarity, this.out)
        return this.update()
      }
      this.word = next
      this.edge = 0
      if (early) return this.shift()
      this.set(false, polarity, this.out)
      this.edge = 1
      this.at += this.length(16)
      return this.update()
    }
    this.edge++
    this.at += this.length(second ? 24 : 16)
    if (!early) return this.set(false, polarity !== second, second ? this.level(this.word, k) : this.out)
    if (!second) return this.set(false, !polarity, this.out)
    if (k + 1 < bits) return this.set(false, polarity, this.level(this.word, k + 1))
    this.next = this.following()
    this.set(false, polarity, this.next === undefined ? this.out : this.level(this.next, 0))
  }
  private capture(k: number) {
    const { index } = this
    this.index++
    if (this.config & IGNORING && index >= ((this.ignored >> 16) & 31) && index <= (this.ignored & 31)) return
    this.kept++
    if (this.data.level) this.got |= 1 << this.place(k)
  }
  private finish() {
    const { got, kept } = this
    this.got = this.kept = 0
    if (kept) this.received(got)
  }

  /** What the pins bring: the select and the clock for a slave, the data for either. */
  setLines(ss: boolean, sclk: boolean, data: boolean) {
    this.data.set(data)
    this.select.set(ss)
    this.serialClock.set(sclk)
  }
  private selection() {
    if (!this.slave) return
    const on = (this.config & THREE_PIN) !== 0 || !this.select.level
    if (on === this.selected) return
    this.selected = on
    this.bit = this.index = this.got = this.kept = 0
    if (on) {
      this.wait()
      if (this.config & FIRST_EDGE) this.present()
    } else this.raw |= END
    this.onOutput()
    this.update()
  }
  private wait() {
    this.quietAt = this.soc.time + this.patience / this.clock()
  }
  private present(taken = this.bit > 0) {
    this.out = this.level(taken ? this.word : (this.tx[0] ?? 0), this.bit)
    this.onOutput()
  }
  private clocked() {
    if (!this.answers) return
    this.wait()
    const leading = this.serialClock.level !== this.polarity
    const early = (this.config & FIRST_EDGE) !== 0
    if (leading && !this.bit) {
      const word = this.take()
      if (word === undefined) this.raw |= TX_LATE
      this.word = word ?? 0
    }
    if (leading === early) {
      this.capture(this.bit++)
      if (this.bit === 8 * this.bytes) {
        this.bit = 0
        this.finish()
      }
    } else this.present(!early || this.bit > 0)
    this.update()
  }

  protected readOwn(offset: number) {
    switch (offset) {
      case 0x00: return this.config
      case 0x08: return this.stage !== "idle" || this.answers ? 1 : 0
      case 0x10: return this.periods
      case 0x14: return this.interval
      case 0x18: return this.ignored
      case 0x1c: return this.patience
      case 0xfc: return this.backup
    }
    return 0
  }
  protected writeOwn(offset: number, v: number) {
    switch (offset) {
      case 0x00: return this.configure(v & 0xffff)
      case 0x10: this.periods = v; break
      case 0x14: this.interval = v & 255; break
      case 0x18: this.ignored = v & 0x1f001f; break
      case 0x1c: this.patience = v & 0xfff; break
      case 0xfc: this.backup = v & 1; break
    }
  }
  private configure(v: number) {
    this.config = v
    if (!this.slave) {
      this.selected = false
      this.quietAt = NEVER
    }
    if (!this.master && this.stage !== "idle") this.halt()
    else if (this.stage === "idle") this.set(true, this.polarity, this.out)
    if (this.master) this.begin(this.soc.time)
    else this.selection()
    this.onOutput()
  }
}
export const SPI_ROLES = ["ss", "sclk", "miso", "mosi"] as const
