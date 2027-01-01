import { describe, expect, it } from "vitest"
import { checks } from "../lib/m33"

const view = new DataView(new ArrayBuffer(8))
const words = (x: number) => {
  view.setFloat64(0, x)
  return [view.getUint32(4), view.getUint32(0)]
}
const double = (low: number, high: number) => {
  view.setUint32(4, low)
  view.setUint32(0, high)
  return view.getFloat64(0)
}
const word = (x: number) => {
  view.setFloat32(0, x)
  return view.getUint32(0)
}
const single = (v: number) => {
  view.setUint32(0, v)
  return view.getFloat32(0)
}
/** Denormals count as zero, in and out (RP2350 datasheet, 3.6.2.9). */
const flushed = (x: number, least: number) => (Math.abs(x) < least ? (x < 0 || Object.is(x, -0) ? -0 : 0) : x)
const asDouble = (x: number) => flushed(x, 2 ** -1022)
const asSingle = (x: number) => flushed(Math.fround(x), 2 ** -126)
const SPECIAL = [0, -0, 1, -1, 0.5, -1.5, 2.5, 3.5, 2 ** 31, -(2 ** 31), 2 ** 32, 2 ** 52 + 2 ** 32, 1e300, -1e-300, 2 ** -1022, 1 + 2 ** -52, 2 - 2 ** -52, Infinity, -Infinity, NaN]

/** Numbers over the whole range, half of them near one another so that they cancel; the same ones on every run. */
function numbers(count: number, exponents: number, middle: number, make: (top: number, low: number, exponent: number) => number) {
  let seed = 0x2545f491
  const next = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return seed >>> 0
  }
  return Array.from({ length: count }, (_, n) => make(next(), next(), n % 2 ? 1 + (next() % exponents) : middle + (next() % 40) - 20))
}
const DOUBLES = [...SPECIAL, ...numbers(400, 2045, 1023, (top, low, e) => double(low, ((top & 0x800fffff) | (e << 20)) >>> 0))]
const SINGLES = [...SPECIAL.map(Math.fround), ...numbers(400, 253, 127, (top, _, e) => single(((top & 0x807fffff) | (e << 23)) >>> 0))]
const pairs = (list: number[]) => list.flatMap((x, n) => [[x, list[(n * 7 + 3) % list.length]], [x, list[(n + 1) % list.length]]])

