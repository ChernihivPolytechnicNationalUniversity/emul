import { NEVER, type Soc } from "../soc"
import { Deglitch } from "./deglitch"
import { FifoPort } from "./fifo-port"

const ENABLE = 1
const READ = 1 << 1
const FILTERED = 1 << 2
const FOLLOWS_CLOCK = 1 << 3
const SUB_ADDRESS = 1 << 4
const WIDE = 1 << 7
const END = 1
const NAK = 1 << 3
const LOST = 1 << 4
const WORDS = 2
/** The clocks the controller needs to see its own SCL rise (Bouffalo SDK, bflb_i2c.c, bflb_i2c_set_frequence). */
const SEES_RISE = 3

type Wait = number | "rise" | "free" | { high: number }
type Outcome = "ack" | "nack" | "lost"

/** The BL616 I²C master (reference manual 0.98 §11). */
export class I2c extends FifoPort {
  private readonly clock: () => number
  private config = 0
  private subAddress = 0
  private startPhases = 0
  private stopPhases = 0
  private dataPhases = 0
  private script: Generator<Wait, void, void> | null = null
  private waiting: Wait = "free"
  private at = NEVER
  private taken = false
  private readonly sclIn: Deglitch
  private readonly sdaIn: Deglitch
  protected readonly unit = 1
  protected readonly depth = WORDS
  /** Whether the pin is left to its pull-up. */
  scl = true
  sda = true
  onOutput: () => void = () => {}

  constructor(soc: Soc, line: number, clock: () => number) {
    super(soc, { line, flags: 6, ready: 1, threshold: 1, clears: END | NAK | LOST })
    this.clock = clock
    const hold = () => (this.config & FILTERED ? ((this.config >>> 28) + 1) / this.clock() : 0)
    this.sclIn = new Deglitch(soc, true, hold, () => this.clocked())
    this.sdaIn = new Deglitch(soc, true, hold, () => this.moved())
  }
  reset() {
    super.reset()
    this.config = READ | FOLLOWS_CLOCK
    this.subAddress = 0
    this.startPhases = this.stopPhases = this.dataPhases = 0x0f0f0f0f
    this.taken = false
    this.abort()
    this.update()
  }
  private abort() {
    this.script = null
    this.at = NEVER
    this.pull(true, true)
  }
  private pull(scl: boolean, sda: boolean) {
    if (scl === this.scl && sda === this.sda) return
    this.scl = scl
    this.sda = sda
    this.onOutput()
  }
  private phase(of: number, n: number) {
    return (((of >>> (8 * n)) & 255) + 1) / this.clock()
  }

  get expiry() {
    return Math.min(this.at, this.sclIn.expiry, this.sdaIn.expiry)
  }
  expire() {
    this.sdaIn.expire()
    this.sclIn.expire()
    if (this.at <= this.soc.time) {
      const { at } = this
      this.at = NEVER
      this.advance(at)
    }
    this.soc.reschedule()
  }
  private advance(at: number) {
    const step = this.script?.next()
    if (!step || step.done) {
      this.script = null
      return this.update()
    }
    this.waiting = step.value
    if (typeof step.value === "number") this.at = at + step.value
    else if (typeof step.value === "object") this.at = this.sclIn.level || !(this.config & FOLLOWS_CLOCK) ? at + step.value.high : at
    else if (step.value === "rise" ? this.sclIn.level : !this.taken) this.at = at
    this.soc.reschedule()
  }
  private resume() {
    this.at = this.soc.time
    this.soc.reschedule()
  }
  setLines(scl: boolean, sda: boolean) {
    this.sdaIn.set(sda)
    this.sclIn.set(scl)
  }
  private moved() {
    if (!this.sclIn.level) return
    this.taken = !this.sdaIn.level
    if (!this.taken && this.script && this.waiting === "free") this.resume()
  }
  private clocked() {
    if (!this.script) return
    if (this.sclIn.level ? this.waiting === "rise" : typeof this.waiting === "object" && (this.config & FOLLOWS_CLOCK) !== 0) this.resume()
  }

