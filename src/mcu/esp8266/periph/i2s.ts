import type { Soc } from "../soc"
import { Slc, type DmaMemory } from "./slc"

const FIFO_WORDS = 128
const BURST = 64
const TICKS_PER_CLOCK = 0.5
const TX_RESET = 1
const RX_RESET = 2
const TX_FIFO_RESET = 4
const RX_FIFO_RESET = 8
const TX_SLAVE = 1 << 4
const RX_SLAVE = 1 << 5
const RIGHT_FIRST = 1 << 6
const RIGHT_HIGH = 1 << 7
const TX_START = 1 << 8
const RX_START = 1 << 9
const TX_DELAY = 1 << 10
const RX_DELAY = 1 << 11
const DMA = 1 << 12
const INT = { TAKE: 1, PUT: 2, RX_FULL: 4, RX_EMPTY: 8, TX_FULL: 16, TX_EMPTY: 32 } as const
export const SIGNAL = { DATA: 0, WS: 1, BCK: 2, RX_WS: 3, RX_BCK: 4 } as const
const TX_SIGNALS = (1 << SIGNAL.DATA) | (1 << SIGNAL.WS) | (1 << SIGNAL.BCK)
const RX_SIGNALS = (1 << SIGNAL.RX_WS) | (1 << SIGNAL.RX_BCK)

class Lane {
  on = false
  base = 0
  half = 0
  readonly bits = new Uint8Array(64)
  ones = 0
  readonly high = [0, 0, 0]
}

export class I2s {
  private readonly soc: Soc
  readonly slc: Slc
  private conf = 0
  private raw = 0
  private enabled = 0
  private timing = 0
  private fifoConf = DMA
  private eofWords = 0
  private constant = 0
  private channels = 0
  private readonly tx = new Lane()
  private readonly rx = new Lane()
  private fifo: number[] = []
  private received: number[] = []
  private word = 0
  private pair = 0
  private lastBit = 0
  private toEof = 0
  private carry: Uint8Array | null = null
  private sampled = false
  private changes: { at: number; level: boolean }[] = []
  private heard = 0
  private clock = false
  private planning = false
  readonly level = [false, false, false, false, false]
  expiry = Infinity
  onSignal: (signals: number, at: number) => void = () => {}

  constructor(soc: Soc, memory: DmaMemory) {
    this.soc = soc
    this.slc = new Slc(soc, memory)
    this.slc.onChange = () => this.changed()
  }
  reset() {
    this.slc.reset()
    this.clock = false
    this.conf = 0
    this.raw = 0
    this.enabled = 0
    this.timing = 0
    this.fifoConf = DMA
    this.eofWords = 0
    this.constant = 0
    this.channels = 0
    this.tx.on = this.rx.on = false
    this.tx.high.fill(0)
    this.rx.high.fill(0)
    this.fifo = []
    this.received = []
    this.word = 0
    this.pair = 0
    this.lastBit = 0
    this.carry = null
    this.changes = []
    this.sampled = false
    this.level.fill(false)
    this.expiry = Infinity
  }

  get pending() {
    return (this.raw & this.enabled) !== 0
  }
  get sampleRate() {
    return this.tx.on || this.rx.on ? 80e6 / this.frameTicks : 0
  }
  private get width() {
    return 16 + ((this.conf >> 12) & 15)
  }
  private get bitTicks() {
    return Math.max(1, (this.conf >> 16) & 63) * Math.max(1, (this.conf >> 22) & 63) * TICKS_PER_CLOCK
  }
  private get frameTicks() {
    return 2 * this.width * this.bitTicks
  }
  private get txMode() {
    return (this.fifoConf >> 13) & 7
  }
  private get rxMode() {
    return (this.fifoConf >> 16) & 7
  }
  private wordsPerFrame(mode: number) {
    return mode === 2 || mode === 4 ? 2 : 1
  }
  private get dma() {
    return (this.fifoConf & DMA) !== 0
  }

