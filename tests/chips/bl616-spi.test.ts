import { describe, expect, it } from "vitest"
import type { Bl616 } from "@/mcu/bl616/mcu"
import { asks, edgesOf, idleChip, levelOf, put, run, selectPin, word } from "../lib/bl616"

const SPI = 0x2000a200
const CONFIG = 0x00
const INT = 0x04
const BUSY = 0x08
const PERIODS = 0x10
const INTERVAL = 0x14
const IGNORED = 0x18
const PATIENCE = 0x1c
const FIFO0 = 0x80
const FIFO1 = 0x84
const TX = 0x88
const RX = 0x8c
const SPI_CLOCK = 0x200001b0
const PARM = 0x20000510
const [SS, SCLK, MISO, MOSI] = [12, 13, 10, 11]
const MASTER = 1
const SLAVE = 2
const HIGH_IDLE = 1 << 4
const FIRST_EDGE = 1 << 5
const LSB_FIRST = 1 << 6
const LAST_BYTE_FIRST = 1 << 7
const IGNORES = 1 << 8
const CONTINUOUS = 1 << 9
const THREE_PIN = 1 << 10
const DEGLITCH = 1 << 11
const MASTER_PADS = 1 << 12
const SWAP = 1 << 13
const END = 1
const TX_READY = 2
const RX_READY = 4
const TIMEOUT = 8
const TX_LATE = 16
const ERROR = 32
const IRQ_SPI = 43
/** 160 MHz by 16, the periods all ten clocks: a bit lasts 2 µs. */
const TEN = 0x09090909
const UNIT = 1e-6
const MODES = [FIRST_EDGE, 0, HIGH_IDLE | FIRST_EDGE, HIGH_IDLE]

const reg = (m: Bl616, at: number) => word(m, SPI + at)
const set = (m: Bl616, at: number, v: number) => put(m, SPI + at, v)

function port(config: number, pads = MASTER_PADS) {
  const m = idleChip()
  put(m, PARM, 0xb00 | pads)
  put(m, SPI_CLOCK, 0x100 | 15)
  for (const p of [SS, SCLK, MISO, MOSI]) selectPin(m, p, 1)
  set(m, PERIODS, TEN)
  set(m, INTERVAL, 9)
  set(m, CONFIG, config)
  return m
}
function tie(from: Bl616, out: number, to: Bl616, into: number) {
  const pass = () => to.gpio.setExternal(into, from.gpio.drive[out] === "high", to.gpio.drive[into])
  to.gpio.wired[into] = 1
  const before = from.gpio.onDrive
  from.gpio.onDrive = (p, d) => {
    before(p, d)
    if (p === out) pass()
  }
  pass()
}
/** The data bits an SPI device sees, by the edge its mode samples on. */
function heard(m: Bl616, mode: number) {
  const bits: number[] = []
  const before = m.gpio.onDrive
  const rising = mode === 0 || mode === 3
  m.gpio.onDrive = (p, d) => {
    before(p, d)
    if (p === SCLK && levelOf(m, SS) === "low" && (d === "high") === rising) bits.push(levelOf(m, MOSI) === "high" ? 1 : 0)
  }
  return bits
}
const bitsOf = (...bytes: number[]) => bytes.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((k) => (b >> k) & 1))

