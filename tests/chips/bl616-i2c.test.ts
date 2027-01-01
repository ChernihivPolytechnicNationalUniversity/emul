import { describe, expect, it } from "vitest"
import { asks, idleChip, put, selectPin, word } from "../lib/bl616"
import { i2cTarget, OpenDrain, runBus } from "../lib/rp2350-bus"

const PORTS = [{ base: 0x2000a300, func: 5, irq: 48 }, { base: 0x2000a900, func: 6, irq: 55 }]
const CONFIG = 0x00
const INT = 0x04
const SUB = 0x08
const BUSY = 0x0c
const START = 0x10
const STOP = 0x14
const DATA = 0x18
const FIFO0 = 0x80
const FIFO1 = 0x84
const TX = 0x88
const RX = 0x8c
const I2C_CLOCK = 0x20000180
const [SCL, SDA] = [14, 11]
const ENABLE = 1
const READ = 2
const DEGLITCH = 4
const SYNC = 8
const SUB_ON = 0x10
const WIDE = 0x80
const END = 1
const NAK = 8
const LOST = 16
const ERROR = 32
/** The 40 MHz crystal by four: a phase of 25 clocks lasts 2.5 µs, a bit 10 µs. */
const PHASES = 0x18181818
const BIT = 1e-5

const to = (address: number, bytes: number) => (address << 8) | ((bytes - 1) << 20)

function master(n = 0, pins = [SDA, SCL]) {
  const m = idleChip()
  put(m, I2C_CLOCK, (3 << 24) | (3 << 16))
  const bus = new OpenDrain(m, [pins[0]], [pins[1]])
  for (const p of pins) selectPin(m, p, PORTS[n].func)
  const { base } = PORTS[n]
  for (const at of [START, STOP, DATA]) put(m, base + at, PHASES)
  return { m, bus, reg: (at: number) => word(m, base + at), set: (at: number, v: number) => put(m, base + at, v) }
}

