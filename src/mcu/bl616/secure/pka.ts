/** Register sizes in bits by their code, and the operations (Bouffalo SDK, bflb_sec_pka.h and bl702_sec_eng.h). */
const SIZES = [0, 8, 16, 32, 64, 96, 128, 192, 256, 384, 512].map((bytes) => 8 * bytes)
const OP = {
  LMOD2N: 0x11, LDIV2N: 0x12, LMUL2N: 0x13, LDIV: 0x14, LSQR: 0x15, LMUL: 0x16, LSUB: 0x17, LADD: 0x18, LCMP: 0x19,
  MDIV2: 0x21, MINV: 0x22, MEXP: 0x23, MSQR: 0x24, MMUL: 0x25, MREM: 0x26, MSUB: 0x27, MADD: 0x28,
  RESIZE: 0x31, MOVE: 0x32, NEGATE: 0x33, IMMEDIATE: 0x34, CLEAR: 0x35, READ: 0x38, LOAD: 0x37, READ_NOW: 0x36, LOAD_NOW: 0x39,
} as const
const PRIME_FAIL = 1
const UNKNOWN = 2
const OVERFLOW = 4
const DIVISION = 0x40
const CARRY = 0x100
const FAILED = 0x8000

export type PkaOutcome = { cycles: number; last: boolean }
/** Montgomery's radix goes by the words the modulus itself takes, not by its register: P-384 sits in 64 bytes. */
const radixOf = (modulus: bigint) => 32n * BigInt(Math.ceil(modulus.toString(2).length / 32))
const words = (bits: number) => Math.ceil(bits / 32)
const bitsOf = (type: number) => SIZES[type] ?? 0
const modulo = (v: bigint, m: bigint) => ((v % m) + m) % m
export function inverse(v: bigint, m: bigint): bigint | null {
  let [a, b, x, y] = [modulo(v, m), m, 1n, 0n]
  while (a > 1n) {
    if (!b) return null
    const q = a / b
    ;[a, b, x, y] = [b, a % b, y, x - q * y]
  }
  return a === 1n || m === 1n ? modulo(x, m) : null
}

/** The public key accelerator, whose modular products, powers and inverses are Montgomery's: a file of long numbers and the operations on them, each asked for by two or more words. */
export class Pka {
  private readonly file = new Map<number, bigint>()
  private header: number | null = null
  private wanted = 0
  private gathered: number[] = []
  private answer: number[] = []
  big = false
  status = 0

