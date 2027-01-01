import { AES_MODE, aes, type AesJob, ghash } from "../secure/aes"
import { type Hash, HASHES, MD5 } from "../secure/hash"
import { Pka } from "../secure/pka"
import { IRQ, NEVER, type Peripheral, type Soc } from "../soc"

const BUSY = 1
const TRIGGER = 2
const DONE = 1 << 8
const DONE_CLEAR = 1 << 9
const DONE_SET = 1 << 10
const MASKED = 1 << 11
const LINKED = 1 << 15
const SHA = 0x000, AES = 0x100, TRNG = 0x200, PKA = 0x300, CDET = 0x400, GMAC = 0x500, RIGHTS = 0xf00
const UNITS = [SHA, AES, TRNG, PKA, CDET, GMAC] as const
/** Where each unit's enable bit is in its control register, and the bits of it that are written and read back. */
const ENABLE: Record<number, number> = { [SHA]: 1 << 5, [AES]: 1 << 2, [TRNG]: 1 << 2, [PKA]: 1 << 3, [CDET]: 1, [GMAC]: 1 << 2 }
const SOURCE = 4, TARGET = 8, SHA_ENDIAN = 0x0c, DIGEST = 0x10, DIGEST_HIGH = 0x30, SHA_LINK = 0x50, VECTOR = 0x10, KEY = 0x20, AES_ENDIAN = 0x48, AES_XTS = 0x4c, AES_LINK = 0x50, RANDOM = 8, GMAC_LINK = 4
const PKA_STREAM = 0x40
const KEY_BYTES = [16, 32, 24, 16]
const BLOCK = 16
const CRC32 = 3, CRC16 = 2
const TRNG_WORDS = 8
const TRNG_CLEAR = 1 << 3
const PKA_DONE = 1, PKA_DONE_CLEAR = 2, PKA_BUSY = 4, PKA_BIG = 1 << 12, PKA_CLEAR_STATUS = 1 << 15
/** Bus clocks for 256 random bits, and for one AES round. */
const TRNG_CYCLES = 1024
const ROUND = 1
const MOVE = 4

export interface SecurityHost {
  peek(addr: number): number
  poke(addr: number, value: number): void
  random(): number
  unsupported(what: string): void
}
type Unit = { until: number; done: boolean; rights: number }
const reversed = (b: Uint8Array) => b.slice().reverse()
const mirrored = (v: number, bits: number) => {
  let out = 0
  for (let n = 0; n < bits; n++) if ((v >>> n) & 1) out |= 1 << (bits - 1 - n)
  return out
}

/** SEC_ENG: hashes, AES, random numbers, long arithmetic and GMAC (BL616 reference manual 0.98 §25; Bouffalo SDK, bflb_sec_*.c). */
export class Security implements Peripheral {
  private readonly soc: Soc
  private readonly host: SecurityHost
  private readonly regs = new Int32Array(0x1000 / 4)
  private readonly units = new Map<number, Unit>(UNITS.map((u) => [u, { until: NEVER, done: false, rights: 6 }]))
  private readonly state = new Int32Array(16)
  private readonly vector = new Uint8Array(BLOCK)
  private readonly pka = new Pka()

  constructor(soc: Soc, host: SecurityHost) {
    this.soc = soc
    this.host = host
  }
  reset() {
    this.regs.fill(0)
    this.regs[(SHA + SHA_ENDIAN) >> 2] = 1
    this.regs[(AES + AES_XTS) >> 2] = 1 << 16
    for (const u of UNITS) if (u !== CDET) this.regs[u >> 2] = MASKED
    this.units.forEach((u) => Object.assign(u, { until: NEVER, done: false, rights: 6 }))
    this.state.fill(0)
    this.vector.fill(0)
    this.pka.clear()
    this.interrupts()
  }
  get expiry() {
    let at = NEVER
    for (const u of this.units.values()) if (u.until < at) at = u.until
    return at
  }
  expire() {
    for (const u of this.units.values()) {
      if (u.until > this.soc.time) continue
      u.until = NEVER
      u.done = true
    }
    this.interrupts()
    this.soc.reschedule()
  }
  private interrupts() {
    for (const [n, line] of [[1, IRQ.SEC0], [2, IRQ.SEC1]] as const) {
      let on = false
      this.units.forEach((u, base) => (on ||= base !== CDET && u.done && (u.rights >> n) % 2 === 1 && !(this.regs[base >> 2] & MASKED)))
      this.soc.interrupt(line, on)
    }
  }
  private start(base: number, cycles: number) {
    const u = this.units.get(base)!
    u.until = Math.max(this.soc.time, u.until === NEVER ? 0 : u.until) + cycles / (this.soc.busHz || 1)
    this.soc.reschedule()
  }
  private bytes(addr: number, count: number) {
    return Uint8Array.from({ length: count }, (_, n) => this.host.peek((addr + n) >>> 0))
  }
  private store(addr: number, bytes: ArrayLike<number>) {
    for (let n = 0; n < bytes.length; n++) this.host.poke((addr + n) >>> 0, bytes[n])
  }
  private word(addr: number) {
    return new DataView(this.bytes(addr, 4).buffer).getInt32(0, true)
  }
  private registers(from: number, count: number) {
    return new Uint8Array(this.regs.slice(from >> 2, (from >> 2) + count).buffer)
  }

