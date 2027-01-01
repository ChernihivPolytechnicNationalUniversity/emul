const SECTOR = 0x1000
const PAGE = 256
const NAMES = { block32: 0x8000, block64: 0x10000, sector: SECTOR } as const
const BUSY = 1
const LATCH = 2
const PROTECTION = 0x7c
const QUAD = 2
const LOCKS = 0x38
const COMPLEMENT = 0x40
const SUSPENDED = 0x80
const PROTECTED = 1 << 7
const SECURITY_PAGES = 3
const SECURITY_BYTES = 1024
const REGISTER_WRITE = 5e-3
const WAKE = 20e-6
const RESET = 30e-6

export type NorTimes = { sector: number; block32: number; block64: number; page: number; chip: number }
type Erase = keyof typeof NAMES

/** The 4 MB serial NOR flash inside the BL616C50, by the commands of a GD25LQ32 (GigaDevice datasheet; JEDEC C8 60 16). */
export class Nor {
  readonly data: Uint8Array
  readonly jedec = [0xc8, 0x60, 0x16] as const
  readonly unique = Uint8Array.from({ length: 16 }, (_, n) => (n * 37 + 0x42) & 255)
  readonly times: NorTimes = { sector: 90e-3, block32: 0.3, block64: 0.45, page: 0.7e-3, chip: 20 }
  readonly security = new Uint8Array(SECURITY_PAGES * SECURITY_BYTES).fill(0xff)
  private readonly status = [0, QUAD]
  private readonly kept = [0, QUAD]
  private latch = false
  private volatile = false
  private resetting = false
  private readonly now: () => number
  private until = 0
  private paused = 0
  asleep = false
  /** What the array holds from one address up to another, or whether it answers, has changed. */
  onChange: (from: number, to: number) => void = () => {}