  hear(signals: number) {
    if (signals === this.heard) return
    this.advance(this.soc.apb)
    this.heard = signals
    this.show(TX_SIGNALS | RX_SIGNALS, this.soc.apb)
    this.plan()
  }
  streams(signal: number) {
    return !((this.heard >> signal) & 1) && ((TX_SIGNALS >> signal) & 1 ? this.tx.on : this.rx.on)
  }
  highCycles(signal: number) {
    const now = this.soc.apb
    this.advance(now)
    const lane = (TX_SIGNALS >> signal) & 1 ? this.tx : this.rx
    const kind = signal === SIGNAL.RX_WS ? SIGNAL.WS : signal === SIGNAL.RX_BCK ? SIGNAL.BCK : signal
    if (!lane.on) return lane.high[kind]
    const at = (now - lane.base) / this.bitTicks
    const whole = Math.floor(at)
    const part = at - whole
    let bits = 0
    if (kind === SIGNAL.BCK) bits = whole / 2 + Math.max(0, part - 0.5)
    else {
      for (let i = 0; i < whole; i++) bits += this.bitOf(lane, kind, i)
      bits += part * this.bitOf(lane, kind, whole)
    }
    return lane.high[kind] + bits * this.bitTicks
  }
  private bitOf(lane: Lane, kind: number, i: number): number {
    if (kind === SIGNAL.DATA) return lane.bits[i]
    return i < this.width === ((this.conf & RIGHT_FIRST) !== 0) ? 1 : 0
  }

  input(level: boolean) {
    if (this.rx.on) this.changes.push({ at: this.soc.apb, level })
    else this.sampled = level
  }

  private startTx(at: number) {
    const { tx } = this
    tx.on = true
    tx.base = at
    tx.half = 0
    tx.bits.fill(0)
    tx.ones = 0
    this.lastBit = 0
  }
  private startRx(at: number) {
    this.rx.on = true
    this.rx.base = at
    this.rx.half = 0
    this.carry = null
    this.changes = []
  }
  set clocked(on: boolean) {
    this.clock = on
    this.changed()
  }
  private changed() {
    const now = this.soc.apb
    const wantsTx = this.clock && (this.conf & (TX_START | TX_RESET | TX_SLAVE)) === TX_START
    const wantsRx = this.clock && (this.conf & (RX_START | RX_RESET | RX_SLAVE)) === RX_START
    this.advance(now)
    if (wantsTx && !this.tx.on) this.startTx(now)
    if (wantsRx && !this.rx.on) this.startRx(now)
    if (!wantsTx) this.tx.on = false
    if (!wantsRx) this.rx.on = false
    this.show(TX_SIGNALS | RX_SIGNALS, now)
    this.plan()
  }

  private fill(at: number) {
    if (this.dma) this.slc.take(at, FIFO_WORDS - this.fifo.length, (w) => this.fifo.push(w))
    this.flags()
  }
  private flags() {
    const n = this.fifo.length
    const before = this.raw
    if (!n) this.raw |= INT.TX_EMPTY
    if (n >= FIFO_WORDS) this.raw |= INT.TX_FULL
    if (n < ((this.fifoConf >> 6) & 63)) this.raw |= INT.PUT
    if (this.received.length && this.received.length >= (this.fifoConf & 63)) this.raw |= INT.TAKE
    if (this.received.length >= FIFO_WORDS) this.raw |= INT.RX_FULL
    if (this.raw !== before && this.pending) this.soc.levelChanged()
  }
  private pop() {
    if (this.fifo.length) this.word = this.fifo.shift()!
    return this.word
  }
  private loadFrame() {
    const { tx, conf } = this
    const mode = this.txMode
    const a = this.pop()
    let first: number
    let second: number
    if (mode === 0) {
      const highFirst = ((conf & RIGHT_HIGH) !== 0) === ((conf & RIGHT_FIRST) !== 0)
      first = highFirst ? a & 0xffff0000 : a << 16
      second = highFirst ? a << 16 : a & 0xffff0000
    } else if (this.wordsPerFrame(mode) === 2) {
      if (this.fifo.length) this.pair = this.pop()
      first = a
      second = this.pair
    } else first = second = mode === 1 ? a & 0xffff0000 : a
    const rightFirst = (conf & RIGHT_FIRST) !== 0
    const pick = this.channels & 7
    if (pick) {
      const [right, left] = rightFirst ? [first, second] : [second, first]
      const r = pick === 2 ? left : pick === 4 ? this.constant : right
      const l = pick === 1 ? right : pick === 3 ? this.constant : left
      first = rightFirst ? r : l
      second = rightFirst ? l : r
    }
    const { width } = this
    const delay = conf & TX_DELAY ? 1 : 0
    let ones = 0
    let at = 0
    if (delay) {
      ones += tx.bits[at++] = this.lastBit
    }
    for (const v of [first, second]) {
      for (let i = 0; i < width; i++) {
        const bit = (v >>> (31 - i)) & 1
        if (at < 2 * width) ones += tx.bits[at++] = bit
        else this.lastBit = bit
      }
    }
    tx.ones = ones
  }

