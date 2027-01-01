import { type Peripheral, NEVER, type Soc } from "../soc"

const DEPTH = 16
const FIRST = 1 << 11
const RX_UNDER = 1 << 0
const RX_OVER = 1 << 1
const RX_FULL = 1 << 2
const TX_OVER = 1 << 3
const TX_EMPTY = 1 << 4
const RD_REQ = 1 << 5
const TX_ABRT = 1 << 6
const RX_DONE = 1 << 7
const ACTIVITY = 1 << 8
const STOP_DET = 1 << 9
const START_DET = 1 << 10
const GEN_CALL = 1 << 11
const RESTART_DET = 1 << 12
const CLEARS: Record<number, number> = { 0x44: RX_UNDER, 0x48: RX_OVER, 0x4c: TX_OVER, 0x50: RD_REQ, 0x54: TX_ABRT, 0x58: RX_DONE, 0x5c: ACTIVITY, 0x60: STOP_DET, 0x64: START_DET, 0x68: GEN_CALL, 0xa8: RESTART_DET }
const ABORT = { ADDRESS: 1 << 0, ADDRESS10_1: 1 << 1, ADDRESS10_2: 1 << 2, DATA: 1 << 3, GENERAL: 1 << 4, NO_RESTART10: 1 << 10, ARBITRATION: 1 << 12, SLAVE_FLUSH: 1 << 13, USER: 1 << 16 }
const RESETS: Record<number, number> = { 0x00: 0x65, 0x04: 0x55, 0x08: 0x55, 0x14: 0x28, 0x18: 0x2f, 0x1c: 6, 0x20: 13, 0x30: 0x8ff, 0x7c: 1, 0x94: 0x64, 0x98: 1, 0xa0: 7 }

type Wait = number | "scl" | "command"
type Slave = { phase: "address" | "second" | "write" | "read" | "ignore"; bits: number; shift: number; loaded: boolean; first: boolean; matched: boolean }

/** The DesignWare I²C controller, master and slave, bit by bit on the pins (RP2350 datasheet §12.2). */
export class I2c implements Peripheral {
  private readonly soc: Soc
  private readonly line: number
  private readonly regs = new Map<number, number>()
  private readonly tx: number[] = []
  private readonly rx: number[] = []
  private raw = 0
  private abortSource = 0
  private flushed = false
  private shifting = false
  private busy = false
  private script: Generator<Wait, void, void> | null = null
  private waiting: Wait = "command"
  private at = NEVER
  private sclIn = true
  private sdaIn = true
  private slave: Slave | null = null
  private slaveScl = true
  private slaveSda = true
  private masterScl = true
  private masterSda = true
  onOutput: () => void = () => {}

  constructor(soc: Soc, line: number) {
    this.soc = soc
    this.line = line
  }
  reset() {
    this.regs.clear()
    this.tx.length = this.rx.length = 0
    this.raw = this.abortSource = 0
    this.flushed = false
    this.stop()
    this.update()
  }
  private stop() {
    this.script = null
    this.slave = null
    this.at = NEVER
    this.busy = this.shifting = false
    this.masterScl = this.masterSda = this.slaveScl = this.slaveSda = true
    this.onOutput()
  }
  private reg(offset: number) {
    return this.regs.get(offset) ?? RESETS[offset] ?? 0
  }
  /** Whether the pin is left to its pull-up. */
  get scl() {
    return this.masterScl && this.slaveScl
  }
  get sda() {
    return this.masterSda && this.slaveSda
  }
  private get enabled() {
    return (this.reg(0x6c) & 1) !== 0
  }
  private get isMaster() {
    return (this.reg(0) & 1) !== 0
  }
  get requests() {
    const c = this.reg(0x88)
    return { tx: (c & 2) !== 0 && this.enabled && this.tx.length <= (this.reg(0x8c) & 15), rx: (c & 1) !== 0 && this.rx.length > (this.reg(0x90) & 15) }
  }
  private get timing() {
    const standard = ((this.reg(0) >> 1) & 3) === 1
    const clock = this.soc.systemHz
    const spike = this.reg(0xa0) & 255
    return { high: (this.reg(standard ? 0x14 : 0x1c) + spike + 7) / clock, low: (this.reg(standard ? 0x18 : 0x20) + 1) / clock, hold: (this.reg(0x7c) & 0xffff) / clock }
  }
  get frequency() {
    const { high, low } = this.timing
    return 1 / (high + low)
  }

