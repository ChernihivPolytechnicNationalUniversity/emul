import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const CHANNELS = 16
const BATCH = 32
const PERMANENT = 63
const PACING = 59
const WRAPS = 32
const EN = 1
const QUIET = 1 << 23
const SNIFF = 1 << 25
const READ_ERROR = 1 << 30
const WRITE_ERROR = 1 << 29
const TRIGGER_SELF = 1
const ENDLESS = 15

type Channel = { read: number; write: number; reload: number; left: number; mode: number; ctrl: number; busy: boolean; credit: number }
export interface DmaBus {
  dmaRead(addr: number, size: 1 | 2 | 4): number
  dmaWrite(addr: number, value: number, size: 1 | 2 | 4): void
  requested(line: number): boolean
}
const swap = (v: number, size: number) => (size === 4 ? ((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24) : size === 2 ? ((v & 255) << 8) | ((v >> 8) & 255) : v)
const reversed = (v: number) => {
  let to = 0
  for (let n = 0; n < 32; n++) if (v & (1 << n)) to |= 1 << (31 - n)
  return to
}

/** The sixteen-channel DMA controller (RP2350 datasheet §12.6). One transfer takes one clk_sys cycle. */
export class Dma implements Peripheral {
  private readonly soc: Soc
  private readonly bus: DmaBus
  private readonly channels: Channel[] = Array.from({ length: CHANNELS }, () => ({ read: 0, write: 0, reload: 0, left: 0, mode: 0, ctrl: 0, busy: false, credit: 0 }))
  private raw = 0
  private readonly enables = [0, 0, 0, 0]
  private readonly forces = [0, 0, 0, 0]
  private readonly timers = [0, 0, 0, 0]
  private readonly pacedAt = [NEVER, NEVER, NEVER, NEVER]
  private sniffCtrl = 0
  private sniffData = 0
  private at = NEVER
  private pumping = false
  private turn = 0
  onPace: (slices: number) => void = () => {}

  constructor(soc: Soc, bus: DmaBus) {
    this.soc = soc
    this.bus = bus
  }
  reset() {
    this.channels.forEach((c, n) => Object.assign(c, { read: 0, write: 0, reload: 0, left: 0, mode: 0, ctrl: 0, busy: false, credit: 0, n }))
    this.raw = this.sniffCtrl = this.sniffData = this.turn = 0
    for (const list of [this.enables, this.forces, this.timers]) list.fill(0)
    this.pacedAt.fill(NEVER)
    this.at = NEVER
    this.repace()
    this.update()
  }
  private request(c: Channel) {
    return (c.ctrl >> 17) & 63
  }
  private ready(c: Channel) {
    if (!c.busy || !(c.ctrl & EN)) return false
    const r = this.request(c)
    return r === PERMANENT || (r >= PACING || (r >= WRAPS && r < WRAPS + 12) ? c.credit > 0 : this.bus.requested(r))
  }
  /** A peripheral's request line may have moved. */
  poll() {
    if (this.pumping || this.at !== NEVER || !this.channels.some((c) => c.busy && this.ready(c))) return
    this.at = this.soc.time
    this.soc.reschedule()
  }
  pulse(line: number) {
    for (const c of this.channels) if (c.busy && this.request(c) === line) c.credit++
    this.poll()
  }
  get expiry() {
    return Math.min(this.at, ...this.pacedAt)
  }
  expire() {
    const now = this.soc.time
    this.pacedAt.forEach((at, n) => {
      if (at > now) return
      this.pacedAt[n] = at + this.interval(n)
      this.pulse(PACING + n)
    })
    if (this.at <= now) this.pump()
  }
  private interval(n: number) {
    const x = this.timers[n] >>> 16
    const y = this.timers[n] & 0xffff
    return x && y ? Math.max(1, y / x) / this.soc.systemHz : NEVER
  }
  private repace() {
    let slices = 0
    const used = [false, false, false, false]
    for (const c of this.channels) {
      const r = this.request(c)
      if (!c.busy) continue
      if (r >= WRAPS && r < WRAPS + 12) slices |= 1 << (r - WRAPS)
      if (r >= PACING && r < PERMANENT) used[r - PACING] = true
    }
    this.onPace(slices)
    used.forEach((on, n) => (this.pacedAt[n] = on ? (this.pacedAt[n] === NEVER ? this.soc.time + this.interval(n) : this.pacedAt[n]) : NEVER))
  }
  private pump() {
    this.pumping = true
    this.at = NEVER
    let moved = 0
    for (; moved < BATCH; moved++) {
      const n = this.pick()
      if (n < 0) break
      this.transfer(n)
    }
    this.pumping = false
    if (moved) this.at = this.soc.time + moved / this.soc.systemHz
    this.update()
  }
  private pick() {
    let found = -1
    for (let k = 1; k <= CHANNELS; k++) {
      const n = (this.turn + k) % CHANNELS
      if (!this.ready(this.channels[n])) continue
      if (this.channels[n].ctrl & 2) {
        found = n
        break
      }
      if (found < 0) found = n
    }
    if (found >= 0) this.turn = found
    return found
  }
  private step(address: number, c: Channel, size: number, increment: number, reverse: number, ring: boolean) {
    const by = c.ctrl & increment ? (c.ctrl & reverse ? -size : size) : c.ctrl & reverse ? 2 * size : 0
    const to = (address + by) >>> 0
    const bits = (c.ctrl >> 8) & 15
    return ring && bits ? ((address & ~((1 << bits) - 1)) | (to & ((1 << bits) - 1))) >>> 0 : to
  }
  private transfer(n: number) {
    const c = this.channels[n]
    const size = ([1, 2, 4, 4] as const)[(c.ctrl >> 2) & 3]
    const r = this.request(c)
    if (r !== PERMANENT && c.credit > 0) c.credit--
    const onWrite = (c.ctrl & (1 << 12)) !== 0
    let v: number
    try {
      v = this.bus.dmaRead((c.read & -size) >>> 0, size)
    } catch {
      return this.fail(n, READ_ERROR)
    }
    if (c.ctrl & (1 << 24)) v = swap(v, size)
    if (c.ctrl & SNIFF && this.sniffCtrl & 1 && ((this.sniffCtrl >> 1) & 15) === n) this.sniff(v, size)
    try {
      this.bus.dmaWrite((c.write & -size) >>> 0, v, size)
    } catch {
      return this.fail(n, WRITE_ERROR)
    }
    c.read = this.step(c.read, c, size, 1 << 4, 1 << 5, !onWrite)
    c.write = this.step(c.write, c, size, 1 << 6, 1 << 7, onWrite)
    if (c.mode === ENDLESS || --c.left > 0) return
    this.complete(n)
  }
  private fail(n: number, bit: number) {
    const c = this.channels[n]
    c.ctrl |= bit
    c.busy = false
    this.raw |= 1 << n
    this.repace()
  }
  private complete(n: number) {
    const c = this.channels[n]
    c.busy = false
    c.credit = 0
    if (!(c.ctrl & QUIET)) this.raw |= 1 << n
    const next = (c.ctrl >> 13) & 15
    if (c.mode === TRIGGER_SELF) this.start(n)
    if (next !== n) this.start(next)
    this.repace()
  }
  private start(n: number) {
    const c = this.channels[n]
    if (c.busy || !(c.ctrl & EN)) return
    c.left = c.reload
    c.credit = 0
    if (!c.left) {
      if (!(c.ctrl & QUIET)) this.raw |= 1 << n
      return
    }
    c.busy = true
    this.repace()
    if (this.request(c) === PERMANENT && !this.pumping && this.at === NEVER) this.at = this.soc.time + 1 / this.soc.systemHz
    this.poll()
  }
  private sniff(v: number, size: number) {
    if (this.sniffCtrl & (1 << 9)) v = swap(v, size)
    const kind = (this.sniffCtrl >> 5) & 15
    let d = this.sniffData
    if (kind === 15) d = (d + (size === 4 ? v : size === 2 ? v & 0xffff : v & 255)) | 0
    else if (kind === 14) {
      let p = size === 4 ? v : v & (2 ** (8 * size) - 1)
      for (let k = 16; k; k >>= 1) p ^= p >>> k
      d ^= p & 1
    } else if (kind < 4) {
      const wide = kind < 2
      for (let b = 0; b < size; b++) {
        let byte = (v >>> (8 * (size === 1 || kind & 1 ? b : size - 1 - b))) & 255
        if (kind & 1) byte = reversed(byte) >>> 24
        if (wide) {
          d ^= byte << 24
          for (let k = 0; k < 8; k++) d = d < 0 ? (d << 1) ^ 0x04c11db7 : d << 1
        } else {
          d = (d & 0xffff) ^ (byte << 8)
          for (let k = 0; k < 8; k++) d = (d & 0x8000 ? (d << 1) ^ 0x1021 : d << 1) & 0xffff
        }
      }
    }
    this.sniffData = d | 0
  }
  private update() {
    for (let k = 0; k < 4; k++) this.soc.interrupt(IRQ.DMA + k, ((this.raw & this.enables[k]) | this.forces[k]) !== 0)
    this.soc.reschedule()
  }
  private field(offset: number): "read" | "write" | "count" | "ctrl" {
    return ([["read", "write", "count", "ctrl"], ["ctrl", "read", "write", "count"], ["ctrl", "count", "read", "write"], ["ctrl", "write", "count", "read"]] as const)[offset >> 4][(offset & 15) >> 2]
  }
  read(offset: number) {
    if (offset < 0x400) {
      const c = this.channels[offset >> 6]
      switch (this.field(offset & 63)) {
        case "read": return c.read | 0
        case "write": return c.write | 0
        case "count": return c.left | (c.mode << 28)
        case "ctrl": return c.ctrl | (c.busy ? 1 << 26 : 0) | (c.ctrl & (READ_ERROR | WRITE_ERROR) ? 0x80000000 : 0)
      }
    }
    if (offset < 0x440) {
      const k = (offset >> 4) & 3
      return [this.raw, this.enables[k], this.forces[k], (this.raw & this.enables[k]) | this.forces[k]][(offset & 15) >> 2]
    }
    if (offset < 0x450) return this.timers[(offset & 15) >> 2]
    if (offset === 0x454) return this.sniffCtrl
    if (offset === 0x458) {
      let v = this.sniffData
      if (this.sniffCtrl & 0x400) v = reversed(v)
      return this.sniffCtrl & 0x800 ? ~v : v
    }
    if (offset === 0x468) return CHANNELS
    if (offset >= 0x804 && (offset & 63) === 4) return this.channels[(offset >> 6) & 15].reload
    if (offset >= 0x480 && offset < 0x4d0) return 3
    return offset === 0x4d0 ? 0x3ff : 0
  }
  write(offset: number, v: number) {
    if (offset < 0x400) {
      const n = offset >> 6
      const c = this.channels[n]
      switch (this.field(offset & 63)) {
        case "read": c.read = v >>> 0; break
        case "write": c.write = v >>> 0; break
        case "count":
          c.reload = v & 0xfffffff
          c.mode = v >>> 28
          break
        case "ctrl": c.ctrl = (v & 0x03ffffff) | (c.ctrl & (READ_ERROR | WRITE_ERROR) & ~v); break
      }
      if ((offset & 15) === 12) {
        if (v !== 0) this.start(n)
        else if (c.ctrl & QUIET) this.raw |= 1 << n
      }
      this.repace()
      this.poll()
      return this.update()
    }
    if (offset < 0x440) {
      const k = (offset >> 4) & 3
      const which = (offset & 15) >> 2
      if (which === 1) this.enables[k] = v & 0xffff
      else if (which === 2) this.forces[k] = v & 0xffff
      else this.raw &= ~v
    } else if (offset < 0x450) {
      const k = (offset & 15) >> 2
      this.timers[k] = v
      this.pacedAt[k] = NEVER
      this.repace()
    } else if (offset === 0x450) {
      for (let n = 0; n < CHANNELS; n++) if (v & (1 << n)) this.start(n)
    } else if (offset === 0x454) this.sniffCtrl = v & 0xfff
    else if (offset === 0x458) this.sniffData = v
    else if (offset === 0x464) {
      for (let n = 0; n < CHANNELS; n++)
        if (v & (1 << n)) {
          this.channels[n].busy = false
          this.channels[n].left = 0
          this.channels[n].credit = 0
        }
      this.repace()
    }
    this.update()
  }
}