  private *raise(sda: boolean): Generator<Wait, void, void> {
    this.pull(true, sda)
    if (!(this.config & FOLLOWS_CLOCK)) return
    yield "rise"
    yield SEES_RISE / this.clock()
  }
  private *bit(v: boolean): Generator<Wait, boolean, void> {
    const d = this.dataPhases
    this.pull(false, v)
    yield this.phase(d, 0)
    yield* this.raise(v)
    yield { high: this.phase(d, 1) }
    const seen = this.sdaIn.level
    yield { high: this.phase(d, 2) }
    this.pull(false, v)
    yield this.phase(d, 3)
    return seen
  }
  private *send(byte: number): Generator<Wait, Outcome, void> {
    for (let b = 7; b >= 0; b--) {
      const v = ((byte >> b) & 1) !== 0
      if ((yield* this.bit(v)) !== v) return "lost"
    }
    return (yield* this.bit(true)) ? "nack" : "ack"
  }
  private *start(): Generator<Wait, boolean, void> {
    const s = this.startPhases
    this.pull(this.scl, true)
    yield this.phase(s, 0)
    yield* this.raise(true)
    yield this.phase(s, 1)
    if (!this.sdaIn.level) return false
    this.pull(true, false)
    yield { high: this.phase(s, 2) }
    this.pull(false, false)
    yield this.phase(s, 3)
    return true
  }
  private *stop(): Generator<Wait, void, void> {
    const p = this.stopPhases
    this.pull(false, false)
    yield this.phase(p, 0)
    yield* this.raise(false)
    yield this.phase(p, 1)
    this.pull(true, true)
    yield this.phase(p, 2)
    yield this.phase(p, 3)
    this.raw |= END
  }
  private *fail(how: Outcome): Generator<Wait, void, void> {
    if (how === "nack") {
      this.raw |= NAK
      this.update()
      return yield* this.stop()
    }
    this.pull(true, true)
    this.raw |= LOST | END
  }
  private *transfer(): Generator<Wait, void, void> {
    const { config: c, subAddress } = this
    const read = (c & READ) !== 0
    const to = (c >> 8) & 0x3ff
    const count = ((c >>> 20) & 255) + 1
    const head = c & WIDE ? [0xf0 | ((to >> 7) & 6), to & 255] : [(to & 127) << 1]
    const sub = Array.from({ length: c & SUB_ADDRESS ? ((c >> 5) & 3) + 1 : 0 }, (_, n) => (subAddress >>> (8 * n)) & 255)
    yield "free"
    if (!(yield* this.start())) return yield* this.fail("lost")
    const plain = read && head.length + sub.length === 1
    for (const byte of plain ? [] : [...head, ...sub]) {
      const how = yield* this.send(byte)
      if (how !== "ack") return yield* this.fail(how)
    }
    if (!read) {
      let word = 0
      for (let n = 0; n < count; n++) {
        if (n % 4 === 0) word = this.take() ?? 0
        const how = yield* this.send((word >>> (8 * (n % 4))) & 255)
        if (how !== "ack") return yield* this.fail(how)
      }
      return yield* this.stop()
    }
    if (!plain && !(yield* this.start())) return yield* this.fail("lost")
    const how = yield* this.send(head[0] | 1)
    if (how !== "ack") return yield* this.fail(how)
    let word = 0
    for (let n = 0; n < count; n++) {
      for (let b = 7; b >= 0; b--) if (yield* this.bit(true)) word |= 1 << (8 * (n % 4) + b)
      const last = n === count - 1
      if (n % 4 === 3 || last) {
        this.received(word)
        word = 0
      }
      if ((yield* this.bit(last)) !== last) return yield* this.fail("lost")
    }
    yield* this.stop()
  }

  protected pushed() {}
  protected readOwn(offset: number) {
    switch (offset) {
      case 0x00: return this.config
      case 0x08: return this.subAddress
      case 0x0c: return this.script || this.taken ? 1 : 0
      case 0x10: return this.startPhases
      case 0x14: return this.stopPhases
      case 0x18: return this.dataPhases
    }
    return 0
  }
  protected writeOwn(offset: number, v: number) {
    switch (offset) {
      case 0x00: {
        const before = this.config
        this.config = v & 0xfff3ffff
        if (!(v & ENABLE)) this.abort()
        else if (!(before & ENABLE) && this.clock()) {
          this.script = this.transfer()
          this.resume()
        }
        break
      }
      case 0x08: this.subAddress = v; break
      case 0x0c:
        if (!(v & 2)) break
        this.taken = false
        if (this.script && this.waiting === "free") this.resume()
        break
      case 0x10: this.startPhases = v; break
      case 0x14: this.stopPhases = v; break
      case 0x18: this.dataPhases = v; break
    }
  }
}
export const i2cRole = (pin: number) => (pin & 1 ? "sda" : "scl")