describe("bl616 spi master", () => {
  it("sends in all four clock modes and hears its own line back (RM 0.98 §9.3.1)", () => {
    MODES.forEach((bits, mode) => {
      const m = port(bits)
      tie(m, MOSI, m, MISO)
      run(m, UNIT)
      const seen = heard(m, mode)
      expect(levelOf(m, SCLK), `mode ${mode}`).toBe(mode > 1 ? "high" : "low")
      set(m, CONFIG, bits | MASTER)
      set(m, TX, 0xa7)
      run(m, 40 * UNIT)
      expect(seen, `mode ${mode}`).toEqual(bitsOf(0xa7))
      expect(reg(m, RX), `mode ${mode}`).toBe(0xa7)
      expect(levelOf(m, SCLK), `mode ${mode}`).toBe(mode > 1 ? "high" : "low")
    })
  })
  it("orders bytes and bits as its two examples of 0x123456 show (RM 0.98 §9.3.6 and §9.3.7)", () => {
    const orders = [[0, 0x56, 0x34, 0x12], [LSB_FIRST, 0x6a, 0x2c, 0x48], [LAST_BYTE_FIRST, 0x12, 0x34, 0x56]]
    for (const [order, ...bytes] of orders) {
      const m = port(FIRST_EDGE | order | (2 << 2) | MASTER)
      tie(m, MOSI, m, MISO)
      const seen = heard(m, 0)
      set(m, TX, 0xff123456)
      run(m, 80 * UNIT)
      expect(seen).toEqual(bitsOf(...bytes))
      expect(reg(m, RX)).toBe(0x123456)
    }
  })
  it("holds each phase for its period plus one and rests between frames (RM 0.98 §9.4.4 and §9.4.5)", () => {
    const m = port(FIRST_EDGE)
    set(m, PERIODS, 0x13090431)
    set(m, INTERVAL, 99)
    const select = edgesOf(m, SS)
    const clock = edgesOf(m, SCLK)
    set(m, TX, 0)
    set(m, TX, 0)
    set(m, CONFIG, FIRST_EDGE | MASTER)
    run(m, 100 * UNIT)
    const tenths = (from: number, to: number) => Math.round((to - from) * 1e7)
    expect(tenths(select[0].at, clock[0].at)).toBe(50)
    expect(tenths(clock[0].at, clock[1].at)).toBe(10)
    expect(tenths(clock[1].at, clock[2].at)).toBe(20)
    expect(tenths(clock[15].at, select[1].at)).toBe(25)
    expect(tenths(select[1].at, select[2].at)).toBe(100)
  })
  it("keeps the select low between frames in continuous mode (RM 0.98 §9.3.2)", () => {
    for (const mode of [FIRST_EDGE, 0]) {
      const m = port(mode | CONTINUOUS)
      const select = edgesOf(m, SS)
      const seen = heard(m, mode ? 0 : 1)
      for (const v of [0x12, 0x34, 0x56]) set(m, TX, v)
      set(m, CONFIG, mode | CONTINUOUS | MASTER)
      run(m, 100 * UNIT)
      expect(select.map((e) => e.level)).toEqual([false, true])
      expect(seen).toEqual(bitsOf(0x12, 0x34, 0x56))
    }
  })
  it("fits 32, 16, 8 and 8 frames in a FIFO counted in bytes (RM 0.98 §9.2 and §9.4.9)", () => {
    ;[32, 16, 8, 8].forEach((frames, size) => {
      const m = port(size << 2)
      expect(reg(m, FIFO1) & 63).toBe(32)
      for (let n = 0; n < frames; n++) set(m, TX, n)
      expect(reg(m, FIFO1) & 63).toBe(0)
      expect(reg(m, FIFO0) & 0xf0).toBe(0)
      set(m, TX, 1)
      expect(reg(m, FIFO0) & 0xf0).toBe(0x10)
      expect(reg(m, INT) & ERROR).toBe(ERROR)
      set(m, FIFO0, 1 << 2)
      expect(reg(m, INT) & ERROR).toBe(0)
      expect(reg(m, FIFO1) & 63).toBe(32)
    })
  })
  it("flags a receive FIFO read empty or written full until it is cleared (RM 0.98 §9.4.8)", () => {
    const m = port(MASTER)
    reg(m, RX)
    expect(reg(m, FIFO0) & 0xf0).toBe(0x80)
    set(m, FIFO0, 1 << 3)
    for (let n = 0; n < 33; n++) {
      set(m, TX, n)
      run(m, 22 * UNIT)
    }
    expect(reg(m, FIFO0) & 0xf0).toBe(0x40)
    expect((reg(m, FIFO1) >> 8) & 63).toBe(32)
    set(m, FIFO0, 1 << 3)
    expect(reg(m, FIFO0) & 0xf0).toBe(0)
  })
  it("asks for the core at the FIFO thresholds and at the end, when unmasked (RM 0.98 §9.3.11)", () => {
    const m = port(0)
    expect(reg(m, INT)).toBe((0x3f003f00 | TX_READY) >>> 0)
    expect(asks(m, IRQ_SPI)).toBe(false)
    set(m, FIFO1, (29 << 16) | (1 << 24))
    set(m, INT, 0x3f000000 | ((0x3f & ~TX_READY) << 8))
    expect(asks(m, IRQ_SPI)).toBe(true)
    for (let n = 0; n < 3; n++) set(m, TX, n)
    expect(asks(m, IRQ_SPI)).toBe(false)
    set(m, INT, 0x3f000000 | ((0x3f & ~(RX_READY | END)) << 8))
    set(m, CONFIG, MASTER)
    run(m, 17.5 * UNIT)
    expect(reg(m, INT) & (END | RX_READY)).toBe(0)
    run(m, 70 * UNIT)
    expect(reg(m, INT) & (END | RX_READY)).toBe(END | RX_READY)
    expect(asks(m, IRQ_SPI)).toBe(true)
    reg(m, RX)
    reg(m, RX)
    set(m, INT, 0x3f000000 | ((0x3f & ~(RX_READY | END)) << 8) | (1 << 16))
    expect(reg(m, INT) & (END | RX_READY)).toBe(0)
    expect(asks(m, IRQ_SPI)).toBe(false)
  })
  it("is busy from the select to the end of the rest (RM 0.98 §9.4.3)", () => {
    const m = port(MASTER)
    expect(reg(m, BUSY)).toBe(0)
    set(m, TX, 1)
    expect(reg(m, BUSY)).toBe(1)
    run(m, 25 * UNIT)
    expect(reg(m, BUSY)).toBe(0)
  })
  it("drops the received bits between the two ignore points (RM 0.98 §9.3.4)", () => {
    const m = port(FIRST_EDGE | CONTINUOUS | IGNORES)
    tie(m, MOSI, m, MISO)
    set(m, IGNORED, 15)
    for (const v of [0x11, 0x22, 0x33]) set(m, TX, v)
    set(m, CONFIG, FIRST_EDGE | CONTINUOUS | IGNORES | MASTER)
    run(m, 80 * UNIT)
    expect((reg(m, FIFO1) >> 8) & 63).toBe(1)
    expect(reg(m, RX)).toBe(0x33)
  })
  it("swaps the data pads and turns them round for a slave (Bouffalo SDK, glb_reg.h, GLB_PARM_CFG0)", () => {
    const m = port(FIRST_EDGE | MASTER)
    run(m, UNIT)
    expect([SS, SCLK, MISO, MOSI].map((p) => levelOf(m, p))).toEqual(["high", "low", null, "low"])
    put(m, PARM, 0xb00 | MASTER_PADS | SWAP)
    expect([SS, SCLK, MISO, MOSI].map((p) => levelOf(m, p))).toEqual(["high", "low", "low", null])
    put(m, PARM, 0xb00)
    expect([SS, SCLK, MISO, MOSI].map((p) => levelOf(m, p))).toEqual([null, null, null, null])
  })
})

