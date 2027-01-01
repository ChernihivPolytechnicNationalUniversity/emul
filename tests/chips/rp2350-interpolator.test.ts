import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { idleChip, put, SIO, word } from "../lib/rp2350"

const INTERP0 = SIO + 0x80
const INTERP1 = SIO + 0xc0
const ACCUM0 = 0x00
const ACCUM1 = 0x04
const BASE0 = 0x08
const BASE1 = 0x0c
const BASE2 = 0x10
const POP0 = 0x14
const POP1 = 0x18
const PEEK0 = 0x20
const PEEK1 = 0x24
const PEEK2 = 0x28
const CTRL0 = 0x2c
const CTRL1 = 0x30
const RAW0 = 0x34
const BASE_1AND0 = 0x3c
const WHOLE = 31 << 10
const SIGNED = 1 << 15
const CROSS_INPUT = 1 << 16
const CROSS_RESULT = 1 << 17
const BLEND = 1 << 21
const CLAMP = 1 << 22
const mask = (low: number, high: number) => (low << 5) | (high << 10)
const signed = (m: Rp2350, at: number) => word(m, at) | 0
const steps = Array.from({ length: 7 }, (_, i) => Math.trunc((255 * i) / 6))
const blends = (m: Rp2350) =>
  steps.map((v) => {
    put(m, INTERP0 + ACCUM1, v)
    return word(m, INTERP0 + PEEK1)
  })

