import { describe, expect, it } from "vitest"
import { E907, machine, RV } from "../lib/riscv"

const NX = 1
const UF = 2
const OF = 4
const DZ = 8
const NV = 16
const RNE = 0
const RTZ = 1
const RDN = 2
const RUP = 3
const RMM = 4
const QUIET_NAN = 0x7fc00000
const SIGNALLING_NAN = 0x7f800001
const INFINITY = 0x7f800000
const MINUS = 0x80000000
const LARGEST = 0x7f7fffff
const ONE = 0x3f800000
const TWO = 0x40000000
const THREE = 0x40400000
const SMALLEST = 1

type Result = { bits: number; flags: number }
/** An exact value: sign × numerator / denominator. */
type Exact = { negative: boolean; numerator: bigint; denominator: bigint }

const SCALE = 160n
/** The value of a finite single, scaled by 2^160 to stay whole. */
const whole = (bits: number) => {
  const exponent = (bits >>> 23) & 255
  const fraction = BigInt(bits & 0x7fffff)
  const v = exponent ? (fraction | 0x800000n) << (BigInt(exponent) - 150n + SCALE) : fraction << (SCALE - 149n)
  return bits >>> 31 ? -v : v
}
const exact = (numerator: bigint, denominator: bigint): Exact => {
  const negative = numerator < 0n !== denominator < 0n
  return { negative, numerator: numerator < 0n ? -numerator : numerator, denominator: denominator < 0n ? -denominator : denominator }
}
/** Rounds numerator / denominator to a multiple of 2^exponent and says whether anything was lost. */
function quantise(v: Exact, exponent: number, mode: number) {
  const n = exponent < 0 ? v.numerator << BigInt(-exponent) : v.numerator
  const d = exponent > 0 ? v.denominator << BigInt(exponent) : v.denominator
  const q = n / d
  const twice = 2n * (n % d)
  const up = mode === RNE ? twice > d || (twice === d && (q & 1n) === 1n) : mode === RMM ? twice >= d : mode === RTZ ? false : twice !== 0n && (mode === RDN) === v.negative
  return { units: up ? q + 1n : q, lost: twice !== 0n }
}
const atLeast = (v: Exact, power: number) => (power < 0 ? v.numerator << BigInt(-power) : v.numerator) >= (power > 0 ? v.denominator << BigInt(power) : v.denominator)

/** IEEE 754 rounding of a non-zero exact value, with underflow detected after rounding as RISC-V asks. */
function rounded(v: Exact, mode: number): Result {
  const sign = v.negative ? MINUS : 0
  let power = v.numerator.toString(2).length - v.denominator.toString(2).length
  if (!atLeast(v, power)) power--
  const free = quantise(v, power - 23, mode)
  const top = free.units === 1n << 24n ? power + 1 : power
  if (top > 127) {
    const infinite = mode === RNE || mode === RMM || (mode === RDN ? v.negative : mode === RUP && !v.negative)
    return { bits: (sign | (infinite ? INFINITY : LARGEST)) >>> 0, flags: OF | NX }
  }
  if (power >= -126) return { bits: (sign + (power + 126) * 0x800000 + Number(free.units)) >>> 0, flags: free.lost ? NX : 0 }
  const { units, lost } = quantise(v, -149, mode)
  return { bits: (sign | Number(units)) >>> 0, flags: (lost ? NX : 0) | (lost && top < -126 ? UF : 0) }
}
const sum = (numerator: bigint, denominator: bigint, zero: number, mode: number): Result => (numerator === 0n ? { bits: zero, flags: 0 } : rounded(exact(numerator, denominator), mode))
const zeroOfSum = (a: number, b: number, mode: number) => (a >>> 31 === b >>> 31 ? (a & MINUS) >>> 0 : mode === RDN ? MINUS : 0)

const core = machine(E907, [])
/** One instruction on f1, f2, f3 (or x1) with its result in f4 or x4. */
function run(word: number, a: number, b = 0, c = 0, frm = 0): Result {
  const { cpu } = core
  cpu.reset()
  cpu.writeCsr(0x300, 0x3800)
  cpu.writeCsr(3, frm << 5)
  core.setWord(0x20000000, word | 0)
  cpu.invalidate()
  cpu.f.set([a, b, c, 0], 1)
  cpu.x.set([a, 0, 0, 0], 1)
  cpu.step()
  return { bits: (word & 0x7f) === 0x53 && [0x50, 0x60, 0x70].includes(word >>> 25) ? cpu.x[4] >>> 0 : cpu.f[4] >>> 0, flags: cpu.readCsr(1) }
}
const text = (r: Result) => `${r.bits.toString(16)} flags ${r.flags}`