  get expiry() {
    return this.at
  }
  expire() {
    if (this.at > this.soc.time) return
    const at = this.at
    this.at = NEVER
    this.advance(at)
  }
  private advance(at: number) {
    const step = this.script?.next()
    if (!step || step.done) {
      this.script = null
      this.busy = false
      this.wake()
      return this.update()
    }
    this.waiting = step.value
    if (typeof step.value === "number") this.at = at + step.value
    else if (step.value === "scl" ? this.sclIn : this.tx.length > 0) this.at = this.soc.time
    this.soc.reschedule()
  }
  private resume(what: "scl" | "command") {
    if (!this.script || this.at !== NEVER || this.waiting !== what) return
    this.at = this.soc.time
    this.soc.reschedule()
  }
  private wake() {
    if (this.script || !this.enabled || !this.isMaster || !this.tx.length || this.flushed || this.reg(0x6c) & 4) return
    this.busy = true
    this.raw |= ACTIVITY
    this.script = this.transfer()
    this.at = this.soc.time
    this.soc.reschedule()
  }
  private pull(scl: boolean, sda: boolean) {
    this.masterScl = scl
    this.masterSda = sda
    this.onOutput()
  }
  private *bit(v: boolean): Generator<Wait, boolean, void> {
    const { high, low, hold } = this.timing
    const settle = Math.min(hold, low)
    yield settle
    this.pull(false, v)
    yield low - settle
    this.pull(true, v)
    yield "scl"
    const seen = this.sdaIn
    yield high
    this.pull(false, v)
    return seen
  }
  private *send(byte: number): Generator<Wait, "ack" | "nack" | "lost", void> {
    for (let b = 7; b >= 0; b--) {
      const v = ((byte >> b) & 1) !== 0
      const seen = yield* this.bit(v)
      if (v && !seen) return "lost"
    }
    return (yield* this.bit(true)) ? "nack" : "ack"
  }
  private *start(again: boolean): Generator<Wait, void, void> {
    const { high, low } = this.timing
    if (again) {
      yield low / 2
      this.pull(false, true)
      yield low / 2
      this.pull(true, true)
      yield "scl"
      yield high
      this.raw |= RESTART_DET
    } else yield "scl"
    this.pull(true, false)
    this.raw |= START_DET
    this.update()
    yield high
    this.pull(false, false)
  }
  private *finish(): Generator<Wait, void, void> {
    const { high, low } = this.timing
    yield low / 2
    this.pull(false, false)
    yield low / 2
    this.pull(true, false)
    yield "scl"
    yield high
    this.pull(true, true)
    this.raw |= STOP_DET
    this.shifting = false
    this.update()
    yield low
  }
  private *abort(source: number, stop: boolean): Generator<Wait, void, void> {
    this.abortSource |= source | (this.tx.length << 23)
    this.tx.length = 0
    this.flushed = true
    this.raw |= TX_ABRT
    this.shifting = false
    if (stop) yield* this.finish()
    else this.pull(true, true)
    this.regs.set(0x6c, this.reg(0x6c) & ~2)
    this.update()
  }
  private *address(read: boolean, again: boolean): Generator<Wait, number, void> {
    const target = this.reg(0x04)
    const special = (target & 0x800) !== 0
    if (this.reg(0) & 0x10 && !special) {
      const first = 0xf0 | ((target >> 7) & 6)
      if (!(read && again)) {
        const a = yield* this.send(first)
        if (a !== "ack") return a === "lost" ? ABORT.ARBITRATION : ABORT.ADDRESS10_1
        const b = yield* this.send(target & 255)
        if (b !== "ack") return b === "lost" ? ABORT.ARBITRATION : ABORT.ADDRESS10_2
        if (!read) return 0
        yield* this.start(true)
      }
      const c = yield* this.send(first | 1)
      return c === "ack" ? 0 : c === "lost" ? ABORT.ARBITRATION : ABORT.ADDRESS10_1
    }
    const a = yield* this.send(special ? (target & 0x400 ? 1 : 0) : ((target & 0x7f) << 1) | (read ? 1 : 0))
    return a === "ack" ? 0 : a === "lost" ? ABORT.ARBITRATION : special ? ABORT.GENERAL : ABORT.ADDRESS
  }
  private *transfer(): Generator<Wait, void, void> {
    let direction: boolean | null = null
    while (true) {
      const command = this.tx.shift()!
      this.shifting = true
      const read = (command & 0x100) !== 0
      this.update()
      let first = false
      if (direction === null || direction !== read || command & 0x400) {
        const restarts = (this.reg(0) & 0x20) !== 0
        if (!restarts && read && this.reg(0) & 0x10) return yield* this.abort(ABORT.NO_RESTART10, direction !== null)
        const again = direction !== null && restarts
        if (direction !== null && !restarts) {
          yield* this.finish()
          this.shifting = true
        }
        yield* this.start(again)
        first = true
        const failed = yield* this.address(read, again)
        if (failed) return yield* this.abort(failed, failed !== ABORT.ARBITRATION)
        direction = read
      }
      if (read) {
        let v = 0
        for (let b = 0; b < 8; b++) v = (v << 1) | ((yield* this.bit(true)) ? 1 : 0)
        this.shifting = false
        this.received(v | (first ? FIRST : 0))
        let last = (command & 0x200) !== 0
        if (!last) {
          if (!this.tx.length) yield "command"
          last = (this.tx[0] & 0x500) !== 0x100
        }
        yield* this.bit(last)
      } else {
        const r = yield* this.send(command & 255)
        if (r !== "ack") return yield* this.abort(r === "lost" ? ABORT.ARBITRATION : ABORT.DATA, r !== "lost")
        this.shifting = false
        this.update()
      }
      if (this.reg(0x6c) & 2) return yield* this.abort(ABORT.USER, true)
      if (command & 0x200) return yield* this.finish()
      if (!this.tx.length) yield "command"
      if (!this.tx.length) return yield* this.abort(ABORT.USER, true)
    }
  }
  private received(v: number) {
    if (this.rx.length < DEPTH) this.rx.push(v)
    else this.raw |= RX_OVER
    this.update()
  }