describe("rp2350 interpolator", () => {
  it("counts the nine times table by popping (RP2350 datasheet, §3.1.10)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, WHOLE)
    put(m, INTERP0 + CTRL1, WHOLE)
    put(m, INTERP0 + BASE0, 9)
    expect(Array.from({ length: 10 }, () => word(m, INTERP0 + POP0))).toEqual([9, 18, 27, 36, 45, 54, 63, 72, 81, 90])
  })

  it("masks nibbles and extends their sign (§3.1.10.1, moving_mask)", () => {
    const m = idleChip()
    put(m, INTERP0 + ACCUM0, 0x1234abcd)
    const nibbles = (sign: number) =>
      Array.from({ length: 8 }, (_, i) => {
        put(m, INTERP0 + CTRL0, mask(4 * i, 4 * i + 3) | sign)
        return word(m, INTERP0 + RAW0)
      })
    expect(nibbles(0)).toEqual([0xd, 0xc0, 0xb00, 0xa000, 0x40000, 0x300000, 0x2000000, 0x10000000])
    expect(nibbles(SIGNED)).toEqual([0xfffffffd, 0xffffffc0, 0xfffffb00, 0xffffa000, 0x40000, 0x300000, 0x2000000, 0x10000000])
  })

  it("feeds each lane's result to the other (§3.1.10.1, cross_lanes)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, WHOLE | CROSS_RESULT)
    put(m, INTERP0 + CTRL1, WHOLE | CROSS_RESULT)
    put(m, INTERP0 + ACCUM0, 123)
    put(m, INTERP0 + ACCUM1, 456)
    put(m, INTERP0 + BASE0, 1)
    put(m, INTERP0 + BASE1, 0)
    const pairs = Array.from({ length: 4 }, () => [word(m, INTERP0 + PEEK0), word(m, INTERP0 + POP1)])
    expect(pairs).toEqual([[124, 456], [457, 124], [125, 457], [458, 125]])
  })

  it("blends between two bases by 256ths (§3.1.10.2, simple_blend1 and simple_blend2)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, WHOLE | BLEND)
    put(m, INTERP0 + CTRL1, WHOLE)
    put(m, INTERP0 + BASE0, 500)
    put(m, INTERP0 + BASE1, 1000)
    expect(blends(m)).toEqual([500, 582, 666, 748, 832, 914, 998])
    put(m, INTERP0 + BASE0, -1000)
    expect(blends(m)).toEqual([0xfffffc18, 0xd5fffd60, 0xaafffeb0, 0x80fffff8, 0x56000148, 0x2c000290, 0x010003e0])
    put(m, INTERP0 + CTRL1, WHOLE | SIGNED)
    expect(blends(m).map((v) => v | 0)).toEqual([-1000, -672, -336, -8, 328, 656, 992])
  })

  it("gives alpha alone in lane 0 and leaves lane 1 out of the full result when blending (§3.1.10.2)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, WHOLE | BLEND)
    put(m, INTERP0 + CTRL1, WHOLE)
    put(m, INTERP0 + ACCUM0, 0x1000)
    put(m, INTERP0 + ACCUM1, 0x12345)
    put(m, INTERP0 + BASE0, 7)
    put(m, INTERP0 + BASE2, 0x20)
    expect([word(m, INTERP0 + PEEK0), word(m, INTERP0 + PEEK2)]).toEqual([0x45, 0x1020])
  })

  it("extends both halves of BASE_1AND0 by lane 1's sign when blending (§3.1.10.2, simple_blend3)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, WHOLE | BLEND)
    put(m, INTERP0 + CTRL1, WHOLE)
    put(m, INTERP0 + ACCUM1, 128)
    put(m, INTERP0 + BASE_1AND0, 0x30005000)
    expect(word(m, INTERP0 + PEEK1)).toBe(0x4000)
    put(m, INTERP0 + BASE_1AND0, 0xe000f000)
    expect(word(m, INTERP0 + PEEK1)).toBe(0xe800)
    put(m, INTERP0 + CTRL1, WHOLE | SIGNED)
    put(m, INTERP0 + BASE_1AND0, 0xe000f000)
    expect(word(m, INTERP0 + PEEK1)).toBe(0xffffe800)
  })

  it("clamps the shifted value between the bases of the second unit (§3.1.10.3)", () => {
    const m = idleChip()
    put(m, INTERP1 + CTRL0, 2 | mask(0, 29) | SIGNED | CLAMP)
    put(m, INTERP1 + BASE0, 0)
    put(m, INTERP1 + BASE1, 255)
    const clamped = Array.from({ length: 9 }, (_, i) => {
      put(m, INTERP1 + ACCUM0, -1024 + 256 * i)
      return signed(m, INTERP1 + PEEK0)
    })
    expect(clamped).toEqual([0, 0, 0, 0, 0, 64, 128, 192, 255])
  })

  it("walks a table for linear interpolation from one accumulator (§3.1.10.4)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, 11 | mask(1, 20) | BLEND)
    put(m, INTERP0 + CTRL1, 4 | WHOLE | SIGNED | CROSS_INPUT)
    put(m, INTERP0 + BASE2, 0x20000000)
    put(m, INTERP0 + ACCUM0, 0x1800)
    expect(word(m, INTERP0 + PEEK2)).toBe(0x20000002)
    put(m, INTERP0 + BASE_1AND0, (200 << 16) | 100)
    expect(word(m, INTERP0 + PEEK1)).toBe(150)
    put(m, INTERP0 + RAW0, 0x400)
    expect(word(m, INTERP0 + ACCUM0)).toBe(0x1c00)
    expect(word(m, INTERP0 + PEEK1)).toBe(175)
  })

  it("ors FORCE_MSB into bits 29 and 28 of what is read, not of what is kept (table 52)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, WHOLE | (2 << 19))
    put(m, INTERP0 + ACCUM0, 0x40)
    expect(word(m, INTERP0 + POP0)).toBe(0x20000040)
    expect(word(m, INTERP0 + ACCUM0)).toBe(0x40)
  })

  it("rotates rather than shifts, so that a left shift can be made (table 52)", () => {
    const m = idleChip()
    put(m, INTERP0 + CTRL0, 30 | mask(2, 9))
    put(m, INTERP0 + ACCUM0, 0x35)
    expect(word(m, INTERP0 + PEEK0)).toBe(0xd4)
  })

  it("keeps a read-only bit and the other unit's mode out of the control registers (tables 52, 53 and 69)", () => {
    const m = idleChip()
    for (const [at, v] of [[INTERP0 + CTRL0, 0x003fffff], [INTERP0 + CTRL1, 0x001fffff], [INTERP1 + CTRL0, 0x005fffff], [INTERP1 + CTRL1, 0x001fffff]]) {
      put(m, at, 0xffffffff)
      expect(word(m, at) & 0x7fffff).toBe(v)
      put(m, at, 0)
    }
  })
})
