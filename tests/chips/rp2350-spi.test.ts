import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { drivePin, edgesOf, idleChip, levelAt, put, run, selectPin, word } from "../lib/rp2350"

const SPI = 0x40080000
const CR0 = 0x00
const CR1 = 0x04
const DR = 0x08
const SR = 0x0c
const CPSR = 0x10
const RIS = 0x18
const ICR = 0x20
const MISO = 0
const CS = 1
const SCK = 2
const MOSI = 3
const ENABLE = 2
const SLAVE = 4
const HZ = 12e6 / 12
const MODES = [0, 1, 2, 3]

const reg = (m: Rp2350, at: number) => word(m, SPI + at)
const modeBits = (mode: number) => ((mode >> 1) << 6) | ((mode & 1) << 7)

function open(mode = 0, bits = 8, control = ENABLE) {
  const m = idleChip()
  for (const p of [MISO, CS, SCK, MOSI]) selectPin(m, p, 1)
  put(m, SPI + CR0, (bits - 1) | modeBits(mode))
  put(m, SPI + CPSR, 12)
  put(m, SPI + CR1, control)
  return m
}

function device(m: Rp2350, mode: number, bits: number, reply: number[]) {
  const got: number[] = []
  const selects: { level: boolean; at: number }[] = []
  const idle = mode > 1
  const late = (mode & 1) === 1
  let clock = idle
  let selected = false
  let count = 0
  let taken = 0
  let out = 0
  const load = () => {
    out = reply.shift() ?? 0
    count = taken = 0
  }
  const show = () => m.gpio.setExternal(MISO, ((out >> (bits - 1 - count)) & 1) === 1)
  m.gpio.wired |= 1 << MISO
  const before = m.gpio.onDrive
  m.gpio.onDrive = (p, d) => {
    before(p, d)
    const level = d === "high"
    if (p === CS && level === selected) {
      selected = !level
      selects.push({ level, at: m.time })
      if (selected) {
        load()
        if (!late) show()
      }
    }
    if (p !== SCK || level === clock) return
    clock = level
    if (!selected) return
    if ((level !== idle) === late) {
      if (count === bits && late) load()
      if (count < bits) show()
      return
    }
    taken = (taken << 1) | (m.gpio.drive[MOSI] === "high" ? 1 : 0)
    if (++count === bits) got.push(taken)
  }
  return { got, selects }
}