  setLines(scl: boolean, sda: boolean) {
    const rose = scl && !this.sclIn
    const fell = !scl && this.sclIn
    const moved = sda !== this.sdaIn
    this.sclIn = scl
    this.sdaIn = sda
    if (rose) this.resume("scl")
    if (this.reg(0) & 0x40 || !this.enabled) return
    if (moved && scl && !rose) this.condition(!sda)
    else if (rose) this.slaveRise(sda)
    else if (fell) this.slaveFall()
  }
  private condition(start: boolean) {
    if (start) {
      if (this.slave) this.raw |= RESTART_DET
      this.slave = { phase: "address", bits: 0, shift: 0, loaded: false, first: true, matched: this.slave?.matched ?? false }
      this.raw |= START_DET | ACTIVITY
    } else {
      if (this.slave && (this.slave.phase !== "ignore" || !(this.reg(0) & 0x80))) this.raw |= STOP_DET
      this.slave = null
      this.slaveScl = this.slaveSda = true
      this.onOutput()
    }
    this.update()
  }
  private slaveRise(sda: boolean) {
    const s = this.slave
    if (!s || s.phase === "ignore") return
    if (s.bits < 8) {
      s.shift = (s.shift << 1) | (sda ? 1 : 0)
      s.bits++
    } else {
      s.bits++
      if (s.phase === "read" && sda) {
        this.raw |= RX_DONE
        this.tx.length = 0
        s.phase = "ignore"
        this.update()
      }
    }
  }
  private slaveFall() {
    const s = this.slave
    if (!s || s.phase === "ignore") return this.hold(true, true)
    if (s.bits === 8) {
      if (s.phase === "read") return this.hold(true, true)
      return this.hold(true, !this.accept(s))
    }
    if (s.bits === 9) {
      const reading = s.phase === "read" || (s.phase === "address" && (s.shift & 1) !== 0)
      if (reading && s.phase === "address" && this.tx.length) {
        this.abortSource |= ABORT.SLAVE_FLUSH | (this.tx.length << 23)
        this.tx.length = 0
        this.flushed = true
        this.raw |= TX_ABRT
      }
      s.phase = reading ? "read" : s.phase === "address" && this.wide && s.shift ? "second" : "write"
      s.bits = s.shift = 0
      s.loaded = false
      if (!reading) return this.hold(true, true)
    }
    if (s.phase === "read") this.offer(s)
    else this.hold(true, true)
  }
  private hold(scl: boolean, sda: boolean) {
    this.slaveScl = scl
    this.slaveSda = sda
    this.onOutput()
  }
  private accept(s: Slave) {
    if (s.phase === "address") {
      const general = (s.shift & 0xff) === 0 && (this.reg(0x98) & 1) !== 0
      if (general) this.raw |= GEN_CALL
      else if (this.wide ? s.shift >> 1 !== (0x78 | ((this.reg(0x08) >> 8) & 3)) || (s.shift & 1 && !s.matched) : s.shift >> 1 !== (this.reg(0x08) & 0x7f)) {
        s.phase = "ignore"
        return false
      }
      this.update()
      return true
    }
    if (s.phase === "second") {
      s.matched = s.shift === (this.reg(0x08) & 255)
      if (!s.matched) s.phase = "ignore"
      return s.matched
    }
    if (this.reg(0x84) & 1) return false
    this.received((s.shift & 255) | (s.first ? FIRST : 0))
    s.first = false
    return true
  }
  private get wide() {
    return (this.reg(0) & 8) !== 0
  }
  private offer(s: Slave) {
    if (!s.loaded) {
      const next = this.tx.shift()
      if (next === undefined) {
        this.raw |= RD_REQ
        this.hold(false, true)
        return this.update()
      }
      s.loaded = true
      this.slaveByte = next & 255
      this.update()
    }
    this.hold(true, ((this.slaveByte >> (7 - s.bits)) & 1) !== 0)
  }
  private slaveByte = 0