describe("bl616 i2c", () => {
  it("writes and reads on both ports, even pins SCL and odd pins SDA (RM 0.98 §11.5.8)", () => {
    PORTS.forEach((port, n) => {
      const { m, bus, reg, set } = master(n, n ? [1, 0] : [SDA, SCL])
      const target = i2cTarget(m, bus, 0x50)
      set(TX, 0x44332211)
      set(TX, 0x55)
      set(CONFIG, to(0x50, 5) | SYNC | ENABLE)
      runBus(m, bus, 70 * BIT)
      expect(bus.events).toEqual(["S", "a0+", "11+", "22+", "33+", "44+", "55+", "P"])
      expect(target.got).toEqual([0x11, 0x22, 0x33, 0x44, 0x55])
      expect(reg(INT) & (END | NAK | LOST | ERROR)).toBe(END)
      set(CONFIG, SYNC)
      bus.events.length = 0
      target.reply = [1, 2, 3, 4, 5]
      set(CONFIG, to(0x50, 5) | SYNC | READ | ENABLE)
      runBus(m, bus, 70 * BIT)
      expect(bus.events).toEqual(["S", "a1+", "01+", "02+", "03+", "04+", "05-", "P"])
      expect((reg(FIFO1) >> 8) & 3).toBe(2)
      expect([reg(RX), reg(RX)]).toEqual([0x04030201, 5])
      set(INT, 0x3f000000 | (0x3e << 8))
      expect(asks(m, port.irq)).toBe(true)
      set(INT, 0x3f000000 | (0x3e << 8) | (1 << 16))
      expect(asks(m, port.irq)).toBe(false)
    })
  })
  it("sends one to four sub-address bytes, then a new start to read (RM 0.98 §11.5.4 and §11.9.3)", () => {
    for (const count of [1, 2, 3, 4]) {
      const { m, bus, reg, set } = master()
      i2cTarget(m, bus, 0x68).reply = [0xbe]
      set(SUB, 0x0d0c0b0a)
      set(CONFIG, to(0x68, 1) | SYNC | READ | SUB_ON | ((count - 1) << 5) | ENABLE)
      runBus(m, bus, 80 * BIT)
      expect(bus.events).toEqual(["S", "d0+", ...["0a+", "0b+", "0c+", "0d+"].slice(0, count), "S", "d1+", "be-", "P"])
      expect(reg(RX)).toBe(0xbe)
    }
  })
  it("spreads a ten-bit address over two bytes and repeats the first to read (RM 0.98 §11.3.2)", () => {
    const { m, bus, reg, set } = master()
    const target = i2cTarget(m, bus, 0x2a5, true)
    set(TX, 0x77)
    set(CONFIG, to(0x2a5, 1) | SYNC | WIDE | ENABLE)
    runBus(m, bus, 40 * BIT)
    expect(bus.events).toEqual(["S", "f4+", "a5+", "77+", "P"])
    set(CONFIG, 0)
    bus.events.length = 0
    target.reply = [0x99]
    set(CONFIG, to(0x2a5, 1) | SYNC | WIDE | READ | ENABLE)
    runBus(m, bus, 60 * BIT)
    expect(bus.events).toEqual(["S", "f4+", "a5+", "S", "f5+", "99-", "P"])
    expect(reg(RX)).toBe(0x99)
  })
  it("stops after a byte nobody takes and reports it (RM 0.98 §11.8, I2C_NACK_RECV_INT)", () => {
    const { m, bus, reg, set } = master()
    set(TX, 0)
    set(CONFIG, to(0x20, 4) | SYNC | ENABLE)
    runBus(m, bus, 20 * BIT)
    expect(bus.events).toEqual(["S", "40-", "P"])
    expect(reg(INT) & (END | NAK)).toBe(END | NAK)
    expect(reg(BUSY)).toBe(0)
    set(INT, 0x3f003f00 | (1 << 19) | (1 << 16))
    expect(reg(INT) & (END | NAK)).toBe(0)
  })
  it("times a bit by the four data phases, each a clock longer than set (RM 0.98 §11.4)", () => {
    const { m, bus, set } = master()
    i2cTarget(m, bus, 0x50)
    set(DATA, 0x090b0709)
    set(CONFIG, to(0x50, 1) | ENABLE)
    runBus(m, bus, 30 * BIT, 1e-7)
    expect(bus.rises[2] - bus.rises[1]).toBeCloseTo(40 / 10e6, 9)
    expect(bus.falls[2] - bus.rises[1]).toBeCloseTo(20 / 10e6, 9)
  })
  it("comes to 100 and 400 kHz with the periods the SDK works out for them (bflb_i2c.c, bflb_i2c_set_frequence)", () => {
    for (const [hz, data] of [[100e3, 0x63636063], [400e3, 0x200f0d21]]) {
      const { m, bus, set } = master()
      put(m, I2C_CLOCK, 3 << 24)
      i2cTarget(m, bus, 0x50)
      set(DATA, data)
      set(CONFIG, to(0x50, 1) | SYNC | ENABLE)
      runBus(m, bus, 30 / hz, 1e-7)
      const period = (bus.rises[7] - bus.rises[1]) / 6
      expect(Math.abs(period * hz - 1)).toBeLessThan(0.02)
    }
  })
  it("waits while a device holds the clock low (RM 0.98 §11.9.1, cr_i2c_scl_sync_en)", () => {
    const { m, bus, reg, set } = master()
    const target = i2cTarget(m, bus, 0x50)
    target.stretch = 20 * BIT
    set(TX, 0xc3)
    set(CONFIG, to(0x50, 1) | SYNC | ENABLE)
    runBus(m, bus, 30 * BIT)
    expect(reg(INT) & END).toBe(0)
    runBus(m, bus, 60 * BIT)
    expect(target.got).toEqual([0xc3])
    expect(reg(INT) & END).toBe(END)
  })
  it("gives the bus up when another master holds the data low against it (RM 0.98 §11.3.3)", () => {
    const { m, bus, reg, set } = master()
    let clocks = 0
    const other = bus.attach((scl) => {
      if (scl) return
      clocks++
      other.sda = clocks < 5
    })
    set(TX, 0xff)
    set(CONFIG, to(0x7f, 1) | SYNC | ENABLE)
    runBus(m, bus, 40 * BIT)
    expect(reg(INT) & (LOST | NAK)).toBe(LOST)
    expect(bus.rises.length).toBeLessThan(7)
    expect([SCL, SDA].map((p) => m.gpio.drive[p])).toEqual([null, null])
  })
  it("waits for another master's stop before its own start (RM 0.98 §11.3.3)", () => {
    const { m, bus, reg, set } = master()
    i2cTarget(m, bus, 0x50)
    const other = bus.attach(() => {})
    other.sda = false
    bus.solve()
    expect(reg(BUSY)).toBe(1)
    set(TX, 1)
    set(CONFIG, to(0x50, 1) | SYNC | ENABLE)
    runBus(m, bus, 20 * BIT)
    expect(bus.events).toEqual(["S"])
    other.sda = true
    bus.solve()
    runBus(m, bus, 40 * BIT)
    expect(bus.events).toEqual(["S", "P", "S", "a0+", "01+", "P"])
  })
  it("flags FIFOs of two words that overflow or run dry (RM 0.98 §11.6)", () => {
    const { m, bus, reg, set } = master()
    const target = i2cTarget(m, bus, 0x50)
    expect(reg(FIFO1) & 3).toBe(2)
    for (const v of [1, 2, 3]) set(TX, v)
    expect(reg(FIFO0) & 0xf0).toBe(0x10)
    expect(reg(INT) & ERROR).toBe(ERROR)
    set(FIFO0, 1 << 2)
    reg(RX)
    expect(reg(FIFO0) & 0xf0).toBe(0x80)
    set(FIFO0, 1 << 3)
    set(TX, 0x04030201)
    set(CONFIG, to(0x50, 5) | SYNC | ENABLE)
    runBus(m, bus, 70 * BIT)
    expect(reg(FIFO0) & 0xf0).toBe(0x20)
    set(CONFIG, 0)
    set(FIFO0, 1 << 2)
    target.reply = Array.from({ length: 12 }, (_, n) => n)
    set(CONFIG, to(0x50, 12) | SYNC | READ | ENABLE)
    runBus(m, bus, 130 * BIT)
    expect(reg(FIFO0) & 0xf0).toBe(0x40)
    expect([reg(RX), reg(RX)]).toEqual([0x03020100, 0x07060504])
  })
  it("does not see pulses the deglitch filter takes out (RM 0.98 §11.9.1, cr_i2c_deg_cnt)", () => {
    for (const [filter, busy] of [[0, 1], [DEGLITCH | (15 << 28), 0]]) {
      const { m, bus, reg, set } = master()
      set(CONFIG, SYNC | filter)
      const noise = bus.attach(() => {})
      noise.sda = false
      bus.solve()
      expect(reg(BUSY)).toBe(busy)
      runBus(m, bus, 1e-6, 1e-7)
      noise.sda = true
      bus.solve()
      runBus(m, bus, 5e-6)
      expect(reg(BUSY)).toBe(0)
    }
  })
})