const EDGES = [0, SMALLEST, 0x7fffff, 0x800000, 0x800001, 0x33000000, 0x33800000, 0x33800001, 0x3effffff, 0x3f000000, 0x3f7fffff, ONE, 0x3f800001, 0x3fc00000, THREE, 0x4b000001, 0x4b7fffff, 0x4effffff, 0x4f000000, 0x73000000, 0x7effffff, LARGEST].flatMap((b) => [b, (b | MINUS) >>> 0])
const DYNAMIC = 7
function seeded(seed: number) {
  let s = seed
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return s >>> 0
  }
}
const next = seeded(0x1234567)
const finite = () => {
  const v = next()
  return (v & INFINITY) === INFINITY ? (v ^ 0x40000000) >>> 0 : v
}
const RANDOM_PAIRS = Array.from({ length: 3000 }, () => {
  const a = finite()
  return [a, next() & 1 ? finite() : ((a & 0xff800000) ^ (next() & 0x81ffffff)) >>> 0].map((v) => ((v & INFINITY) === INFINITY ? (v ^ 0x40000000) >>> 0 : v))
})
const PAIRS = [...EDGES.flatMap((a) => EDGES.map((b) => [a, b])), ...RANDOM_PAIRS]

type Operation = { name: string; word: (rm: number) => number; want: (a: number, b: number, rm: number) => Result }
const OPERATIONS: Operation[] = [
  { name: "fadd.s", word: (rm) => RV.fadd(4, 1, 2, rm), want: (a, b, rm) => sum(whole(a) + whole(b), 1n << SCALE, zeroOfSum(a, b, rm), rm) },
  { name: "fsub.s", word: (rm) => RV.fsub(4, 1, 2, rm), want: (a, b, rm) => sum(whole(a) - whole(b), 1n << SCALE, zeroOfSum(a, (b ^ MINUS) >>> 0, rm), rm) },
  { name: "fmul.s", word: (rm) => RV.fmul(4, 1, 2, rm), want: (a, b, rm) => sum(whole(a) * whole(b), 1n << (2n * SCALE), ((a ^ b) & MINUS) >>> 0, rm) },
  { name: "fdiv.s", word: (rm) => RV.fdiv(4, 1, 2, rm), want: (a, b, rm) => ((b & ~MINUS) === 0 ? { bits: (a & ~MINUS) === 0 ? QUIET_NAN : (((a ^ b) & MINUS) | INFINITY) >>> 0, flags: (a & ~MINUS) === 0 ? NV : DZ } : sum(whole(a), whole(b), ((a ^ b) & MINUS) >>> 0, rm)) },
]
const wrongPairs = (modes: number[]) =>
  OPERATIONS.flatMap(({ name, word, want }) =>
    modes.flatMap((rm) => PAIRS.filter(([a, b]) => text(run(word(rm), a, b)) !== text(want(a, b, rm))).map(([a, b]) => `${name} rm ${rm} ${a.toString(16)} ${b.toString(16)}: ${text(run(word(rm), a, b))}, not ${text(want(a, b, rm))}`)))

const fusedWant = (a: number, b: number, c: number, rm: number) => sum(whole(a) * whole(b) + (whole(c) << SCALE), 1n << (2n * SCALE), zeroOfSum(((a ^ b) & MINUS) >>> 0, c, rm), rm)

