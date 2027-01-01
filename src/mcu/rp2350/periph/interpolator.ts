type Lane = { shift: number; low: number; high: number; signed: boolean; crossInput: boolean; crossResult: boolean; raw: boolean; force: number; blend: boolean; clamp: boolean }

/** One of a core's two interpolators (RP2350 datasheet §3.1.10). */
export class Interpolator {
  private readonly index: number
  private readonly accum = new Int32Array(2)
  private readonly base = new Int32Array(3)
  private readonly ctrl = new Int32Array(2)

  constructor(index: number) {
    this.index = index
  }
  reset() {
    this.accum.fill(0)
    this.base.fill(0)
    this.ctrl.fill(0)
  }
  private lane(n: number): Lane {
    const c = this.ctrl[n]
    return { shift: c & 31, low: (c >> 5) & 31, high: (c >> 10) & 31, signed: (c & (1 << 15)) !== 0, crossInput: (c & (1 << 16)) !== 0, crossResult: (c & (1 << 17)) !== 0, raw: (c & (1 << 18)) !== 0, force: (c >> 19) & 3, blend: n === 0 && this.index === 0 && (c & (1 << 21)) !== 0, clamp: n === 0 && this.index === 1 && (c & (1 << 22)) !== 0 }
  }
  private masked(n: number) {
    const l = this.lane(n)
    const input = this.accum[l.crossInput ? n ^ 1 : n]
    const shifted = l.shift ? (input >>> l.shift) | (input << (32 - l.shift)) : input
    const mask = l.high < l.low ? 0 : (2 ** (l.high + 1) - 2 ** l.low) | 0
    let v = shifted & mask
    if (l.signed && v & (1 << l.high)) v |= l.high === 31 ? 0 : -1 << (l.high + 1)
    const over = ((shifted & ~mask) >>> l.low) !== 0 && (shifted >>> 0) >= 2 ** (l.high + 1)
    return { lane: l, shifted, v, over }
  }
  private results() {
    const [a, b] = [this.masked(0), this.masked(1)]
    const plain = [a, b].map((m, n) => (this.base[n] + (m.lane.raw ? m.shifted : m.v)) | 0)
    const full = (this.base[2] + a.v + b.v) | 0
    if (a.lane.blend) {
      const alpha = b.v & 255
      const [from, to] = b.lane.signed ? [this.base[0], this.base[1]] : [this.base[0] >>> 0, this.base[1] >>> 0]
      return { lanes: [alpha, (from + Math.floor((alpha * (to - from)) / 256)) | 0], full: (this.base[2] + a.v) | 0, over: [a.over, b.over] }
    }
    if (a.lane.clamp) {
      const [v, low, high] = a.lane.signed ? [a.v, this.base[0], this.base[1]] : [a.v >>> 0, this.base[0] >>> 0, this.base[1] >>> 0]
      plain[0] = (v < low ? low : v > high ? high : v) | 0
    }
    return { lanes: plain, full, over: [a.over, b.over] }
  }
  read(offset: number) {
    if (offset < 0x08) return this.accum[offset >> 2]
    if (offset < 0x14) return this.base[(offset - 8) >> 2]
    if (offset < 0x2c) {
      const { lanes, full } = this.results()
      const at = ((offset - 0x14) >> 2) % 3
      const v = at === 2 ? full : lanes[at] | (this.lane(at).force << 28)
      if (offset < 0x20) [0, 1].forEach((n) => (this.accum[n] = lanes[this.lane(n).crossResult ? n ^ 1 : n]))
      return v
    }
    if (offset < 0x34) {
      const n = (offset - 0x2c) >> 2
      const { over } = this.results()
      return this.ctrl[n] | (n === 0 ? (over[0] ? 1 << 23 : 0) | (over[1] ? 1 << 24 : 0) | (over[0] || over[1] ? 1 << 25 : 0) : 0)
    }
    if (offset < 0x3c) return this.masked((offset - 0x34) >> 2).v
    return 0
  }
  write(offset: number, v: number) {
    if (offset < 0x08) this.accum[offset >> 2] = v
    else if (offset < 0x14) this.base[(offset - 8) >> 2] = v
    else if (offset >= 0x2c && offset < 0x34) this.ctrl[(offset - 0x2c) >> 2] = v & (offset === 0x30 ? 0x1fffff : this.index ? 0x5fffff : 0x3fffff)
    else if (offset === 0x34 || offset === 0x38) this.accum[(offset - 0x34) >> 2] += (v << 8) >> 8
    else if (offset === 0x3c) {
      const signed = [this.lane(this.lane(0).blend ? 1 : 0).signed, this.lane(1).signed]
      this.base[0] = signed[0] ? (v << 16) >> 16 : v & 0xffff
      this.base[1] = signed[1] ? v >> 16 : v >>> 16
    }
  }
}
