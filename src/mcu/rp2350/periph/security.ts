import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const BITS = 192
const YIELD = 4
const VALID = 1

/** The true random number generator's registers over a repeatable source (RP2350 datasheet §12.12). */
export class Trng implements Peripheral {
  private readonly soc: Soc
  private readonly random: () => number
  private mask = 15
  private raw = 0
  private config = 0
  private on = false
  private interval = 0xffff
  private debug = 0
  private readonly words = new Int32Array(6)
  private at = NEVER

  constructor(soc: Soc, random: () => number) {
    this.soc = soc
    this.random = random
  }
  reset() {
    this.mask = 15
    this.raw = this.config = this.debug = 0
    this.on = false
    this.interval = 0xffff
    this.words.fill(0)
    this.at = NEVER
    this.update()
  }
  get expiry() {
    return this.at
  }
  private begin() {
    this.at = this.on ? this.soc.time + (BITS * (this.debug & 2 ? 1 : YIELD) * Math.max(1, this.interval >>> 0)) / this.soc.systemHz : NEVER
  }
  expire() {
    this.at = NEVER
    for (let n = 0; n < this.words.length; n++) this.words[n] = this.random()
    this.raw |= VALID
    this.update()
  }
  private update() {
    this.soc.interrupt(IRQ.TRNG, (this.raw & ~this.mask) !== 0)
    this.soc.reschedule()
  }
  peek(offset: number) {
    return offset === 0x128 ? this.words[5] : this.read(offset)
  }
  read(offset: number) {
    if (offset >= 0x114 && offset <= 0x128) {
      const v = this.words[(offset - 0x114) >> 2]
      if (offset === 0x128) {
        this.words.fill(0)
        this.raw &= ~VALID
        this.begin()
        this.update()
      }
      return v
    }
    switch (offset) {
      case 0x100: return this.mask
      case 0x104: return this.raw
      case 0x10c: return this.config
      case 0x110: return this.raw & VALID
      case 0x12c: return this.on ? 1 : 0
      case 0x130: return this.interval
      case 0x138: return this.debug
      case 0x1b8: return this.at === NEVER ? 0 : 1
    }
    return 0
  }
  write(offset: number, v: number) {
    switch (offset) {
      case 0x100: this.mask = v & 15; break
      case 0x108: this.raw &= ~(v & 15); break
      case 0x10c: this.config = v & 3; break
      case 0x12c:
        this.on = (v & 1) !== 0
        if (this.on !== (this.at !== NEVER)) this.begin()
        break
      case 0x130:
        this.interval = v
        if (this.on) this.begin()
        break
      case 0x138: this.debug = v & 14; break
      case 0x140: if (v & 1) this.reset(); break
    }
    this.update()
  }
}

const ROUNDS = 57
const primes = (count: number) => {
  const found: number[] = []
  for (let n = 2; found.length < count; n++) if (found.every((p) => n % p)) found.push(n)
  return found
}
const integerRoot = (n: bigint, k: bigint) => {
  let low = 0n
  let high = 1n << 80n
  while (low < high) {
    const mid = (low + high + 1n) >> 1n
    if (mid ** k <= n) low = mid
    else high = mid - 1n
  }
  return low
}
const fraction = (p: number, k: number) => Number(integerRoot(BigInt(p) << BigInt(32 * k), BigInt(k)) & 0xffffffffn) | 0
const K = Int32Array.from(primes(64), (p) => fraction(p, 3))
const START = Int32Array.from(primes(8), (p) => fraction(p, 2))
const turn = (v: number, by: number) => (v >>> by) | (v << (32 - by))

/** The SHA-256 accelerator (RP2350 datasheet §12.13). */
export class Sha256 implements Peripheral {
  private readonly soc: Soc
  private csr = 0x1200
  private failed = false
  private readonly sum = Int32Array.from(START)
  private readonly block = new Int32Array(16)
  private filled = 0
  private partial = 0
  private bytes = 0
  private readyAt = NEVER

  constructor(soc: Soc) {
    this.soc = soc
  }
  reset() {
    this.csr = 0x1200
    this.failed = false
    this.begin()
  }
  private begin() {
    this.sum.set(START)
    this.filled = this.partial = this.bytes = 0
    this.readyAt = NEVER
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  get request() {
    return this.readyAt === NEVER
  }
  get expiry() {
    return this.readyAt
  }
  expire() {
    this.readyAt = NEVER
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  read(offset: number) {
    if (offset === 0) return this.csr | (this.failed ? 16 : 0) | (this.request && !this.filled && !this.bytes ? 4 : 0) | (this.request ? 2 : 0)
    return offset >= 8 && offset < 0x28 ? this.sum[(offset - 8) >> 2] : 0
  }
  write(offset: number, v: number, size: 1 | 2 | 4 = 4) {
    if (offset === 0) {
      this.csr = v & 0x1300
      if (v & 16) this.failed = false
      if (v & 1) this.begin()
      return
    }
    if (offset !== 4) return
    if (!this.request) {
      this.failed = true
      return
    }
    const part = size === 4 ? v : v & (2 ** (8 * size) - 1)
    this.partial |= part << (8 * this.bytes)
    this.bytes += size
    if (this.bytes < 4) return
    const w = this.partial
    this.partial = this.bytes = 0
    this.block[this.filled++] = this.csr & 0x1000 ? ((w & 255) << 24) | ((w & 0xff00) << 8) | ((w >>> 8) & 0xff00) | (w >>> 24) : w
    if (this.filled < 16) return
    this.filled = 0
    this.digest()
    this.readyAt = this.soc.time + ROUNDS / this.soc.systemHz
    this.soc.requestChanged()
    this.soc.reschedule()
  }
  private digest() {
    const w = new Int32Array(64)
    w.set(this.block)
    for (let n = 16; n < 64; n++) {
      const a = w[n - 15]
      const b = w[n - 2]
      w[n] = w[n - 16] + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + w[n - 7] + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10))
    }
    let [a, b, c, d, e, f, g, h] = this.sum
    for (let n = 0; n < 64; n++) {
      const t = (h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K[n] + w[n]) | 0
      const u = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + t) | 0
      d = c
      c = b
      b = a
      a = (t + u) | 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((v, n) => (this.sum[n] += v))
  }
}