describe("e907 single-precision arithmetic", () => {
  it("adds, subtracts, multiplies and divides as exact arithmetic does, with its flags (IEEE 754-2008)", () => {
    expect(wrongPairs([RNE, RTZ, RDN, RUP]).slice(0, 5)).toEqual([])
  })
  it("rounds ties away from zero in mode RMM (unprivileged ISA, table 25)", () => {
    expect(wrongPairs([RMM]).slice(0, 5)).toEqual([])
  })
  it("rounds a fused multiply-add once (unprivileged ISA, F extension)", () => {
    const near = (a: number, b: number) => (run(RV.fmul(4, 1, 2), a, b).bits ^ (next() & 0x80000003)) >>> 0
    const triples = Array.from({ length: 6000 }, () => {
      const [a, b] = [finite(), finite()]
      const c = next() & 1 ? near(a, b) : finite()
      return [a, b, (c & INFINITY) === INFINITY ? ONE : c]
    })
    const wrong = [RNE, RTZ, RDN, RUP].flatMap((rm) => triples.filter(([a, b, c]) => text(run(RV.fmadd(4, 1, 2, 3, rm), a, b, c)) !== text(fusedWant(a, b, c, rm))).map(([a, b, c]) => `rm ${rm} ${[a, b, c].map((v) => v.toString(16))}: ${text(run(RV.fmadd(4, 1, 2, 3, rm), a, b, c))}, not ${text(fusedWant(a, b, c, rm))}`))
    expect(wrong.slice(0, 5)).toEqual([])
  })
  it("a fused sum just short of the overflow threshold stays finite (IEEE 754-2008, 7.4)", () => {
    const [a, b] = [0x5921e58f, 0x594a6691]
    expect(text(fusedWant(a, b, LARGEST, RNE))).toBe(`${LARGEST.toString(16)} flags ${NX}`)
    expect(text(run(RV.fmadd(4, 1, 2, 3, RNE), a, b, LARGEST))).toBe(`${LARGEST.toString(16)} flags ${NX}`)
  })
  it("a fused sum that truncates back to the largest number has not overflowed (IEEE 754-2008, 7.4)", () => {
    const [a, b] = [0x59a1e58f, 0x594a6691]
    const beyond = 0x73800000
    expect(text(fusedWant(a, b, LARGEST, RTZ))).toBe(`${LARGEST.toString(16)} flags ${NX}`)
    expect([RTZ, RDN].map((rm) => text(run(RV.fmadd(4, 1, 2, 3, rm), a, b, LARGEST)))).toEqual([RTZ, RDN].map((rm) => text(fusedWant(a, b, LARGEST, rm))))
    expect([RTZ, RDN].map((rm) => text(run(RV.fadd(4, 1, 2, rm), LARGEST, beyond)))).toEqual([RTZ, RDN].map(() => `${LARGEST.toString(16)} flags ${OF | NX}`))
  })
  it("the four fused forms differ only in the signs of product and addend (unprivileged ISA, F extension)", () => {
    const [five, seven, minusOne] = [0x40a00000, 0x40e00000, 0xbf800000]
    const forms = [RV.fmadd(4, 1, 2, 3), RV.fmsub(4, 1, 2, 3), RV.fnmsub(4, 1, 2, 3), RV.fnmadd(4, 1, 2, 3)]
    expect(forms.map((word) => run(word, TWO, THREE, ONE).bits)).toEqual([seven, five, 0xc0a00000, 0xc0e00000])
    expect(minusOne).toBe((ONE | MINUS) >>> 0)
  })
  it("takes the square root exactly rounded, and refuses negative numbers (IEEE 754-2008, 5.4.1)", () => {
    const wrong = [RNE, RTZ, RDN, RUP].flatMap((rm) => PAIRS.map(([a]) => a & 0x7fffffff).filter((a) => a !== 0).filter((a) => {
      const r = run(RV.fsqrt(4, 1, rm), a)
      const root = whole(r.bits)
      const square = root * root
      const target = whole(a) << SCALE
      const above = whole(r.bits + 1)
      const below = whole(r.bits - 1)
      if (square === target) return r.flags !== 0
      const nearest = (root + above) ** 2n > 4n * target && (root + below) ** 2n < 4n * target
      const inside = square < target ? above * above > target && rm !== RUP : below * below < target && rm !== RTZ && rm !== RDN
      return r.flags !== NX || !inside || (rm === RNE && !nearest)
    }).map((a) => `rm ${rm} ${a.toString(16)}`))
    expect(wrong.slice(0, 5)).toEqual([])
    expect([MINUS, (ONE | MINUS) >>> 0].map((a) => text(run(RV.fsqrt(4, 1), a)))).toEqual([`${MINUS.toString(16)} flags 0`, `${QUIET_NAN.toString(16)} flags ${NV}`])
  })
  it("a dynamic rounding mode comes from fcsr.frm (unprivileged ISA, F extension)", () => {
    const third = [RNE, RTZ, RDN, RUP].map((frm) => run(RV.fdiv(4, 1, 2, DYNAMIC), ONE, THREE, 0, frm).bits)
    expect(third).toEqual([0x3eaaaaab, 0x3eaaaaaa, 0x3eaaaaaa, 0x3eaaaaab])
  })
})