  private get levels() {
    const empty = this.enabled && this.tx.length <= (this.reg(0x3c) & 255) && !(this.reg(0) & 0x100 && this.shifting)
    return this.raw | (empty ? TX_EMPTY : 0) | (this.rx.length > (this.reg(0x38) & 255) ? RX_FULL : 0)
  }
  private update() {
    this.soc.interrupt(this.line, (this.levels & this.reg(0x30)) !== 0)
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  peek(offset: number) {
    return offset === 0x10 ? (this.rx[0] ?? 0) : offset === 0x40 || CLEARS[offset] !== undefined ? 0 : this.read(offset)
  }
  read(offset: number) {
    if (CLEARS[offset] !== undefined) {
      this.raw &= ~CLEARS[offset]
      if (offset === 0x54) {
        this.abortSource = 0
        this.flushed = false
      }
      this.update()
      return 0
    }
    switch (offset) {
      case 0x10: {
        const v = this.rx.shift()
        if (v === undefined) this.raw |= RX_UNDER
        this.update()
        return v ?? 0
      }
      case 0x2c: return this.levels & this.reg(0x30)
      case 0x34: return this.levels
      case 0x40:
        this.raw = 0
        this.abortSource = 0
        this.flushed = false
        this.update()
        return 0
      case 0x70: return (this.busy || this.slave ? 1 : 0) | (this.tx.length < DEPTH ? 2 : 0) | (this.tx.length ? 0 : 4) | (this.rx.length ? 8 : 0) | (this.rx.length === DEPTH ? 16 : 0) | (this.busy ? 32 : 0) | (this.slave ? 64 : 0)
      case 0x74: return this.tx.length
      case 0x78: return this.rx.length
      case 0x80: return this.abortSource
      case 0x9c: return this.enabled ? 1 : 0
      case 0xf8: return 0x3230312a
      case 0xfc: return 0x44570140
    }
    return this.reg(offset)
  }
  write(offset: number, v: number) {
    if (offset === 0x10) {
      if (!this.enabled || this.flushed) return
      if (this.tx.length < DEPTH) this.tx.push(v & 0x7ff)
      else this.raw |= TX_OVER
      if (this.slave?.phase === "read" && !this.slaveScl) this.offer(this.slave)
      this.resume("command")
      this.wake()
      return this.update()
    }
    if (offset === 0x6c) {
      const was = this.enabled
      this.regs.set(offset, v & 7)
      if (was && !(v & 1)) {
        this.stop()
        this.tx.length = this.rx.length = 0
        this.raw = 0
      } else if (v & 2 && this.script) this.resume("command")
      else if (v & 2) this.regs.set(offset, v & 5)
      this.wake()
      return this.update()
    }
    if (offset > 0xa0 || (this.enabled && offset <= 0x20 && offset !== 0x04)) return
    this.regs.set(offset, v & 0xffffff)
    this.update()
  }
}
export const i2cPin = (pin: number) => ({ unit: (pin >> 1) & 1, role: pin & 1 ? ("scl" as const) : ("sda" as const) })
