import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, edgesOf, idleChip, levelOf, put, run, selectPin, word } from "../lib/bl616"

const I2S = 0x2000ab00
const CONFIG = 0x00
const INT = 0x04
const DIVIDER = 0x10
const FIFO0 = 0x80
const FIFO1 = 0x84
const TX = 0x88
const RX = 0x8c
const PINS = 0xfc
const AUDIO_PLL = 0x20008750
const REFERENCE = 0x20000190
const [BCLK, FS, DI, DO] = [12, 13, 14, 15]
const MASTER = 1
const SLAVE = 2
const SEND = 4
const RECEIVE = 8
const MONO = 16
const MUTE = 32
const SHORT = 64
const RIGHT = 1 << 16
const DSP = 2 << 16
const LSB = 1 << 18
const HEAR_RIGHT = 1 << 19
const DELAYED = 1 << 25
const MERGE = 1 << 8
const EXCHANGE = 1 << 9
const TO_LEFT = 1 << 10
const FS_INVERTED = 4
const IRQ_I2S = 56
const sizes = (data: number, slot: number) => ((data / 8 - 1) << 14) | ((slot / 8 - 1) << 12)
/** 442.368 MHz by 18 and by 2, the clock eight long: BCLK of 1.536 MHz. */
const KERNEL = 442.368e6 / 18 / 2
const HZ = KERNEL / 8

const reg = (m: Bl616, at: number) => word(m, I2S + at)
const set = (m: Bl616, at: number, v: number) => put(m, I2S + at, v)

function port(pins = [BCLK, FS, DI, DO]) {
  const m = idleChip()
  put(m, AUDIO_PLL, 0xfff)
  for (const p of pins) selectPin(m, p, 3)
  set(m, DIVIDER, 0x00030003)
  return m
}
function tie(from: Bl616, out: number, to: Bl616, into: number) {
  to.gpio.wired[into] = 1
  to.gpio.setExternal(into, from.gpio.drive[out] === "high", null)
  const before = from.gpio.onDrive
  from.gpio.onDrive = (p, d) => {
    before(p, d)
    if (p === out) to.gpio.setExternal(into, d === "high", to.gpio.drive[into])
  }
}
/** What stands on the frame and the data pin at each rising clock. */
function sampled(m: Bl616) {
  const seen = { fs: "", data: "" }
  const before = m.gpio.onDrive
  m.gpio.onDrive = (p, d) => {
    before(p, d)
    if (p !== BCLK || d !== "high") return
    seen.fs += levelOf(m, FS) === "high" ? "1" : "0"
    seen.data += levelOf(m, DO) === "high" ? "1" : "0"
  }
  return seen
}
const bits = (v: number, width: number) => (v >>> 0).toString(2).padStart(width, "0")

