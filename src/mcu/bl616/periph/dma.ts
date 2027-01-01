import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const CHANNELS = 4
const FIFO_BYTES = 16
const BATCH = 16
const EN = 1
const ERROR_MASKED = 1 << 14
const COUNT_MASKED = 1 << 15
const LOCKED = 1 << 16
const HOLDING = 1 << 17
const HALTED = 1 << 18
const FEWER = 1 << 14
const MORE = 1 << 17
const STEPS_SOURCE = 1 << 26
const STEPS_DESTINATION = 1 << 27
const REPORTS = 1 << 31
const RESET_CONTROL = 0x0c489000
const BURSTS = [1, 4, 8, 16]
const LAST = 2
const BIG_ENDIAN = 2

type Channel = { source: number; destination: number; list: number; control: number; config: number; remains: number; runs: number; from: number; to: number; fifo: number[] }
export interface DmaBus {
  dmaRead(addr: number, size: 1 | 2 | 4): number
  dmaWrite(addr: number, value: number, size: 1 | 2 | 4): void
  requested(line: number): boolean
}
const idle = (): Channel => ({ source: 0, destination: 0, list: 0, control: RESET_CONTROL, config: 0, remains: 0, runs: 0, from: 0, to: 0, fifo: [] })
const width = (code: number) => 1 << (code & 3)
const sourceWidth = (c: Channel) => width(c.control >> 18)
const destinationWidth = (c: Channel) => width(c.control >> 21)
const burst = (code: number, size: number) => Math.min(BURSTS[code & 3] * size, FIFO_BYTES)

/** The four-channel DMA controller (BL616 reference manual 0.98 §7). A word on the bus takes one bus clock. */
export class Dma implements Peripheral {
  private readonly soc: Soc
  private readonly bus: DmaBus
  private channels = Array.from({ length: CHANNELS }, idle)
  /** What software asks for in place of a peripheral: burst, single, last burst, last single. */
  private readonly soft = [0, 0, 0, 0]
  private counted = 0
  private failed = 0
  private top = 0
  private sync = 0
  private at = NEVER
  private pumping = false
  private turn = CHANNELS - 1