  constructor(data: Uint8Array, now: () => number) {
    this.data = data
    this.now = now
  }
  /** Back to what the chip is when its power comes on. */
  power() {
    this.status.splice(0, 2, ...this.kept)
    this.latch = this.volatile = this.resetting = false
    this.until = this.paused = 0
    if (!this.asleep) return
    this.asleep = false
    this.onChange(0, 0)
  }
  /** Seconds the operation in progress still takes. */
  get remaining() {
    return Math.max(0, this.until - this.now())
  }
  get busy() {
    return this.now() < this.until
  }
  /** Whoever waited for the operation in progress has waited long enough. */
  settle() {
    this.until = 0
  }
  private work(seconds: number) {
    this.until = this.now() + seconds
    this.latch = false
    return seconds
  }
  private get first() {
    return (this.busy ? BUSY : 0) | (this.latch ? LATCH : 0) | this.status[0]
  }
  /** The addresses the block protection bits keep from being changed. */
  get locked(): [from: number, to: number] {
    const { length } = this.data
    const size = this.status[0] & 0x1c
    const v = size >> 2
    const [lower, sectors] = [this.status[0] & 0x20, this.status[0] & 0x40]
    const share = v === 0 ? 0 : v === 7 ? length : sectors ? SECTOR * 2 ** Math.min(3, v - 1) : length / 2 ** (7 - v)
    const inside: [number, number] = lower ? [0, share] : [length - share, length]
    if (!(this.status[1] & COMPLEMENT)) return inside
    return share === 0 ? [0, length] : share === length ? [0, 0] : lower ? [share, length] : [0, length - share]
  }
  private open(from: number, count: number) {
    const [a, b] = this.locked
    return a >= b || from + count <= a || from >= b
  }
  enable() {
    this.latch = true
  }
  /** Erases a sector or a block; the time it takes, 0 when it is refused. */
  erase(kind: Erase, at: number) {
    const size = NAMES[kind]
    const from = (at & -size) >>> 0
    if (!this.latch || this.busy || from >= this.data.length || !this.open(from, size)) return this.refuse()
    this.data.fill(0xff, from, from + size)
    this.onChange(from, from + size)
    return this.work(this.times[kind])
  }
  eraseAll() {
    if (!this.latch || this.busy || this.locked[0] < this.locked[1]) return this.refuse()
    this.data.fill(0xff)
    this.onChange(0, this.data.length)
    return this.work(this.times.chip)
  }
  private refuse() {
    this.latch = false
    return 0
  }
  /** Programs into one page, back to its start past its end. */
  program(at: number, bytes: ArrayLike<number>) {
    const page = (at & -PAGE) >>> 0
    if (!this.latch || this.busy || !bytes.length || page >= this.data.length || !this.open(page, PAGE)) return this.refuse()
    for (let n = 0; n < bytes.length; n++) this.data[page + ((at + n) & (PAGE - 1))] &= bytes[n]
    this.onChange(page, page + PAGE)
    return this.work(this.times.page)
  }
  private secret(at: number) {
    const index = ((at >> 12) & 15) - 1
    return index >= 0 && index < SECURITY_PAGES ? index : -1
  }
  private keep(which: number, v: number) {
    if (which === 0) this.status[0] = v & (PROTECTION | PROTECTED)
    else this.status[1] = (v & (COMPLEMENT | QUAD | 1)) | ((this.status[1] | v) & LOCKS) | (this.status[1] & SUSPENDED)
    if (!this.volatile) this.kept[which] = this.status[which] & ~SUSPENDED
  }
  private writeStatus(first: number, bytes: ArrayLike<number>) {
    if (!this.latch && !this.volatile) return
    for (let n = 0; n < bytes.length && first + n < 2; n++) this.keep(first + n, bytes[n])
    if (!this.volatile) this.work(REGISTER_WRITE)
    this.volatile = false
  }
  /** Carries out one command; what it answers with when it is a reading one. */
  command(code: number, at: number, written: ArrayLike<number>, wanted: number): Uint8Array {
    const answer = new Uint8Array(wanted).fill(0xff)
    const cycle = (of: ArrayLike<number>) => answer.forEach((_, n) => (answer[n] = of[n % of.length]))
    if (this.asleep && code !== 0xab) return answer
    if (code !== 0x99) this.resetting = false
    if (this.busy && ![0x05, 0x35, 0x66, 0x99, 0x75].includes(code)) return answer
    switch (code) {
      case 0x06: this.enable(); break
      case 0x04: this.latch = false; break
      case 0x50: this.volatile = true; break
      case 0x05: cycle([this.first]); break
      case 0x35: cycle([this.status[1]]); break
      case 0x01: this.writeStatus(0, written); break
      case 0x31: this.writeStatus(1, written); break
      case 0x9f: cycle(this.jedec); break
      case 0x90: case 0x92: case 0x94: cycle(at & 1 ? [this.jedec[2] - 1, this.jedec[0]] : [this.jedec[0], this.jedec[2] - 1]); break
      case 0xab: {
        cycle([this.jedec[2] - 1])
        if (!this.asleep) break
        this.asleep = false
        this.until = this.now() + WAKE
        this.onChange(0, 0)
        break
      }
      case 0xb9:
        this.asleep = true
        this.onChange(0, 0)
        break
      case 0x4b: cycle(this.unique); break
      case 0x03: case 0x0b: case 0x3b: case 0xbb: case 0x6b: case 0xeb: case 0xe7:
        answer.forEach((_, n) => (answer[n] = this.data[(at + n) % this.data.length]))
        break
      case 0x02: case 0x32: this.program(at, written); break
      case 0x20: this.erase("sector", at); break
      case 0x52: this.erase("block32", at); break
      case 0xd8: this.erase("block64", at); break
      case 0x60: case 0xc7: this.eraseAll(); break
      case 0x75:
        if (!this.busy) break
        this.paused = this.until - this.now()
        this.until = 0
        this.status[1] |= SUSPENDED
        break
      case 0x7a:
        if (!this.paused) break
        this.until = this.now() + this.paused
        this.paused = 0
        this.status[1] &= ~SUSPENDED
        break
      case 0x48: case 0x42: case 0x44: this.secretly(code, at, written, answer); break
      case 0x66: this.resetting = true; break
      case 0x99:
        if (!this.resetting) break
        this.power()
        this.until = this.now() + RESET
        break
    }
    return answer
  }
  private secretly(code: number, at: number, written: ArrayLike<number>, answer: Uint8Array) {
    const index = this.secret(at)
    if (index < 0) return
    const base = index * SECURITY_BYTES
    if (code === 0x48) return answer.forEach((_, n) => (answer[n] = this.security[base + ((at + n) & (SECURITY_BYTES - 1))]))
    if (!this.latch || this.status[1] & (8 << index)) return void this.refuse()
    if (code === 0x44) {
      this.security.fill(0xff, base, base + SECURITY_BYTES)
      return void this.work(this.times.sector)
    }
    for (let n = 0; n < written.length; n++) this.security[base + ((at + n) & (SECURITY_BYTES - 1))] &= written[n]
    this.work(this.times.page)
  }
}