  /** The digest as the program finds it in memory or in the registers. */
  private digest(hash: Hash) {
    const swaps = hash.little !== ((this.regs[(SHA + SHA_ENDIAN) >> 2] & 1) !== 0)
    const out = new Uint8Array(64)
    const v = new DataView(out.buffer)
    this.state.forEach((w, n) => v.setInt32(4 * n, w, !swaps))
    return out
  }
  private hash() {
    const control = this.regs[SHA >> 2]
    const linked = (control & LINKED) !== 0
    const link = this.regs[(SHA + SHA_LINK) >> 2]
    const how = linked ? this.word(link) : control
    const from = linked ? this.word(link + 4) : this.regs[(SHA + SOURCE) >> 2]
    const kind = (how >> 12) & 3
    const count = how >>> 16
    if (kind >= CRC16) return this.crc(kind, how, link, from, count, linked)
    const hash = kind ? MD5 : HASHES[(how >> 2) & 7]
    if (!(how & (1 << 6))) hash.start.forEach((w, n) => (this.state[n] = w))
    else if (linked) this.resume(hash, link + 8)
    const data = new DataView(this.bytes(from, count * hash.block).buffer)
    for (let n = 0; n < count; n++) hash.compress(this.state, data, n * hash.block)
    const digest = this.digest(hash)
    if (linked) this.store(link + 8, hash.wide ? digest : digest.subarray(0, 32))
    this.publish(digest, hash.wide)
    this.start(SHA, count * (hash.cycles + hash.block / 4))
  }
  private publish(digest: Uint8Array, wide: boolean) {
    const words = new Int32Array(digest.buffer)
    for (let n = 0; n < 8; n++) {
      this.regs[((SHA + DIGEST) >> 2) + n] = words[wide ? 2 * n + 1 : n]
      this.regs[((SHA + DIGEST_HIGH) >> 2) + n] = wide ? words[2 * n] : 0
    }
  }
  private resume(hash: Hash, at: number) {
    const saved = new DataView(this.bytes(at, 64).buffer)
    const swaps = hash.little !== ((this.regs[(SHA + SHA_ENDIAN) >> 2] & 1) !== 0)
    for (let n = 0; n < (hash.wide ? 16 : 8); n++) this.state[n] = saved.getInt32(4 * n, !swaps)
  }
  private crc(kind: number, how: number, link: number, from: number, count: number, linked: boolean) {
    if (!linked) return this.host.unsupported("a CRC by the security engine without a link structure")
    const bits = kind === CRC32 ? 32 : 16
    const top = 2 ** (bits - 1)
    const polynomial = this.word(link + 8)
    const [outInverted, outMirrored, inMirrored] = [1, 2, 4].map((b) => (this.word(link + 12) & b) !== 0)
    const mask = bits === 32 ? -1 : 0xffff
    const shape = (v: number) => {
      const w = outMirrored ? mirrored(v, bits) : v
      return (outInverted ? ~w : w) & mask
    }
    let v = this.word(link + 16) & mask
    if (how & (1 << 6)) v = outMirrored ? mirrored((outInverted ? ~v : v) & mask, bits) : outInverted ? ~v & mask : v
    for (const b of this.bytes(from, 4 * count)) {
      v ^= (inMirrored ? mirrored(b, 8) : b) << (bits - 8)
      for (let n = 0; n < 8; n++) v = (v & top ? (v << 1) ^ polynomial : v << 1) & mask
    }
    const result = shape(v)
    this.store(link + 16, [0, 8, 16, 24].map((s) => (result >>> s) & 255))
    this.start(SHA, count * 32)
  }

  private cipher() {
    const control = this.regs[AES >> 2]
    const linked = (control & LINKED) !== 0
    const link = this.regs[(AES + AES_LINK) >> 2]
    const how = linked ? this.word(link) : control
    const endian = this.regs[(AES + AES_ENDIAN) >> 2]
    const mode = (how >> 12) & 3
    const count = how >>> 16
    if (how & (1 << 7)) return this.host.unsupported("AES with a key from the fuses")
    const field = (inLink: number, register: number, bytes: number) => (linked ? this.bytes(link + inLink, bytes) : this.registers(AES + register, bytes / 4))
    const size = KEY_BYTES[(how >> 3) & 3]
    const plain = (b: Uint8Array, bit: number) => (endian & bit ? b : reversed(b))
    const key = plain(field(7 * 4, KEY, size), 4)
    const tweak = mode !== AES_MODE.XTS || (!linked && size !== 16) ? key : plain(field(16 * 4, KEY + 16, linked ? size : 16), 4)
    if (!(how & (1 << 14))) {
      const v = plain(field(3 * 4, VECTOR, BLOCK), 8)
      this.vector.set(mode === AES_MODE.XTS ? reversed(v) : v)
    }
    const unit = ((linked ? this.word(link + 15 * 4) : this.regs[(AES + AES_XTS) >> 2]) >>> 16) + 1
    const job: AesJob = { mode, decrypt: (how & 32) !== 0, key, tweak, vector: this.vector, counterBytes: endian >>> 30 || 4, unit }
    const from = linked ? this.word(link + 4) : this.regs[(AES + SOURCE) >> 2]
    const to = linked ? this.word(link + 8) : this.regs[(AES + TARGET) >> 2]
    const turned = (data: Uint8Array, bit: number) => {
      if (!(endian & bit)) for (let n = 0; n < data.length; n += BLOCK) data.subarray(n, n + BLOCK).reverse()
      return data
    }
    this.store(to, turned(aes(job, turned(this.bytes(from, count * BLOCK), 2)), 1))
    this.start(AES, count * ((size / 4 + 6) * ROUND + 2 * MOVE) + (mode === AES_MODE.XTS ? 14 : 0))
  }