describe("bl616 spi slave", () => {
  function pair(mode: number, slave = 0) {
    const a = port(mode)
    const b = port(mode | slave | SLAVE, 0)
    tie(a, SCLK, b, SCLK)
    tie(a, MOSI, b, MOSI)
    tie(a, SS, b, SS)
    tie(b, MISO, a, MISO)
    run(b, UNIT)
    return { a, b }
  }
  it("exchanges frames with a master in all four modes (RM 0.98 §9.3.3)", () => {
    MODES.forEach((bits, mode) => {
      const { a, b } = pair(bits | CONTINUOUS | (1 << 2))
      for (const v of [0x1234, 0xabcd]) set(a, TX, v)
      for (const v of [0x5678, 0x9f01]) set(b, TX, v)
      expect(levelOf(b, MISO)).toBeNull()
      set(a, CONFIG, bits | CONTINUOUS | (1 << 2) | MASTER)
      run(a, 80 * UNIT)
      expect([reg(b, RX), reg(b, RX)], `mode ${mode}`).toEqual([0x1234, 0xabcd])
      expect([reg(a, RX), reg(a, RX)], `mode ${mode}`).toEqual([0x5678, 0x9f01])
      expect(reg(b, INT) & (END | TX_LATE | ERROR), `mode ${mode}`).toBe(END)
      expect(levelOf(b, MISO)).toBeNull()
    })
  })
  it("reports a frame it had no data for (RM 0.98 §9.4.2, spi_txu_int)", () => {
    const { a, b } = pair(FIRST_EDGE)
    set(a, CONFIG, FIRST_EDGE | MASTER)
    set(a, TX, 0x42)
    run(a, 40 * UNIT)
    expect(reg(b, INT) & TX_LATE).toBe(TX_LATE)
    expect(reg(b, FIFO0) & 0xf0).toBe(0x20)
    set(b, INT, 0x3f003f00 | (1 << 20))
    expect(reg(b, INT) & TX_LATE).toBe(0)
  })
  it("throws a cut frame away and goes on with its next word (RM 0.98 §9.3.3)", () => {
    const { a, b } = pair(FIRST_EDGE)
    for (const v of [0x11, 0x22]) set(b, TX, v)
    set(a, CONFIG, FIRST_EDGE | MASTER)
    set(a, TX, 0x99)
    run(a, 8 * UNIT)
    set(a, CONFIG, FIRST_EDGE)
    expect((reg(b, FIFO1) >> 8) & 63).toBe(0)
    set(a, CONFIG, FIRST_EDGE | MASTER)
    set(a, TX, 0x77)
    run(a, 40 * UNIT)
    expect(reg(b, RX)).toBe(0x77)
    expect(reg(a, RX)).toBe(0x22)
  })
  it("times out once the clock has been still for the set value (RM 0.98 §9.3.8)", () => {
    const { a, b } = pair(FIRST_EDGE)
    set(b, PATIENCE, 1000)
    set(a, CONFIG, FIRST_EDGE | MASTER)
    set(a, TX, 0x55)
    run(a, 40 * UNIT)
    run(b, 90 * UNIT)
    expect(reg(b, INT) & TIMEOUT).toBe(0)
    run(b, 20 * UNIT)
    expect(reg(b, INT) & TIMEOUT).toBe(TIMEOUT)
  })
  it("listens without a select in three-pin mode (RM 0.98 §9.4.1, cr_spi_s_3pin_mode)", () => {
    const { a, b } = pair(0, THREE_PIN)
    selectPin(b, SS, 11)
    set(a, CONFIG, MASTER)
    set(a, TX, 0x3c)
    run(a, 40 * UNIT)
    expect(reg(b, RX)).toBe(0x3c)
  })
  it("filters pulses no wider than the set count of clocks (RM 0.98 §9.3.5)", () => {
    const m = port(FIRST_EDGE | THREE_PIN | DEGLITCH | (4 << 12) | SLAVE, 0)
    m.gpio.wired[SCLK] = 1
    m.gpio.setExternal(SCLK, false, null)
    set(m, TX, 0xff)
    const pulse = (clocks: number) => {
      m.gpio.setExternal(SCLK, true, null)
      run(m, clocks / 10e6)
      m.gpio.setExternal(SCLK, false, null)
      run(m, UNIT)
    }
    for (let n = 0; n < 8; n++) pulse(4)
    expect(reg(m, FIFO1) & 63).toBe(31)
    for (let n = 0; n < 8; n++) pulse(6)
    expect(reg(m, FIFO1) & 63).toBe(32)
    expect((reg(m, FIFO1) >> 8) & 63).toBe(1)
  })
})