describe("double-precision coprocessor", () => {
  const { call } = checks()
  const two = (name: string, x: number, y: number) => {
    const { r } = call(name, { 0: words(x)[0], 1: words(x)[1], 2: words(y)[0], 3: words(y)[1] })
    return double(r[0], r[1])
  }
  const one = (name: string, v: number[]) => call(name, { 0: v[0], 1: v[1] ?? 0 }).r
  const wrong = (cases: number[][], got: (...x: number[]) => number, want: (...x: number[]) => number) => cases.filter((c) => !Object.is(got(...c), want(...c))).map((c) => `${c}: ${got(...c)}, not ${want(...c)}`)

  it("adds, subtracts, multiplies and divides doubles as IEEE 754 rounds them (RP2350 datasheet, 3.6.2.9)", () => {
    const cases = pairs(DOUBLES)
    expect.soft(wrong(cases, (x, y) => two("dcp_dadd", x, y), (x, y) => asDouble(x + y))).toEqual([])
    expect.soft(wrong(cases, (x, y) => two("dcp_dsub", x, y), (x, y) => asDouble(x - y))).toEqual([])
    expect.soft(wrong(cases, (x, y) => two("dcp_dmul", x, y), (x, y) => asDouble(x * y))).toEqual([])
    expect.soft(wrong(cases, (x, y) => two("dcp_ddiv", x, y), (x, y) => asDouble(x / y))).toEqual([])
  })

  it("takes the root of a double, and compares two with their order in the flags", () => {
    expect.soft(wrong(DOUBLES.map((x) => [x]), (x) => two("dcp_dsqrt", x, 0), (x) => asDouble(Math.sqrt(x)))).toEqual([])
    const flags = (x: number, y: number) => (call("dcp_dcmp", { 0: words(x)[0], 1: words(x)[1], 2: words(y)[0], 3: words(y)[1] }).r[0] >>> 28) & 7
    expect.soft(wrong(pairs(DOUBLES), flags, (x, y) => ([x, y].some(Number.isNaN) ? 1 : x === y ? 6 : x > y ? 2 : 0))).toEqual([])
  })

  it("does the same for singles, and multiplies two into a double", () => {
    const cases = pairs(SINGLES)
    const both = (name: string) => (x: number, y: number) => single(one(name, [word(x), word(y)])[0])
    expect.soft(wrong(cases, both("dcp_fadd"), (x, y) => asSingle(x + y))).toEqual([])
    expect.soft(wrong(cases, both("dcp_fsub"), (x, y) => asSingle(x - y))).toEqual([])
    expect.soft(wrong(cases, both("dcp_fmul"), (x, y) => asSingle(x * y))).toEqual([])
    expect.soft(wrong(cases, both("dcp_fdiv"), (x, y) => asSingle(x / y))).toEqual([])
    expect.soft(wrong(SINGLES.map((x) => [x]), (x) => single(one("dcp_fsqrt", [word(x)])[0]), (x) => asSingle(Math.sqrt(x)))).toEqual([])
    expect.soft(wrong(cases, (x, y) => double(...(one("dcp_fxprod", [word(x), word(y)]).slice(0, 2) as [number, number])), (x, y) => asDouble(asSingle(x) * asSingle(y)))).toEqual([])
  })

  it("converts to integers that saturate, towards zero or to the nearest (Pico SDK, pico/double.h)", () => {
    const held = (v: number, least: number, most: number) => Math.min(most, Math.max(least, v)) + 0
    const nearest = (v: number) => {
      const down = Math.floor(v)
      return v - down > 0.5 || (v - down === 0.5 && down % 2 !== 0) ? down + 1 : down
    }
    const cases = DOUBLES.filter((x) => !Number.isNaN(x)).map((x) => [x])
    const [low, high, top] = [-(2 ** 31), 2 ** 31 - 1, 2 ** 32 - 1]
    expect.soft(wrong(cases, (x) => one("dcp_double2int", words(x))[0] | 0, (x) => held(Math.trunc(x), low, high))).toEqual([])
    expect.soft(wrong(cases, (x) => one("dcp_double2uint", words(x))[0], (x) => held(Math.trunc(x), 0, top))).toEqual([])
    expect.soft(wrong(cases, (x) => one("dcp_double2int_r", words(x))[0] | 0, (x) => held(nearest(x), low, high))).toEqual([])
    const singles = SINGLES.filter((x) => !Number.isNaN(x)).map((x) => [x])
    expect.soft(wrong(singles, (x) => one("dcp_float2int", [word(x)])[0] | 0, (x) => held(Math.trunc(x), low, high))).toEqual([])
  })

  it("converts integers and between the two precisions", () => {
    const integers = [0, 1, 2 ** 31, 2 ** 32 - 1, 0x01000001, 0x7fffffff, 12345].map((x) => [x])
    const made = (name: string, v: number) => double(...(one(name, [v]).slice(0, 2) as [number, number]))
    expect.soft(wrong(integers, (v) => made("dcp_int2double", v), (v) => v | 0)).toEqual([])
    expect.soft(wrong(integers, (v) => made("dcp_uint2double", v), (v) => v)).toEqual([])
    expect.soft(wrong(integers, (v) => single(one("dcp_uint2float", [v])[0]), (v) => Math.fround(v))).toEqual([])
    expect.soft(wrong(DOUBLES.map((x) => [x]), (x) => single(one("dcp_double2float", words(x))[0]), asSingle)).toEqual([])
    expect.soft(wrong(SINGLES.map((x) => [x]), (x) => made("dcp_float2double", word(x)), asSingle)).toEqual([])
  })

  it("takes the cycles of the datasheet's table for each operation (3.6.2.10)", () => {
    const table = { dcp_dadd: 6, dcp_dsub: 6, dcp_dmul: 17, dcp_ddiv: 51, dcp_ddiv_fast: 32, dcp_dsqrt: 49, dcp_dsqrt_fast: 38, dcp_dcmp: 4, dcp_dclassify: 2, dcp_int2double: 5, dcp_double2int: 5 }
    const measured = Object.fromEntries(Object.keys(table).map((name) => [name, call(name, { 1: words(1.5)[1], 3: words(2)[1] }).cycles]))
    expect(measured).toEqual(table)
  })

  it("is saved in the middle of an addition, used for another operation, and goes on (3.6.2.4)", () => {
    const { r } = call("dcp_interrupted", { 0: 0, 1: words(1.5)[1], 2: 0, 3: words(2.25)[1] })
    expect([double(r[0], r[1]), r[12], r[10]]).toEqual([3.75, 1, 0])
  })
})