  private authenticate() {
    const link = this.regs[(GMAC + GMAC_LINK) >> 2]
    const control = this.regs[GMAC >> 2]
    const count = this.word(link) >>> 16
    const plain = (b: Uint8Array, bit: number) => (control & bit ? b : reversed(b))
    const key = plain(this.bytes(link + 8, BLOCK), 1 << 13)
    const hash = plain(this.bytes(link + 24, BLOCK), 1 << 12)
    const data = this.bytes(this.word(link + 4), count * BLOCK)
    if (!(control & (1 << 14))) for (let n = 0; n < data.length; n += BLOCK) data.subarray(n, n + BLOCK).reverse()
    this.store(link + 24, plain(ghash(key, hash, data), 1 << 12))
    this.start(GMAC, count * 16 + MOVE)
  }
  private draw() {
    for (let n = 0; n < TRNG_WORDS; n++) this.regs[((TRNG + RANDOM) >> 2) + n] = this.host.random()
    this.start(TRNG, TRNG_CYCLES)
  }

  read(o: number) {
    const base = o & 0xf00
    const u = this.units.get(base)
    if (o === RIGHTS) return [...this.units.values()].reduce((v, x, n) => v | (((x.rights >> 1) & 3) << (2 * n)), 0)
    if (base === PKA && o >= PKA + PKA_STREAM && o < PKA + 0x80) return this.pka.pull()
    if (!u || o & 255) return this.regs[o >> 2]
    const busy = u.until !== NEVER
    if (base === PKA) return this.regs[o >> 2] | (busy ? PKA_BUSY : 0) | (u.done ? PKA_DONE | DONE : 0) | (this.pka.status << 16)
    if (base === CDET) return this.regs[o >> 2]
    return this.regs[o >> 2] | (busy ? BUSY : 0) | (u.done ? DONE : 0)
  }
  write(o: number, v: number) {
    const base = o & 0xf00
    const u = this.units.get(base)
    if (!u) return void (base !== RIGHTS && (this.regs[o >> 2] = v))
    if ((o & 255) === 0xfc) {
      u.rights = v & 6
      return this.interrupts()
    }
    if (base === PKA && o >= PKA + PKA_STREAM && o < PKA + 0x80) return this.calculate(v)
    if (o & 255) return void (this.regs[o >> 2] = v)
    this.control(base, u, v)
  }
  private control(base: number, u: Unit, v: number) {
    const before = this.regs[base >> 2]
    if (v & DONE_CLEAR || (base === PKA && v & PKA_DONE_CLEAR)) u.done = false
    if (v & DONE_SET) u.done = true
    const commands = BUSY | DONE | DONE_CLEAR | DONE_SET | (base === PKA ? PKA_DONE_CLEAR | PKA_BUSY | PKA_CLEAR_STATUS | (0xffff << 16) : base === TRNG ? TRNG_CLEAR | 16 : 0)
    this.regs[base >> 2] = v & ~commands
    const starts = base !== PKA && base !== CDET && (v & TRIGGER) !== 0 && !(before & TRIGGER) && (v & ENABLE[base]) !== 0 && u.until === NEVER
    if (base !== PKA && base !== CDET) this.regs[base >> 2] &= ~TRIGGER
    if (base === PKA) {
      this.pka.big = (v & PKA_BIG) !== 0
      if (v & PKA_CLEAR_STATUS) this.pka.status = 0
      if (!(v & ENABLE[PKA])) this.pka.clear()
    }
    if (base === TRNG && v & TRNG_CLEAR) this.regs.fill(0, (TRNG + RANDOM) >> 2, ((TRNG + RANDOM) >> 2) + TRNG_WORDS)
    if (starts) {
      if (base === SHA) this.hash()
      else if (base === AES) this.cipher()
      else if (base === TRNG) this.draw()
      else this.authenticate()
    }
    this.interrupts()
  }
  private calculate(v: number) {
    if (!(this.regs[PKA >> 2] & ENABLE[PKA])) return
    const did = this.pka.push(v)
    if (!did) return
    if (did.last) this.start(PKA, did.cycles + MOVE)
  }
}