describe("rp2350 spi master", () => {
  it("exchanges words with a device in all four modes (RP2350 datasheet, §12.3.4.9)", () => {
    for (const mode of MODES) {
      const m = open(mode)
      const d = device(m, mode, 8, [0x12, 0x9a, 0xe7])
      for (const v of [0xa5, 0x3c, 0x81]) put(m, SPI + DR, v)
      run(m, 40 / HZ)
      expect(d.got, `mode ${mode}, sent`).toEqual([0xa5, 0x3c, 0x81])
      expect([1, 2, 3].map(() => reg(m, DR)), `mode ${mode}, received`).toEqual([0x12, 0x9a, 0xe7])
    }
  })

  it("lifts the select between words with SPH = 0 and holds it with SPH = 1 (§12.3.4.10 and §12.3.4.11)", () => {
    for (const mode of MODES) {
      const m = open(mode)
      const d = device(m, mode, 8, [])
      for (const v of [1, 2, 3]) put(m, SPI + DR, v)
      run(m, 40 / HZ)
      expect(d.selects, `mode ${mode}`).toHaveLength(mode & 1 ? 2 : 6)
    }
  })

  it("sends words of 4 to 16 bits (§12.3.4.7)", () => {
    for (const bits of [4, 5, 9, 16]) {
      const m = open(0, bits)
      const word = 0xb38d & ((1 << bits) - 1)
      const d = device(m, 0, bits, [word ^ 1])
      put(m, SPI + DR, 0xb38d)
      run(m, 20 / HZ)
      expect(d.got, `${bits} bits`).toEqual([word])
      expect(reg(m, DR), `${bits} bits`).toBe(word ^ 1)
    }
  })

  it("clocks at SSPCLK over the prescale and 1 + SCR (§12.3.4.6.1)", () => {
    const m = open()
    put(m, SPI + CR0, 7 | (4 << 8))
    put(m, SPI + CPSR, 2)
    const edges = edgesOf(m, SCK)
    put(m, SPI + DR, 0x55)
    run(m, 1e-4)
    const rises = edges.filter((e) => e.level).map((e) => e.at)
    expect(rises).toHaveLength(8)
    expect((rises[7] - rises[0]) / 7).toBeCloseTo(10 / 12e6, 12)
  })

  it("keeps words written while it is off and sends them once on (§12.3.4.3)", () => {
    const m = open(0, 8, 0)
    const d = device(m, 0, 8, [])
    for (const v of [7, 8]) put(m, SPI + DR, v)
    run(m, 30 / HZ)
    expect(d.got).toEqual([])
    put(m, SPI + CR1, ENABLE)
    run(m, 30 / HZ)
    expect(d.got).toEqual([7, 8])
  })

  it("flags FIFO levels, an overrun and a receive timeout (§12.3.3.7)", () => {
    const m = open(0, 8, ENABLE | 1)
    expect(reg(m, SR)).toBe(0b00011)
    for (let n = 0; n < 8; n++) put(m, SPI + DR, n)
    expect(reg(m, SR) & 0x10).toBe(0x10)
    run(m, 78 / HZ)
    expect(reg(m, SR)).toBe(0b01111)
    expect(reg(m, RIS) & 1).toBe(0)
    put(m, SPI + DR, 8)
    run(m, 12 / HZ)
    expect(reg(m, RIS)).toBe(0b1101)
    run(m, 32 / HZ)
    expect(reg(m, RIS)).toBe(0b1111)
    put(m, SPI + ICR, 3)
    expect(reg(m, RIS)).toBe(0b1100)
    expect(Array.from({ length: 8 }, () => reg(m, DR))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })
})

describe("rp2350 spi slave", () => {
  function exchange(m: Rp2350, mode: number, words: number[]) {
    const half = 2e-6
    const idle = mode > 1
    const late = (mode & 1) === 1
    const out = edgesOf(m, MOSI)
    const first = m.gpio.drive[MOSI] === "high"
    let at = m.time + half
    const samples: number[][] = []
    if (late) drivePin(m, CS, false, at)
    for (const w of words) {
      if (!late) drivePin(m, CS, false, at)
      const bits: number[] = []
      for (let k = 7; k >= 0; k--) {
        const level = ((w >> k) & 1) === 1
        drivePin(m, SCK, !idle, at + half)
        drivePin(m, MISO, level, at + half * (late ? 1.25 : 0.25))
        drivePin(m, SCK, idle, at + 2 * half)
        bits.push(at + half * (late ? 2 : 1) - 1e-8)
        at += 2 * half
      }
      samples.push(bits)
      if (late) continue
      drivePin(m, CS, true, at + half)
      at += 2 * half
    }
    drivePin(m, CS, true, at + half)
    m.runUntil(at + 4 * half)
    return samples.map((bits) => bits.reduce((v, t) => (v << 1) | Number(levelAt(out, t, first)), 0))
  }
  function slave(mode: number) {
    const m = open(mode, 8, SLAVE)
    drivePin(m, MISO, false)
    drivePin(m, CS, true)
    drivePin(m, SCK, mode > 1)
    return m
  }

  it("receives the master's words in all four modes (§12.3.4.9)", () => {
    for (const mode of MODES) {
      const m = slave(mode)
      put(m, SPI + CR1, SLAVE | ENABLE)
      exchange(m, mode, [0x5a, 0x3c, 0x81])
      expect([1, 2, 3].map(() => reg(m, DR)), `mode ${mode}`).toEqual([0x5a, 0x3c, 0x81])
    }
  })

  it("answers with each word of its FIFO in turn in all four modes (§12.3.4.9)", () => {
    const answers = MODES.map((mode) => {
      const m = slave(mode)
      for (const v of [0xa1, 0xb2, 0xc3]) put(m, SPI + DR, v)
      put(m, SPI + CR1, SLAVE | ENABLE)
      return exchange(m, mode, [1, 2, 3])
    })
    expect(answers).toEqual(MODES.map(() => [0xa1, 0xb2, 0xc3]))
  })
})
