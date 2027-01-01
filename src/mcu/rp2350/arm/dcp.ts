import type { Coprocessor } from "../../v8m/support"

const SIGN = 8
const ZERO = 4
const INFINITE = 2
const NAN = 1
const BIAS = 1023
const SINGLE_BIAS = 127
const ALL_ONES = 0x7ff
const INTEGER_BIT = 52
/** 2^52 + 2^32, which puts an integer's 32 bits at the bottom of a double's mantissa. */
const OFFSET_HIGH = 0x100001
const NOT_A_NUMBER = 0x7ff80000
const SINGLE_NOT_A_NUMBER = 0x7fc00000
const WORD = 2 ** 32

type Unpacked = { high: number; low: number; exponent: number; flags: number }
type Result = "sum" | "difference" | "product" | "quotient" | "root" | "general"
const RESULTS: readonly (Result | undefined)[] = ["sum", "difference", "product", "quotient", "root", "general"]
const empty = (): Unpacked => ({ high: 0, low: 0, exponent: 0, flags: 0 })

function shiftRight(v: Unpacked, by: number): [number, number] {
  if (by === 0) return [v.high, v.low]
  if (by < 32) return [v.high >>> by, ((v.low >>> by) | (v.high << (32 - by))) >>> 0]
  return [0, by < 64 ? v.high >>> (by - 32) : 0]
}
/** A right shift that keeps in bit 0 whether anything was lost. */
function shiftSticky(v: Unpacked, by: number): [number, number] {
  const [high, low] = shiftRight(v, by)
  const lost = by === 0 ? false : by < 32 ? v.low << (32 - by) !== 0 : v.low !== 0 || (by > 32 && v.high << (64 - by) !== 0)
  return [high, lost ? (low | 1) >>> 0 : low]
}

/** One instance of the double-precision coprocessor: two unpacked numbers and a status (RP2350 datasheet, 3.6.2; operation codes from the Pico SDK's dcp_instr.inc.S). */
export class Dcp implements Coprocessor {
  private readonly x = empty()
  private readonly y = empty()
  /** How X stands to Y in size: 1 above, 0 equal, -1 below. */
  private order = 0
  private shift = 0
  private engaged = false

  reset() {
    Object.assign(this.x, empty())
    Object.assign(this.y, empty())
    this.order = this.shift = 0
    this.engaged = false
  }