  private emit(bits: Uint8Array) {
    const { width, conf } = this
    const value = (from: number) => {
      let v = 0
      for (let i = 0; i < width; i++) if (bits[from + i]) v |= 1 << (31 - i)
      return v
    }
    const mode = this.rxMode
    const first = value(0)
    const second = value(width)
    if (mode === 0) {
      const highFirst = ((conf & RIGHT_HIGH) !== 0) === ((conf & RIGHT_FIRST) !== 0)
      this.receive(highFirst ? (first & 0xffff0000) | (second >>> 16) : (second & 0xffff0000) | (first >>> 16))
    } else if (mode === 2) {
      this.receive(first)
      this.receive(second)
    } else {
      const wantsRight = ((this.channels >> 3) & 3) !== 2
      this.receive(wantsRight === ((conf & RIGHT_FIRST) !== 0) ? first : second)
    }
  }
  private receive(word: number) {
    if (this.dma && this.slc.receiving) {
      const last = this.eofWords > 0 && --this.toEof <= 0
      if (last) this.toEof = this.eofWords
      return this.slc.put(word, last)
    }
    if (this.received.length < FIFO_WORDS) this.received.push(word)
    this.flags()
  }
  private sampleFrame() {
    const { rx, bitTicks, changes } = this
    const n = 2 * this.width
    const bits = new Uint8Array(64)
    let next = 0
    for (let i = 0; i < n; i++) {
      const at = rx.base + (i + 0.5) * bitTicks
      while (next < changes.length && changes[next].at <= at) this.sampled = changes[next++].level
      bits[i] = this.sampled ? 1 : 0
    }
    if (next) changes.splice(0, next)
    if (!(this.conf & RX_DELAY)) return this.emit(bits)
    if (this.carry) {
      this.carry[n - 1] = bits[0]
      this.emit(this.carry)
    }
    this.carry = new Uint8Array(64)
    this.carry.set(bits.subarray(1))
  }

  private advance(now: number) {
    const { tx, rx, frameTicks, bitTicks, width } = this
    this.slc.settle(now)
    if (!tx.on) this.fill(now)
    while (tx.on && tx.base + frameTicks <= now) {
      tx.high[SIGNAL.DATA] += tx.ones * bitTicks
      tx.high[SIGNAL.WS] += width * bitTicks
      tx.high[SIGNAL.BCK] += width * bitTicks
      tx.base += frameTicks
      tx.half = 0
      this.fill(tx.base)
      this.loadFrame()
      this.fill(tx.base)
    }
    while (rx.on && rx.base + frameTicks <= now) {
      this.sampleFrame()
      rx.high[SIGNAL.WS] += width * bitTicks
      rx.high[SIGNAL.BCK] += width * bitTicks
      rx.base += frameTicks
      rx.half = 0
    }
  }

