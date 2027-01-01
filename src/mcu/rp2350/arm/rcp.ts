import type { Coprocessor } from "../../v8m/support"

const TRUE = 0xa500a500
const FALSE = 0x00c300c3
const INTEGER_XOR = 0x96009600
const WRITES = ["canary check", "bvalid", "btrue", "bfalse", "count set", "count check"] as const
const PAIRS = ["b2valid", "b2and", "b2or", "bxorvalid", "bxortrue", "bxorfalse", "ivalid", "iequal", "salt"] as const
/** For each output bit, from bit 0: six taps that are XORed and three that vote (RP2350 datasheet, table 119). */
const TAPS: readonly (readonly [readonly number[], readonly [number, number, number]])[] = [
  [[11, 3, 4, 19, 10, 14], [1, 2, 9]], [[4, 16, 11, 18, 9, 6], [14, 21, 16]], [[15, 13, 20, 21, 8, 12], [7, 22, 9]], [[23, 12, 7, 16, 14, 5], [17, 3, 15]],
  [[4, 19, 17, 0, 18, 7], [18, 11, 3]], [[7, 5, 2, 18, 11, 1], [18, 14, 7]], [[14, 21, 19, 6, 16, 13], [4, 14, 6]], [[7, 17, 6, 16, 13, 8], [9, 12, 21]],
]
/** The generator's shift registers: lowest bit, width, taps (RP2350 datasheet, 3.6.3.6). */
const REGISTERS = [[20, 4, 0xc], [15, 5, 0x14], [8, 7, 0x60], [0, 8, 0xb4]] as const

const parity = (v: number) => {
  let odd = 0
  for (let k = v; k; k &= k - 1) odd ^= 1
  return odd
}
const isBoolean = (v: number) => v === TRUE || v === FALSE

export interface RcpHost {
  /** Gives a core its salt. */
  seed(core: number, low: number, high: number): boolean
  /** A failed check: both cores get a non-maskable interrupt that stays. */
  fault(what: string): void
  /** The core waits on the coprocessor for good. */
  stall(): void
  delay(cycles: number): void
}

/** One core's redundancy coprocessor, in the Secure state (RP2350 datasheet, 3.6.3). The parity of an operation is odd, as all of the listed ones and the Pico SDK have it. */
export class Rcp implements Coprocessor {
  private readonly host: RcpHost
  private salt: { low: number; high: number } | null = null
  private random = 0
  private count = 0
  faulted = false

  constructor(host: RcpHost) {
    this.host = host
  }
  reset() {
    this.salt = null
    this.random = this.count = 0
    this.faulted = false
  }
  seed(low: number, high: number) {
    if (this.salt) return false
    this.salt = { low: low >>> 0, high: high >>> 0 }
    this.random = high >>> 8
    return true
  }
  private canary(tag: number) {
    const { low, high } = this.salt!
    const mixed = (((low & 255) ^ ((low >>> 24) & tag)) << 8) | ((((low >>> 8) & 255) ^ (high & 255 & ~tag)) << 16) | ((((low >>> 16) & 255) ^ tag) << 24)
    return mixed >>> 0
  }
  private draw() {
    const state = this.random
    const at = (n: number) => (state >>> n) & 1
    let out = 0
    TAPS.forEach(([sum, [a, b, c]], n) => (out |= (sum.reduce((v, t) => v ^ at(t), 0) ^ (at(a) + at(b) + at(c) > 1 ? 1 : 0)) << n))
    let next = 0
    for (const [low, width, taps] of REGISTERS) {
      const part = (state >>> low) & (2 ** width - 1)
      next |= (((part << 1) | (part ? parity(part & taps) : 1)) & (2 ** width - 1)) << low
    }
    this.random = next
    return out
  }
  /** Begins an operation; false when it goes no further. */
  private begin(valid: boolean, what: string, second: boolean, unseeded = false): boolean {
    if (this.faulted) {
      this.host.stall()
      return false
    }
    if (!valid) this.host.fault("an operation it has not")
    else if (!this.salt && !unseeded) this.host.fault(`${what} before its salt was set`)
    else {
      if (!second && this.salt) this.host.delay(this.draw() & 127)
      return true
    }
    return false
  }
  private expect(holds: boolean, what: string) {
    if (!holds) this.host.fault(`the ${what} check failed`)
  }

  cdp(op1: number, crd: number, crn: number, crm: number, op2: number, second: boolean) {
    if (!this.begin(!(op1 | crd | crn | crm) && op2 === 1, "a panic", second)) return true
    this.host.fault("the program called for a panic")
    this.host.stall()
    return true
  }
  write(op1: number, crn: number, crm: number, op2: number, value: number, second: boolean) {
    const v = value >>> 0
    const tagged = op1 === 0 || op1 === 4 || op1 === 5
    const what = WRITES[op1] ?? "an operation"
    if (!this.begin(op1 < 6 && op2 < 2 && (parity(op1) ^ op2) === 1 && (tagged || !(crn | crm)), what, second)) return true
    const tag = (crn << 4) | crm
    if (op1 === 0) this.expect(v === this.canary(tag), "stack canary")
    else if (op1 === 1) this.expect(isBoolean(v), what)
    else if (op1 < 4) this.expect(v === (op1 === 2 ? TRUE : FALSE), what)
    else if (op1 === 4) this.count = tag
    else {
      this.expect(this.count === tag, "sequence count")
      this.count = (this.count + 1) & 255
    }
    return true
  }
  read(op1: number, crn: number, crm: number, op2: number, second: boolean): number {
    const status = op1 === 1
    const valid = op1 < 3 && op2 < 2 && (parity(op1) ^ op2) === 1 && (op1 === 0 || !(crn | crm))
    if (!this.begin(valid, op1 ? "a random byte" : "a stack canary", second || op1 === 2, status)) return 0
    if (status) return this.salt ? TRUE : FALSE
    return op1 === 0 ? this.canary((crn << 4) | crm) : this.draw()
  }
  writePair(op1: number, crm: number, low: number, high: number, second: boolean) {
    const [a, b] = [low >>> 0, high >>> 0]
    const seeds = op1 === 8
    const what = PAIRS[op1] ?? "an operation"
    if (!this.begin(op1 < 9 && (parity(op1) ^ (crm >> 3)) === 1 && (crm & 7) < (seeds ? 2 : 1), what, second, seeds)) return true
    const mixed = (a ^ b) >>> 0
    if (seeds) this.expect(this.host.seed(crm & 1, a, b), "salt")
    else if (op1 === 0) this.expect(isBoolean(a) && isBoolean(b), what)
    else if (op1 === 1) this.expect(a === TRUE && b === TRUE, what)
    else if (op1 === 2) this.expect(isBoolean(a) && isBoolean(b) && (a === TRUE || b === TRUE), what)
    else if (op1 === 3) this.expect(isBoolean(mixed), what)
    else if (op1 < 6) this.expect(mixed === (op1 === 4 ? TRUE : FALSE), what)
    else if (op1 === 6) this.expect(mixed === INTEGER_XOR, what)
    else this.expect(a === b, what)
    return true
  }
  readPair(_op1: number, _crm: number, second: boolean): readonly [number, number] {
    this.begin(false, "an operation", second)
    return [0, 0]
  }
}