describe("e907 special values", () => {
  it("every operation on a NaN gives the canonical NaN, and only a signalling one is invalid (unprivileged ISA, NaN Generation)", () => {
    const words = [RV.fadd(4, 1, 2), RV.fsub(4, 1, 2), RV.fmul(4, 1, 2), RV.fdiv(4, 1, 2), RV.fsqrt(4, 1), RV.fmadd(4, 1, 2, 3)]
    expect(words.map((word) => text(run(word, 0xffc12345, ONE, ONE)))).toEqual(words.map(() => `${QUIET_NAN.toString(16)} flags 0`))
    expect(words.map((word) => text(run(word, SIGNALLING_NAN, ONE, ONE)))).toEqual(words.map(() => `${QUIET_NAN.toString(16)} flags ${NV}`))
  })
  it("infinity minus infinity, zero times infinity and their fused forms are invalid (IEEE 754-2008, 7.2)", () => {
    const cases = [run(RV.fsub(4, 1, 2), INFINITY, INFINITY), run(RV.fmul(4, 1, 2), 0, INFINITY), run(RV.fdiv(4, 1, 2), INFINITY, INFINITY), run(RV.fmadd(4, 1, 2, 3), INFINITY, 0, QUIET_NAN), run(RV.fmsub(4, 1, 2, 3), INFINITY, ONE, INFINITY)]
    expect(cases.map(text)).toEqual(cases.map(() => `${QUIET_NAN.toString(16)} flags ${NV}`))
  })
  it("fmin and fmax order the zeros and drop a NaN (unprivileged ISA, F extension)", () => {
    expect([run(RV.fmin(4, 1, 2), 0, MINUS), run(RV.fmax(4, 1, 2), MINUS, 0), run(RV.fmin(4, 1, 2), QUIET_NAN, ONE), run(RV.fmax(4, 1, 2), ONE, SIGNALLING_NAN), run(RV.fmin(4, 1, 2), 0xffc12345, QUIET_NAN)].map(text)).toEqual(
      [[MINUS, 0], [0, 0], [ONE, 0], [ONE, NV], [QUIET_NAN, 0]].map(([bits, flags]) => text({ bits, flags })))
  })
  it("feq is quiet about a quiet NaN, flt and fle are not (unprivileged ISA, F extension)", () => {
    expect([RV.feq(4, 1, 2), RV.flt(4, 1, 2), RV.fle(4, 1, 2)].map((word) => text(run(word, QUIET_NAN, ONE)))).toEqual(["0 flags 0", `0 flags ${NV}`, `0 flags ${NV}`])
    expect(text(run(RV.feq(4, 1, 2), 0, MINUS))).toBe("1 flags 0")
  })
  it("fclass names all ten kinds (unprivileged ISA, table 28)", () => {
    const kinds = [0xff800000, 0xbf800000, 0x80000001, MINUS, 0, SMALLEST, ONE, INFINITY, SIGNALLING_NAN, QUIET_NAN]
    expect(kinds.map((a) => run(RV.fclass(4, 1), a).bits)).toEqual(kinds.map((_, n) => 1 << n))
  })
  it("converts to integers in every rounding mode and saturates out of range (unprivileged ISA, table 26)", () => {
    const [half, minusHalf, twoAndHalf, minusTwoAndHalf] = [0x3f000000, 0xbf000000, 0x40200000, 0xc0200000]
    const signed = (a: number) => [RNE, RTZ, RDN, RUP, RMM].map((rm) => run(RV.fcvtW(4, 1, rm), a).bits | 0)
    expect([half, minusHalf, twoAndHalf, minusTwoAndHalf].map(signed)).toEqual([[0, 0, 0, 1, 1], [0, 0, -1, 0, -1], [2, 2, 2, 3, 3], [-2, -2, -3, -2, -3]])
    expect([0x4f000000, 0xcf000000, 0xcf000001, INFINITY, 0xff800000, QUIET_NAN].map((a) => text(run(RV.fcvtW(4, 1), a)))).toEqual(
      [`7fffffff flags ${NV}`, "80000000 flags 0", `80000000 flags ${NV}`, `7fffffff flags ${NV}`, `80000000 flags ${NV}`, `7fffffff flags ${NV}`])
    expect([minusHalf, 0xbf800000, 0x4f7fffff, 0x4f800000, QUIET_NAN].map((a) => text(run(RV.fcvtWu(4, 1, RTZ), a)))).toEqual(
      [`0 flags ${NX}`, `0 flags ${NV}`, "ffffff00 flags 0", `ffffffff flags ${NV}`, `ffffffff flags ${NV}`])
  })
  it("converts integers with the rounding mode of the instruction (IEEE 754-2008, 5.4.1)", () => {
    const tie = 0x1000001
    expect([RNE, RTZ, RDN, RUP].map((rm) => text(run(RV.fcvtS(4, 1, rm), tie)))).toEqual([0x4b800000, 0x4b800000, 0x4b800000, 0x4b800001].map((bits) => text({ bits, flags: NX })))
  })
})