  clear() {
    this.file.clear()
    this.forget()
  }
  forget() {
    this.header = null
    this.gathered = []
    this.answer = []
    this.status = 0
  }
  private get(type: number, index: number) {
    return this.file.get((type << 8) | index) ?? 0n
  }
  private set(type: number, index: number, v: bigint) {
    const bits = bitsOf(type)
    const kept = BigInt.asUintN(bits, v)
    if (v > kept) this.status |= OVERFLOW
    this.file.set((type << 8) | index, kept)
  }
  /** Takes the next word of a command; what it did once it is whole. */
  push(v: number): PkaOutcome | null {
    if (this.header === null) {
      this.header = v
      this.gathered = []
      const op = (v >> 24) & 127
      this.wanted = op === OP.LOAD || op === OP.LOAD_NOW ? Math.max(1, Math.min(v & 0xfff, words(bitsOf((v >> 20) & 15)))) : 1
      return null
    }
    this.gathered.push(v)
    if (this.gathered.length < this.wanted) return null
    const header = this.header
    this.header = null
    return { cycles: this.run(header, this.gathered), last: header < 0 }
  }
  pull() {
    return this.answer.shift() ?? 0
  }
  private swap(v: number) {
    return this.big ? ((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >> 8) & 0xff00) | (v >>> 24) : v
  }
  private number(list: readonly number[]) {
    const ordered = this.big ? list : [...list].reverse()
    return ordered.reduce((v, w) => (v << 32n) | BigInt(this.swap(w) >>> 0), 0n)
  }
  private run(header: number, operands: readonly number[]): number {
    const op = (header >> 24) & 127
    const [type, index] = [(header >> 20) & 15, (header >> 12) & 255]
    const [type0, index0] = [(header >> 8) & 15, header & 255]
    const w = operands[0]
    const a = () => this.get(type0, index0)
    const b = () => this.get((w >> 20) & 15, (w >> 12) & 255)
    const m = () => this.get((w >> 8) & 15, w & 255)
    const size = words(bitsOf(type0))
    const to = (v: bigint) => this.set(type, index, v)
    const within = (of: (modulus: bigint) => bigint | null) => {
      const modulus = m()
      if (!modulus) return void (this.status |= DIVISION | FAILED)
      const v = of(modulus)
      if (v === null) this.status |= PRIME_FAIL | FAILED
      else to(modulo(v, modulus))
    }
    const unmount = (v: bigint, modulus: bigint) => {
      const r = inverse(1n << radixOf(modulus), modulus)
      return r === null ? null : modulo(v * r, modulus)
    }
    this.status &= ~CARRY
    switch (op) {
      case OP.LMOD2N: to(BigInt.asUintN(w & 0x7fff, a())); return size
      case OP.LDIV2N: to(a() >> BigInt(w & 0x7fff)); return size
      case OP.LMUL2N: to(a() << BigInt(w & 0x7fff)); return size
      case OP.LDIV:
        if (m()) to(a() / m())
        else this.status |= DIVISION | FAILED
        return size * size * 4
      case OP.LSQR: to(a() * a()); return size * size
      case OP.LMUL: to(a() * b()); return size * words(bitsOf((w >> 20) & 15))
      case OP.LADD: to(a() + b()); return size
      case OP.LSUB: case OP.LCMP: {
        const [x, y] = [a(), b()]
        if (op === OP.LSUB) this.file.set((type << 8) | index, BigInt.asUintN(bitsOf(type), x - y))
        if (x < y) this.status |= CARRY
        return size
      }
      case OP.MDIV2: within((n) => (a() & 1n ? (a() + n) >> 1n : a() >> 1n)); return size
      case OP.MINV:
        within((n) => {
          const v = inverse(a(), n)
          return v === null ? null : v << (2n * radixOf(n))
        })
        return size * size * 32
      case OP.MMUL: within((n) => unmount(a() * b(), n)); return 2 * size * size
      case OP.MSQR: within((n) => unmount(a() * a(), n)); return 2 * size * size
      case OP.MEXP: {
        const e = b()
        within((n) => {
          let v: bigint | null = modulo(1n << radixOf(n), n)
          for (let bit = e.toString(2).length - 1; bit >= 0 && v !== null; bit--) {
            v = unmount(v * v, n)
            if (v !== null && (e >> BigInt(bit)) & 1n) v = unmount(v * a(), n)
          }
          return v
        })
        return 3 * e.toString(2).length * size * size
      }
      case OP.MREM: within((n) => a() % n); return size * size
      case OP.MSUB: within(() => a() - b()); return 2 * size
      case OP.MADD: within(() => a() + b()); return 2 * size
      case OP.RESIZE: case OP.MOVE: to(a()); return size
      case OP.NEGATE: this.file.set((type << 8) | index, BigInt.asUintN(bitsOf(type), -a())); return size
      case OP.IMMEDIATE: to(BigInt(w >>> 0)); return 1
      case OP.CLEAR: to(0n); return words(bitsOf(type))
      case OP.LOAD: case OP.LOAD_NOW: to(this.number(operands)); return operands.length
      case OP.READ: case OP.READ_NOW: {
        const count = header & 0xfff
        const v = this.get(type, index)
        const all = Array.from({ length: count }, (_, n) => Number((v >> BigInt(32 * n)) & 0xffffffffn) | 0)
        this.answer = (this.big ? all.reverse() : all).map((x) => this.swap(x))
        return count
      }
    }
    this.status |= UNKNOWN | FAILED
    return 1
  }
}