describe("redundancy coprocessor", () => {
  const { m, core, call } = checks()
  const TRUE = 0xa500a500
  const FALSE = 0x00c300c3
  const NMI = "bkpt #9"

  it("has no salt until it is given one, and takes only one (RP2350 datasheet, 3.6.3.1)", () => {
    expect.soft(call("rcp_seed", { 0: 1, 1: 2 }, { seeded: false }).r.slice(2, 4)).toEqual([FALSE, TRUE])
    expect.soft(call("rcp_canary", {}, { seeded: false }).r[12]).toBe(2)
    expect.soft(call("rcp_seed", { 0: 1, 1: 2 }).ended).toBe(NMI)
  })

  it("makes a canary of its salt and a tag, and checks it with the same tag only (3.6.3.5)", () => {
    const [salt, tag] = [0x5566778811223344n, 0x47n]
    const expanded = (tag | ((~tag & 0xffn) << 8n) | (tag << 16n)) & (0xff0000n | ((salt >> 24n) & 0xffffn))
    expect(call("rcp_canary").r[0]).toBe(Number(((expanded ^ salt) << 8n) & 0xffffffffn))
    expect(call("rcp_bad_canary")).toMatchObject({ ended: NMI })
    expect(m.problem).toMatch(/stack canary check failed.*until a reset/)
  })

  it("counts steps, compares words and refuses an operation with the wrong parity (3.6.3.3 and 3.6.3.7)", () => {
    expect.soft(call("rcp_count").ended).toBe("bkpt #0")
    expect.soft(call("rcp_equal", { 0: 5, 1: 5 }).ended).toBe("bkpt #0")
    expect.soft(call("rcp_equal", { 0: 5, 1: 6 }).ended).toBe(NMI)
    expect.soft(call("rcp_wrong_parity", { 0: 5, 1: 5 }).ended).toBe(NMI)
  })

  it("draws its random bytes and delays from the salt's top 24 bits (3.6.3.6, table 119)", () => {
    const taps = [[11, 3, 4, 19, 10, 14, 1, 2, 9], [4, 16, 11, 18, 9, 6, 14, 21, 16], [15, 13, 20, 21, 8, 12, 7, 22, 9], [23, 12, 7, 16, 14, 5, 17, 3, 15], [4, 19, 17, 0, 18, 7, 18, 11, 3], [7, 5, 2, 18, 11, 1, 18, 14, 7], [14, 21, 19, 6, 16, 13, 4, 14, 6], [7, 17, 6, 16, 13, 8, 9, 12, 21]]
    const state = 0x556677
    const bit = (n: number) => (state >> n) & 1
    const first = taps.reduce((byte, t, n) => byte | ((t.slice(0, 6).reduce((v, k) => v ^ bit(k), 0) ^ Number(t.slice(6).filter(bit).length > 1)) << n), 0)
    const { r } = call("rcp_random")
    expect(r[0]).toBe(first)
    expect(new Set(r.slice(0, 3)).size).toBe(3)
    expect(call("rcp_delayed").cycles).toBe(1 + (first & 127))
    expect(core.rcp.faulted).toBe(false)
  })
})

describe("gpio coprocessor", () => {
  const { m, call } = checks()

  it("writes, toggles, sets and clears words of the SIO's outputs (RP2350 datasheet, 3.6.1)", () => {
    const { r } = call("gpioc_words", { 0: 0xff, 1: 0x0f })
    expect(r.slice(2, 7)).toEqual([0xff, 0x0f, 0xf0, 0xff, 0])
    expect(m.sio.read(0x30, 0)).toBe(0x0f)
  })

  it("moves one pin by its number, on a condition or without (tables 111 and 113)", () => {
    m.sio.write(0x10, 0, 0)
    m.sio.write(0x30, 0, 0)
    const { r } = call("gpioc_bits")
    expect([r[3], r[4], r[5], r[6], r[7], r[1]]).toEqual([0x20, 0x20, 0, 0x20, 0, 0x20])
  })
})
