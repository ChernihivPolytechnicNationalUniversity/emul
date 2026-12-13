/**
 * One I²C bus framer for both sides: the slave parts on the field and the logic analyser's
 * decoder. It watches SDA and SCL and tells what the bus is doing — START, repeated START, STOP,
 * each byte with its acknowledge — and, at every SCL fall, which bit slot of the byte the bus
 * has moved to, so a slave knows when to drive its ACK or its next data bit (UM10204 §3.1.4–3.1.10).
 *
 * Bits are sampled on SCL rising edges; SDA moving while SCL is high is a START (falling) or a
 * STOP (rising). A byte is eight data bits MSB first and a ninth, the acknowledge (SDA low = ACK).
 */

export type I2cFramerHooks = {
  onStart?(time: number, repeated: boolean): void
  onStop?(time: number): void
  /**
   * A byte and its acknowledge, at the ninth SCL rise. `first`: the address byte after a
   * (repeated) START. `start`: when the byte's first bit was clocked (half a period before its
   * first rise, as far as the framer can tell).
   */
  onByte?(value: number, ack: boolean, first: boolean, time: number, start: number): void
}

export class I2cFramer {
  sda = true
  scl = true
  /** Between a START and a STOP. */
  inFrame = false
  /** SCL rises sampled in the current byte: 0–8 data bits, then the acknowledge. */
  bit = 0
  /** The byte as sampled so far (complete once `bit` reaches 8). */
  value = 0
  /** The byte now on the bus is the first after a (repeated) START: the address. */
  first = true
  /** The last SCL rise, and the clock period from the last two. */
  private lastRise = -Infinity
  private period = Infinity
  private byteStart = 0
  /** When the transaction began: no byte of it starts before its START. */
  private frameStart = -Infinity
  private readonly hooks: I2cFramerHooks

  constructor(hooks: I2cFramerHooks = {}) {
    this.hooks = hooks
  }

  reset() {
    this.sda = this.scl = true
    this.inFrame = false
    this.bit = 0
    this.value = 0
    this.first = true
    this.lastRise = -Infinity
    this.period = Infinity
    this.frameStart = -Infinity
  }

  /** SDA changed; returns what it meant. */
  sdaEdge(level: boolean, time: number): "start" | "stop" | null {
    const was = this.sda
    this.sda = level
    if (!this.scl || level === was) return null
    if (!level) {
      const repeated = this.inFrame
      this.inFrame = true
      this.bit = 0
      this.value = 0
      this.first = true
      // The clock is measured within a transaction: the rise before the idle gap (the last STOP's)
      // would make the period the gap itself and date the address byte from the middle of it.
      this.lastRise = -Infinity
      this.frameStart = time
      this.hooks.onStart?.(time, repeated)
      return "start"
    }
    if (!this.inFrame) return null
    this.inFrame = false
    this.bit = 0
    this.hooks.onStop?.(time)
    return "stop"
  }

  /** SCL rose: a bit sampled. */
  sclRise(time: number) {
    if (this.scl) return
    this.scl = true
    if (!this.inFrame) return
    if (Number.isFinite(this.lastRise)) this.period = time - this.lastRise
    this.lastRise = time
    if (this.bit === 0) this.byteStart = Math.max(this.frameStart, time - (Number.isFinite(this.period) ? this.period / 2 : 0))
    if (this.bit < 8) {
      this.value = ((this.value << 1) | (this.sda ? 1 : 0)) & 0xff
      this.bit++
      return
    }
    // The acknowledge.
    const ack = !this.sda
    const value = this.value
    const first = this.first
    this.bit = 0
    this.value = 0
    this.first = false
    this.hooks.onByte?.(value, ack, first, time, this.byteStart)
  }

  /** SCL fell: the bus moves to bit slot `bit` (8 = the acknowledge slot). */
  sclFall() {
    this.scl = false
  }

  /** Half a clock period past `time`: where the analyser ends the frame that ended at `time`. */
  halfPeriodAfter(time: number) {
    return time + (Number.isFinite(this.period) ? this.period / 2 : 0)
  }
}