  private show(signals: number, at: number) {
    const { tx, rx, level, heard } = this
    let moved = 0
    const set = (signal: number, v: boolean) => {
      if (level[signal] === v) return
      level[signal] = v
      moved |= 1 << signal
    }
    for (const [lane, ws, bck] of [[tx, SIGNAL.WS, SIGNAL.BCK], [rx, SIGNAL.RX_WS, SIGNAL.RX_BCK]] as const) {
      const i = lane.half >> 1
      if ((signals >> ws) & 1) set(ws, lane.on && ((heard >> ws) & 1) === 1 && this.bitOf(lane, SIGNAL.WS, i) === 1)
      if ((signals >> bck) & 1) set(bck, lane.on && ((heard >> bck) & 1) === 1 && (lane.half & 1) === 1)
    }
    if (signals & 1) set(SIGNAL.DATA, tx.on && (heard & 1) === 1 && tx.bits[tx.half >> 1] === 1)
    if (moved) this.onSignal(moved, at)
  }
  private nextHalf(lane: Lane, ws: number, bck: number, data: boolean): number {
    const end = 4 * this.width
    if ((this.heard >> bck) & 1) return lane.half + 1
    const hearsWs = ((this.heard >> ws) & 1) === 1
    if (!hearsWs && !data) return end
    for (let h = (lane.half | 1) + 1; h < end; h += 2) {
      const i = h >> 1
      if (data && lane.bits[i] !== lane.bits[i - 1]) return h
      if (hearsWs && i === this.width) return h
    }
    return end
  }
  private get edgeAt() {
    const { tx, rx, bitTicks, heard } = this
    const half = bitTicks / 2
    const a = tx.on && heard & TX_SIGNALS ? tx.base + this.nextHalf(tx, SIGNAL.WS, SIGNAL.BCK, (heard & 1) === 1) * half : Infinity
    const b = rx.on && heard & RX_SIGNALS ? rx.base + this.nextHalf(rx, SIGNAL.RX_WS, SIGNAL.RX_BCK, false) * half : Infinity
    return Math.min(a, b)
  }
  private get dmaAt() {
    const { tx, rx, frameTicks, slc } = this
    let at = Infinity
    if (this.dma) {
      const left = slc.wordsLeft
      const room = FIFO_WORDS - this.fifo.length
      if (left === null || (room > 0 && slc.busyUntil > this.soc.apb)) at = slc.busyUntil
      else if (tx.on) at = tx.base + Math.max(1, Math.ceil((Math.min(left, BURST) - room) / this.wordsPerFrame(this.txMode))) * frameTicks
      if (rx.on && slc.receiving) at = Math.min(at, rx.base + Math.max(1, Math.ceil(Math.min(slc.roomLeft, this.eofWords ? this.toEof : BURST, BURST) / this.wordsPerFrame(this.rxMode))) * frameTicks)
    }
    if (this.enabled || (rx.on && !slc.receiving)) at = Math.min(at, tx.on ? tx.base + frameTicks : Infinity, rx.on ? rx.base + frameTicks : Infinity)
    return at
  }
  private plan() {
    if (this.planning) return
    this.expiry = Math.min(this.edgeAt, this.dmaAt)
    this.soc.reschedule()
  }
  expire() {
    const at = this.expiry
    this.planning = true
    const half = this.bitTicks / 2
    this.advance(at + half * 1e-6)
    for (const lane of [this.tx, this.rx]) if (lane.on) lane.half = Math.max(0, Math.floor((at - lane.base) / half + 1e-6))
    if (this.heard) this.show(this.heard, at)
    this.planning = false
    this.plan()
  }

  read(offset: number, effect = true) {
    switch (offset) {
      case 0x04: {
        if (!effect) return this.received[0] ?? 0
        this.advance(this.soc.apb)
        const v = this.received.shift() ?? 0
        if (!this.received.length) this.raw |= INT.RX_EMPTY
        return v
      }
      case 0x08: return this.conf
      case 0x0c:
        this.advance(this.soc.apb)
        return this.raw
      case 0x10: return this.raw & this.enabled
      case 0x14: return this.enabled
      case 0x1c: return this.timing
      case 0x20: return this.fifoConf
      case 0x24: return this.eofWords
      case 0x28: return this.constant
      case 0x2c: return this.channels
    }
    return 0
  }
  write(offset: number, v: number) {
    this.advance(this.soc.apb)
    switch (offset) {
      case 0x00:
        if (!this.dma && this.fifo.length < FIFO_WORDS) this.fifo.push(v)
        this.flags()
        break
      case 0x08: {
        const clock = 0x0ffff000
        const retimed = (this.conf ^ v) & clock
        this.conf = v
        if (((v & TX_START) && (v & TX_SLAVE)) || ((v & RX_START) && (v & RX_SLAVE))) this.soc.unsupported("I²S slave mode")
        if (v & TX_FIFO_RESET) {
          this.fifo = []
          this.word = this.pair = 0
        }
        if (v & RX_FIFO_RESET) this.received = []
        if (v & RX_RESET) this.toEof = this.eofWords
        if (retimed) for (const lane of [this.tx, this.rx]) {
          lane.base = this.soc.apb
          lane.half = 0
        }
        break
      }
      case 0x14:
        this.enabled = v
        this.soc.levelChanged()
        break
      case 0x18:
        this.raw &= ~v
        this.flags()
        this.soc.levelChanged()
        break
      case 0x1c: this.timing = v; break
      case 0x20: this.fifoConf = v; break
      case 0x24:
        this.eofWords = this.toEof = v >>> 0
        break
      case 0x28: this.constant = v; break
      case 0x2c: this.channels = v; break
    }
    this.changed()
  }
}