  cdp(op1: number, _crd: number, _crn: number, crm: number, op2: number) {
    switch ((op1 << 8) | (crm << 4) | op2) {
      case 0x000:
        this.reset()
        return true
      case 0x010: this.compare(); break
      case 0x110: this.add(false); break
      case 0x111: this.add(true); break
      case 0x210: this.halveExponent(); break
      case 0x820: this.normalise(); break
      case 0x821: this.round(39); break
      case 0x801: this.round(10); break
      case 0x802: this.toInteger(false); break
      case 0x803: this.toInteger(true); break
      default: return false
    }
    this.engaged = true
    return true
  }
  write() {
    return false
  }
  writePair(op1: number, crm: number, low: number, high: number) {
    const { x, y } = this
    if (crm > 2 || !this.load(op1, crm, low, high)) return false
    if (!(op1 === 0 && crm === 2)) this.engaged = true
    x.high >>>= 0
    x.low >>>= 0
    y.high >>>= 0
    y.low >>>= 0
    return true
  }
  private load(op1: number, crm: number, low: number, high: number): boolean {
    const { x, y } = this
    switch ((op1 << 4) | crm) {
      case 0x00: case 0x01: {
        const to = crm ? y : x
        to.high = high
        to.low = low
        return true
      }
      case 0x02: this.restore(low, high); return true
      case 0x10: this.unpackDouble(x, low, high); return true
      case 0x11: this.unpackDouble(y, low, high); return true
      case 0x12:
        this.unpackSingle(x, low)
        this.unpackSingle(y, high)
        return true
      case 0x20:
        x.high = 0
        x.low = low | high ? 1 : 0
        return true
      case 0x30: this.combine(high, low | (x.low & 1), x.exponent + y.exponent - BIAS + 2); return true
      case 0x40: this.combine(high, low, x.exponent - y.exponent + BIAS + 5); return true
      case 0x50: case 0xc0:
        x.high = high
        x.low = low
        x.exponent += op1 === 5 ? 2 : 1
        return true
      case 0x60: this.offsetBy(low >>> 0); return true
      case 0x70: this.offsetBy(low | 0); return true
      case 0x80:
        this.unpackDouble(x, low, high)
        this.setOffset(y)
        return true
      case 0x92:
        this.unpackSingle(x, low)
        this.setOffset(y)
        return true
      case 0xa0: this.combine(high, low, x.exponent + y.exponent - BIAS + 2); return true
      case 0xb0: this.combine(high, low, x.exponent - y.exponent + BIAS + 1); return true
    }
    return false
  }
  read(op1: number, crn: number, crm: number, op2: number, second: boolean): number | undefined {
    if (op1 || crn) return undefined
    const v = crm === 0 && op2 === 0 ? this.x.flags << 28 : crm === 0 && op2 === 1 ? this.comparison() : crm === 2 ? this.single(RESULTS[op2]) : crm === 3 && op2 < 2 ? this.integer(op2 === 0) : undefined
    if (v !== undefined && !second) this.engaged = false
    return v === undefined ? v : v >>> 0
  }
  readPair(op1: number, crm: number, second: boolean): readonly [number, number] | undefined {
    const { x, y } = this
    let pair: readonly [number, number] | undefined
    let ends = false
    if (crm === 4 || crm === 5) {
      const [high, low] = shiftRight(crm === 4 ? x : y, op1)
      pair = [low, high]
    } else if (crm === 0 && op1 & 1) {
      const result = RESULTS[op1 >> 1]
      pair = result && this.double(result)
      ends = true
    } else if (crm === 1) {
      if (op1 === 1) pair = [x.high, y.high]
      else if (op1 === 2) pair = [this.reciprocal(), ((y.high << 1) | (y.low >>> 31)) >>> 0]
      else if (op1 === 4) pair = [this.rootReciprocal(), x.high]
    } else if (op1 === 0 && crm >= 8 && crm <= 10) {
      pair = crm === 8 ? [x.low, x.high] : crm === 9 ? [y.low, y.high] : this.saved()
      if (crm === 9 && !second) this.engaged = false
      return pair
    }
    if (pair && !second) this.engaged = !ends
    return pair
  }