describe("bl616 i2s", () => {
  it("divides the audio PLL down to its bit clock (RM 0.98 §14.3.6 and §14.4.3)", () => {
    const m = port()
    const clock = edgesOf(m, BCLK)
    set(m, DIVIDER, 0x00050001)
    set(m, CONFIG, sizes(16, 16) | MASTER)
    run(m, 1e-5)
    expect((clock[2].at - clock[1].at) * KERNEL).toBeCloseTo(6, 0)
    expect((clock[3].at - clock[2].at) * KERNEL).toBeCloseTo(2, 0)
    expect(((clock[21].at - clock[1].at) / 10) * KERNEL).toBeCloseTo(8, 1)
    put(m, REFERENCE, 0x80 | 5)
    clock.length = 0
    run(m, 2e-5)
    expect(((clock[11].at - clock[1].at) / 5) * (442.368e6 / 18 / 6)).toBeCloseTo(8, 1)
  })
  it("sends left then right, justified to either side of the slot (RM 0.98 figs. 14.1 and 14.2)", () => {
    for (const [mode, pad] of [[0, (s: string) => `${s}00000000`], [RIGHT, (s: string) => `00000000${s}`]] as const) {
      const m = port()
      const seen = sampled(m)
      set(m, TX, 0xa55a)
      set(m, TX, 0x1234)
      set(m, CONFIG, sizes(16, 24) | mode | SEND | MASTER)
      run(m, 48 / HZ)
      expect(seen.fs.slice(0, 48)).toBe("1".repeat(24) + "0".repeat(24))
      expect(seen.data.slice(0, 48)).toBe(pad(bits(0xa55a, 16)) + pad(bits(0x1234, 16)))
    }
  })
  it("delays the data by a bit and inverts the frame for the Philips format (RM 0.98 §14.3.1)", () => {
    const m = port()
    const seen = sampled(m)
    set(m, PINS, FS_INVERTED)
    for (const v of [0x8001, 0xffff, 0, 0]) set(m, TX, v)
    set(m, CONFIG, sizes(16, 16) | DELAYED | SEND | MASTER)
    run(m, 34 / HZ)
    expect(seen.fs.slice(0, 33)).toBe(`${"0".repeat(16)}${"1".repeat(16)}0`)
    expect(seen.data.slice(0, 34)).toBe(`0${bits(0x8001, 16)}${"1".repeat(16)}0`)
  })
  it("carries four channels behind a one-clock or a one-slot frame pulse (RM 0.98 fig. 14.3)", () => {
    for (const [sync, pulse] of [[SHORT, "10000000"], [0, "11111111"]] as const) {
      const m = port()
      const seen = sampled(m)
      for (const v of [0x81, 0x42, 0x24, 0x18]) set(m, TX, v)
      set(m, CONFIG, sizes(8, 8) | DSP | (2 << 7) | sync | SEND | MASTER)
      run(m, 32 / HZ)
      expect(seen.fs.slice(0, 32)).toBe(pulse + "0".repeat(24))
      expect(seen.data.slice(0, 32)).toBe([0x81, 0x42, 0x24, 0x18].map((v) => bits(v, 8)).join(""))
    }
  })
  it("sends the lowest bit first when told to (RM 0.98 §14.3.3)", () => {
    const m = port()
    const seen = sampled(m)
    set(m, TX, 0x01)
    set(m, CONFIG, sizes(8, 8) | LSB | SEND | MASTER)
    run(m, 8 / HZ)
    expect(seen.data.slice(0, 8)).toBe("10000000")
  })
  it("packs both channels in one word, exchanged on demand (RM 0.98 §14.3.4)", () => {
    for (const [exchange, left, right] of [[0, 0x5678, 0x1234], [EXCHANGE, 0x1234, 0x5678]]) {
      const m = port()
      tie(m, DO, m, DI)
      const seen = sampled(m)
      set(m, FIFO0, MERGE | exchange)
      set(m, TX, 0x12345678)
      set(m, CONFIG, sizes(16, 16) | SEND | RECEIVE | MASTER)
      run(m, 32 / HZ)
      expect(seen.data.slice(0, 32)).toBe(bits(left, 16) + bits(right, 16))
      expect(reg(m, RX)).toBe(0x12345678)
    }
  })
  it("sends one word on both channels in mono and hears the chosen one (RM 0.98 §14.3.2)", () => {
    for (const [side, heard] of [[0, 0xff], [HEAR_RIGHT, 0]]) {
      const m = port()
      tie(m, FS, m, DI)
      const seen = sampled(m)
      set(m, TX, 0x3c)
      set(m, CONFIG, sizes(8, 8) | MONO | side | SEND | RECEIVE | MASTER)
      run(m, 16 / HZ)
      expect(seen.data.slice(0, 16)).toBe(bits(0x3c, 8).repeat(2))
      expect((reg(m, FIFO1) >> 8) & 31).toBe(1)
      expect(reg(m, RX)).toBe(heard)
    }
  })
  it("keeps the last samples on the line while muted and lets the FIFO run (RM 0.98 §14.3.5)", () => {
    const m = port()
    const seen = sampled(m)
    for (const v of [1, 2, 3, 4, 5, 6]) set(m, TX, v)
    set(m, CONFIG, sizes(8, 8) | SEND | MASTER)
    run(m, 15 / HZ)
    set(m, CONFIG, sizes(8, 8) | MUTE | SEND | MASTER)
    run(m, 17 / HZ)
    expect(seen.data.slice(0, 32)).toBe([1, 2, 1, 2].map((v) => bits(v, 8)).join(""))
    expect(reg(m, FIFO1) & 31).toBe(14)
  })
  it("places 24-bit samples at the top of the word when asked (RM 0.98 §14.4.4)", () => {
    for (const [side, value] of [[0, 0x123456], [TO_LEFT, 0x12345600]]) {
      const m = port()
      tie(m, DO, m, DI)
      const seen = sampled(m)
      set(m, FIFO0, side)
      set(m, TX, value)
      set(m, CONFIG, sizes(24, 32) | SEND | RECEIVE | MASTER)
      run(m, 32 / HZ)
      expect(seen.data.slice(0, 24)).toBe(bits(0x123456, 24))
      expect(reg(m, RX)).toBe(value)
    }
  })
  it("exchanges samples as a slave of another port, delayed or not (RM 0.98 §14.2)", () => {
    for (const delay of [0, DELAYED]) {
      const a = port()
      const b = port()
      tie(a, BCLK, b, BCLK)
      tie(a, FS, b, FS)
      tie(a, DO, b, DI)
      tie(b, DO, a, DI)
      run(b, 1e-6)
      const format = sizes(16, 16) | delay | SEND | RECEIVE
      const fromMaster = [0x1111, 0x8000, 0x7fff, 0x1234]
      const fromSlave = [0xabcd, 0x0001, 0xfffe, 0x4321]
      for (const v of fromMaster) set(a, TX, v)
      for (const v of fromSlave) set(b, TX, v)
      set(b, CONFIG, format | SLAVE)
      expect([levelOf(b, BCLK), levelOf(b, FS)]).toEqual([null, null])
      set(a, CONFIG, format | MASTER)
      run(a, 66 / HZ)
      const take = (m: Bl616) => fromMaster.map(() => reg(m, RX))
      expect(take(b)).toEqual(fromMaster)
      expect(take(a)).toEqual(fromSlave)
    }
  })
  it("flags sixteen-word FIFOs that overflow or run dry and asks at the thresholds (RM 0.98 §14.3.7)", () => {
    const m = port()
    expect(reg(m, FIFO1)).toBe(16)
    set(m, INT, 0x07000000 | (6 << 8))
    expect(asks(m, IRQ_I2S)).toBe(true)
    set(m, FIFO1, 14 << 16)
    set(m, TX, 0)
    set(m, TX, 0)
    expect(asks(m, IRQ_I2S)).toBe(false)
    for (let n = 0; n < 15; n++) set(m, TX, n)
    expect(reg(m, FIFO0) & 0xf0).toBe(0x10)
    set(m, INT, 0x07000000 | (3 << 8))
    expect(asks(m, IRQ_I2S)).toBe(true)
    set(m, FIFO0, 1 << 2)
    expect(asks(m, IRQ_I2S)).toBe(false)
    set(m, CONFIG, sizes(16, 16) | SEND | RECEIVE | MASTER)
    run(m, (17 * 16 + 1) / HZ)
    expect(reg(m, FIFO0) & 0xf0).toBe(0x60)
    expect((reg(m, FIFO1) >> 8) & 31).toBe(16)
  })
})