  constructor(soc: Soc, bus: DmaBus) {
    this.soc = soc
    this.bus = bus
  }
  reset() {
    this.channels = Array.from({ length: CHANNELS }, idle)
    this.soft.fill(0)
    this.counted = this.failed = this.top = this.sync = 0
    this.at = NEVER
    this.turn = CHANNELS - 1
    this.update()
  }
  private flow(c: Channel) {
    const kind = (c.config >> 11) & 7
    return { source: kind === 2 || kind === 3 || kind === 4 || kind > 5, destination: (kind & 1) === 1 || kind === 4, byPeripheral: kind > 3, sourceRules: kind > 5 }
  }
  private lines(c: Channel) {
    return { source: (c.config >> 1) & 31, destination: (c.config >> 6) & 31 }
  }
  private asks(line: number) {
    return this.bus.requested(line) || this.soft.some((v) => (v >>> line) & 1)
  }
  /** What a channel can do now. */
  private ready(c: Channel): "read" | "write" | "end" | null {
    if (!(c.config & EN) || !(this.top & EN)) return null
    if (c.from <= 0 && c.to <= 0) return "end"
    const flow = this.flow(c)
    const lines = this.lines(c)
    const filled = c.from <= 0 || c.fifo.length >= Math.min(burst(c.control >> 15, destinationWidth(c)), c.to)
    if (c.to > 0 && filled && (!flow.destination || this.asks(lines.destination))) return "write"
    if (c.from <= 0 || (flow.source && c.config & HALTED)) return null
    const fits = c.fifo.length + Math.min(burst(c.control >> 12, sourceWidth(c)), c.from) <= FIFO_BYTES
    return fits && (!flow.source || this.asks(lines.source)) ? "read" : null
  }
  poll() {
    if (this.pumping || this.at !== NEVER || !this.channels.some((c) => c.config & EN && this.ready(c))) return
    this.at = this.soc.time
    this.soc.reschedule()
  }
  get expiry() {
    return this.at
  }
  expire() {
    if (this.at > this.soc.time) return
    this.pumping = true
    this.at = NEVER
    let beats = 0
    while (beats < BATCH) {
      const n = this.pick()
      if (n < 0) break
      beats += this.serve(n)
    }
    this.pumping = false
    if (beats) this.at = this.soc.time + beats / this.soc.busHz
    this.update()
  }
  private pick() {
    if (this.channels[this.turn].config & LOCKED && this.ready(this.channels[this.turn])) return this.turn
    for (let k = 1; k <= CHANNELS; k++) {
      const n = (this.turn + k) % CHANNELS
      if (this.ready(this.channels[n])) return (this.turn = n)
    }
    return -1
  }
  /** What a request stands for: how many words, and whether they are the last. */
  private granted(line: number) {
    if (this.bus.requested(line)) return { single: false, last: false }
    const kind = this.soft.findIndex((v) => (v >>> line) & 1)
    this.soft[kind] &= ~(1 << line)
    return { single: (kind & 1) === 1, last: kind >= LAST }
  }
  private serve(n: number) {
    const c = this.channels[n]
    const what = this.ready(c)
    const flow = this.flow(c)
    const lines = this.lines(c)
    try {
      if (what === "end") return this.finish(n)
      const reading = what === "read"
      const size = reading ? sourceWidth(c) : destinationWidth(c)
      const asked = reading ? flow.source : flow.destination
      const { single, last } = asked ? this.granted(reading ? lines.source : lines.destination) : { single: false, last: false }
      const most = single ? size : burst(c.control >> (reading ? 12 : 15), size)
      const words = Math.ceil(Math.min(most, reading ? c.from : Math.min(c.to, c.fifo.length)) / size)
      for (let k = 0; k < words; k++) this[reading ? "load" : "store"](c, size)
      if (last && flow.byPeripheral && reading === flow.sourceRules) {
        c.from = 0
        c.to = reading ? this.writes(c, c.fifo.length) : 0
      }
      return words * Math.max(1, size / 4)
    } catch {
      c.config &= ~EN
      c.fifo.length = 0
      this.failed |= 1 << n
      return 1
    }
  }
  private swapped(v: number, size: number) {
    if (!(this.top & BIG_ENDIAN) || size === 1) return v
    return size === 2 ? ((v & 255) << 8) | ((v >> 8) & 255) : ((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)
  }
  private load(c: Channel, size: number) {
    const unit = Math.min(size, 4) as 1 | 2 | 4
    for (let at = (c.source & -size) >>> 0, end = at + size; at < end; at += unit) {
      const v = this.swapped(this.bus.dmaRead(at, unit), unit)
      for (let k = 0; k < unit; k++) c.fifo.push((v >>> (8 * k)) & 255)
    }
    if (c.to <= 0) c.fifo.length = 0
    if (c.control & STEPS_SOURCE) c.source = (c.source + size) >>> 0
    c.from -= size
    if (c.remains) c.remains--
  }
  private store(c: Channel, size: number) {
    const unit = Math.min(size, 4) as 1 | 2 | 4
    for (let at = (c.destination & -size) >>> 0, end = at + size; at < end; at += unit) {
      let v = 0
      for (let k = 0; k < unit; k++) v |= (c.fifo.shift() ?? 0) << (8 * k)
      this.bus.dmaWrite(at, this.swapped(v, unit), unit)
    }
    if (c.control & STEPS_DESTINATION) c.destination = (c.destination + size) >>> 0
    c.to -= size
  }
  private finish(n: number) {
    const c = this.channels[n]
    c.fifo.length = 0
    if (c.control & REPORTS) this.counted |= 1 << n
    if (!c.list) {
      c.config &= ~EN
      return 1
    }
    const at = (c.list & ~3) >>> 0
    const [source, destination, list, control] = [0, 4, 8, 12].map((o) => this.bus.dmaRead((at + o) >>> 0, 4))
    c.source = source >>> 0
    c.destination = destination >>> 0
    c.list = list >>> 0
    c.control = control
    c.remains = control & 0xfff
    c.runs = (c.runs + 1) & 0x3ff
    this.arm(c)
    return 4
  }
  /** How many bytes go out for those that came in. */
  private writes(c: Channel, bytes: number) {
    const size = destinationWidth(c)
    const fewer = c.control & FEWER ? (c.control >> 23) & 7 : 0
    return Math.max(0, (c.control & MORE ? Math.ceil(bytes / size) : Math.floor(bytes / size)) - fewer) * size
  }
  private arm(c: Channel) {
    const bytes = c.remains * sourceWidth(c)
    const { byPeripheral } = this.flow(c)
    c.fifo.length = 0
    c.from = byPeripheral ? NEVER : bytes
    c.to = byPeripheral ? NEVER : this.writes(c, bytes)
  }
  private update() {
    this.soc.interrupt(IRQ.DMA, (this.counts | this.errors) !== 0)
    this.soc.reschedule()
  }
  private masked(by: number) {
    return this.channels.reduce((v, c, n) => v | (c.config & by ? 1 << n : 0), 0)
  }
  private get counts() {
    return this.counted & ~this.masked(COUNT_MASKED)
  }
  private get errors() {
    return this.failed & ~this.masked(ERROR_MASKED)
  }
  read(offset: number) {
    const c = this.channels[(offset >> 8) - 1]
    if (c) {
      switch (offset & 255) {
        case 0x00: return c.source | 0
        case 0x04: return c.destination | 0
        case 0x08: return c.list | 0
        case 0x0c: return (c.control & ~0xfff) | c.remains
        case 0x10: return c.config | (c.fifo.length ? HOLDING : 0) | (c.runs << 20)
        case 0x1c: return this.single[(offset >> 8) - 1]
      }
      return 0
    }
    switch (offset) {
      case 0x00: return this.counts | this.errors
      case 0x04: return this.counts
      case 0x0c: return this.errors
      case 0x14: return this.counted
      case 0x18: return this.failed
      case 0x1c: return this.masked(EN)
      case 0x20: case 0x24: case 0x28: case 0x2c: return this.soft[(offset - 0x20) >> 2]
      case 0x30: return this.top
      case 0x34: return this.sync
    }
    return 0
  }
  private readonly single = [0, 0, 0, 0]
  write(offset: number, v: number) {
    const c = this.channels[(offset >> 8) - 1]
    if (c) {
      switch (offset & 255) {
        case 0x00: c.source = v >>> 0; break
        case 0x04: c.destination = v >>> 0; break
        case 0x08: c.list = (v & ~3) >>> 0; break
        case 0x0c:
          c.control = v
          c.remains = v & 0xfff
          c.runs = 0
          if (c.config & EN) this.arm(c)
          break
        case 0x10: {
          const starts = !(c.config & EN) && (v & EN) !== 0
          c.config = v & 0x5ffff
          if (starts) this.arm(c)
          else if (!(v & EN)) c.fifo.length = 0
          break
        }
        case 0x1c: this.single[(offset >> 8) - 1] = v & 0x18; break
      }
    } else if (offset === 0x08) this.counted &= ~v
    else if (offset === 0x10) this.failed &= ~v
    else if (offset >= 0x20 && offset < 0x30) this.soft[(offset - 0x20) >> 2] |= v
    else if (offset === 0x30) this.top = v & 3
    else if (offset === 0x34) this.sync = v
    this.poll()
    this.update()
  }
}