  private unpackDouble(to: Unpacked, low: number, high: number) {
    const exponent = (high >>> 20) & ALL_ONES
    const fraction = (high & 0xfffff) | low
    to.high = 0x40000000 | ((high & 0xfffff) << 10) | (low >>> 22)
    to.low = low << 10
    to.exponent = exponent
    to.flags = (high < 0 || high >= 0x80000000 ? SIGN : 0) | (exponent === 0 ? ZERO : exponent < ALL_ONES ? 0 : fraction ? NAN : INFINITE)
  }
  private unpackSingle(to: Unpacked, v: number) {
    const exponent = (v >>> 23) & 255
    to.high = 0x40000000 | ((v & 0x7fffff) << 7)
    to.low = 0
    to.exponent = exponent - SINGLE_BIAS + BIAS
    to.flags = (v >>> 31 ? SIGN : 0) | (exponent === 0 ? ZERO : exponent < 255 ? 0 : v & 0x7fffff ? NAN : INFINITE)
  }
  private setOffset(to: Unpacked) {
    to.high = 0x40000000 | (1 << 10)
    to.low = 0
    to.exponent = BIAS + INTEGER_BIT
    to.flags = 0
  }
  private offsetBy(v: number) {
    const { x } = this
    this.setOffset(this.y)
    const low = ((v % WORD) + WORD) % WORD
    const high = OFFSET_HIGH + Math.floor(v / WORD)
    x.high = (high << 10) | (low >>> 22)
    x.low = low << 10
    x.exponent = BIAS + INTEGER_BIT
    x.flags = 0
  }
  private combine(high: number, low: number, exponent: number) {
    const { x, y } = this
    x.high = high
    x.low = low
    x.exponent = exponent
    x.flags = (x.flags & ~SIGN) | ((x.flags ^ y.flags) & SIGN)
  }
  private compare() {
    const { x, y } = this
    const size = (v: Unpacked) => (v.flags & ZERO ? -Infinity : v.exponent)
    const by = size(x) !== size(y) ? size(x) - size(y) : x.flags & ZERO ? 0 : x.high - y.high || x.low - y.low
    this.order = Math.sign(by)
    this.shift = Math.min(63, Math.abs(x.exponent - y.exponent))
  }
  private add(subtract: boolean) {
    const { x, y } = this
    const [large, small] = this.order >= 0 ? [x, y] : [y, x]
    const differ = ((x.flags ^ y.flags) & SIGN) !== 0
    const opposite = differ !== subtract
    const [high, low] = small.flags & ZERO ? [0, 0] : shiftSticky(small, this.shift)
    const mine = large.flags & ZERO ? { high: 0, low: 0 } : large
    const sum = opposite ? mine.low - low : mine.low + low
    const carry = Math.floor(sum / WORD)
    const top = opposite ? mine.high - high + carry : mine.high + high + carry
    x.exponent = large.exponent
    x.low = sum >>> 0
    x.high = top >>> 0
  }
  private halveExponent() {
    const { x } = this
    const power = x.exponent - BIAS
    if (power & 1) {
      x.high = ((x.high << 1) | (x.low >>> 31)) >>> 0
      x.low = (x.low << 1) >>> 0
    }
    x.exponent = Math.floor(power / 2) + BIAS
  }
  private normalise() {
    const { x } = this
    if (!(x.high | x.low)) {
      x.exponent = 0
      return
    }
    const zeros = x.high ? Math.clz32(x.high) : 32 + Math.clz32(x.low)
    const up = zeros - 1
    if (up < 0) [x.high, x.low] = shiftSticky(x, 1)
    else if (up >= 32) {
      x.high = (x.low << (up - 32)) >>> 0
      x.low = 0
    } else if (up) {
      x.high = ((x.high << up) | (x.low >>> (32 - up))) >>> 0
      x.low = (x.low << up) >>> 0
    }
    x.exponent -= up
  }
  /** Normalises, then rounds to nearest, ties to even, with `spare` bits below the last one kept. */
  private round(spare: 10 | 39) {
    this.normalise()
    const { x } = this
    if (spare === 10) {
      const rest = x.low & 1023
      const up = rest > 512 || (rest === 512 && (x.low & 1024) !== 0)
      const low = x.low - rest + (up ? 1024 : 0)
      x.low = low >>> 0
      x.high += low >= WORD ? 1 : 0
    } else {
      const rest = x.high & 127
      const up = rest > 64 || (rest === 64 && (x.low !== 0 || (x.high & 128) !== 0))
      x.high = x.high - rest + (up ? 128 : 0)
      x.low = 0
    }
    if (x.high < 0x80000000) return
    x.high >>>= 1
    x.exponent++
  }
  /** Turns the sum of a number and 2^52 + 2^32 into that sum as an integer, the number truncated or rounded. */
  private toInteger(nearest: boolean) {
    const { x } = this
    const rest = x.low & 1023
    const [high, low] = shiftRight(x, 10)
    const up = nearest ? rest > 512 || (rest === 512 && (low & 1) !== 0) : rest !== 0 && (x.flags & SIGN) !== 0
    const next = low + (up ? 1 : 0)
    x.low = next >>> 0
    x.high = high + (next >= WORD ? 1 : 0)
  }
  private integer(signed: boolean): number {
    const { x, order } = this
    if (x.flags & NAN) return 0
    const negative = (x.flags & SIGN) !== 0
    const least = signed ? -(2 ** 31) : 0
    const most = signed ? 2 ** 31 - 1 : WORD - 1
    const v = order > 0 ? (negative ? -Infinity : Infinity) : (x.high - OFFSET_HIGH) * WORD + x.low
    return Math.min(most, Math.max(least, v))
  }
  private comparison() {
    const { x, y } = this
    const [signX, signY] = [x.flags & SIGN, y.flags & SIGN]
    const unordered = ((x.flags | y.flags) & NAN) !== 0
    const equal = !unordered && ((x.flags & y.flags & ZERO) !== 0 || (this.order === 0 && signX === signY))
    const above = signX !== signY ? signX === 0 : signX ? this.order < 0 : this.order > 0
    return (this.engaged ? 1 << 31 : 0) | (equal ? 1 << 30 : 0) | (!unordered && (equal || above) ? 1 << 29 : 0) | (unordered ? 1 << 28 : 0)
  }
  /** What kind of number the result is, and its sign. */
  private outcome(kind: Result): { special: "nan" | "infinite" | "zero" | null; negative: boolean } {
    const { x, y } = this
    const either = x.flags | y.flags
    const zero = (x.high | x.low) === 0
    const negative = (x.flags & SIGN) !== 0
    if (kind === "sum" || kind === "difference") {
      const other = ((y.flags & SIGN) !== 0) !== (kind === "difference")
      if (either & NAN || (x.flags & y.flags & INFINITE && other !== negative)) return { special: "nan", negative: false }
      if (either & INFINITE) return { special: "infinite", negative: x.flags & INFINITE ? negative : other }
      if (zero) return { special: "zero", negative: negative && other }
      return { special: null, negative: this.order >= 0 ? negative : other }
    }
    if (kind === "product" || kind === "quotient") {
      const [none, all] = kind === "product" ? [ZERO, INFINITE] : [INFINITE, ZERO]
      const invalid = kind === "product" ? (x.flags & INFINITE && y.flags & ZERO) || (x.flags & ZERO && y.flags & INFINITE) : x.flags & y.flags & (ZERO | INFINITE)
      if (either & NAN || invalid) return { special: "nan", negative: false }
      if (x.flags & INFINITE || y.flags & all) return { special: "infinite", negative }
      return { special: x.flags & ZERO || y.flags & none ? "zero" : null, negative }
    }
    if (x.flags & NAN || (kind === "root" && negative && !(x.flags & ZERO))) return { special: "nan", negative: false }
    return { special: x.flags & INFINITE ? "infinite" : x.flags & ZERO ? "zero" : null, negative }
  }
  private double(kind: Result): readonly [number, number] {
    const { x } = this
    const { special, negative } = this.outcome(kind)
    const sign = negative ? 0x80000000 : 0
    if (special === "nan") return [0, NOT_A_NUMBER]
    if (special === "infinite" || (!special && x.exponent >= ALL_ONES)) return [0, (sign | (ALL_ONES << 20)) >>> 0]
    if (special || x.exponent <= 0) return [0, sign]
    return [((x.low >>> 10) | (x.high << 22)) >>> 0, (sign | (x.exponent << 20) | ((x.high >>> 10) & 0xfffff)) >>> 0]
  }
  private single(kind: Result | undefined): number | undefined {
    if (!kind) return undefined
    const { x } = this
    const { special, negative } = this.outcome(kind)
    const sign = negative ? 0x80000000 : 0
    const exponent = x.exponent - BIAS + SINGLE_BIAS
    if (special === "nan") return SINGLE_NOT_A_NUMBER
    if (special === "infinite" || (!special && exponent >= 255)) return sign | (255 << 23)
    if (special || exponent <= 0) return sign
    return sign | (exponent << 23) | ((x.high >>> 7) & 0x7fffff)
  }
  /** About 2^31 over Y's mantissa, from its top 8 bits. */
  private reciprocal() {
    return Math.floor(2 ** 31 / (1 + (((this.y.high >>> 22) & 255) + 0.5) / 256))
  }
  /** About 2^31 over the root of X's mantissa, which is from 1 to 4. */
  private rootReciprocal() {
    return Math.floor(2 ** 31 / Math.sqrt(((this.x.high >>> 22) + 0.5) / 256))
  }
  private saved(): readonly [number, number] {
    const { x, y } = this
    const word = (v: Unpacked, more: number) => ((v.flags << 28) | (more << 14) | (v.exponent & 0x3fff)) >>> 0
    return [word(x, this.shift), word(y, (this.order & 3) | (this.engaged ? 4 : 0))]
  }
  private restore(low: number, high: number) {
    const unpack = (to: Unpacked, v: number) => {
      to.flags = v >>> 28
      to.exponent = (v << 18) >> 18
    }
    unpack(this.x, low)
    unpack(this.y, high)
    this.shift = (low >>> 14) & 63
    this.order = (high << 16) >> 30
    this.engaged = (high & (1 << 16)) !== 0
  }
}
