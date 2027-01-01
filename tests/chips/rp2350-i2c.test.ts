import { describe, expect, it } from "vitest"
import type { Rp2350 } from "@/mcu/rp2350/mcu"
import { idleChip, put, selectPin, word } from "../lib/rp2350"
import { i2cTarget, OpenDrain, runBus } from "../lib/rp2350-bus"

const I2C0 = 0x40090000
const I2C1 = 0x40098000
const CON = 0x00
const TAR = 0x04
const SAR = 0x08
const DATA = 0x10
const RAW = 0x34
const RX_TL = 0x38
const TX_TL = 0x3c
const CLR_RD_REQ = 0x50
const CLR_TX_ABRT = 0x54
const ENABLE = 0x6c
const STATUS = 0x70
const TXFLR = 0x74
const RXFLR = 0x78
const ABORT = 0x80
const READ = 0x100
const STOP = 0x200
const RESTART = 0x400
const FIRST = 0x800
const RX_OVER = 1 << 1
const RX_FULL = 1 << 2
const TX_EMPTY = 1 << 4
const RD_REQ = 1 << 5
const TX_ABRT = 1 << 6
const RX_DONE = 1 << 7
const STOP_DET = 1 << 9
const GEN_CALL = 1 << 11
const MASTER = 0x63
const TEN_BIT = 0x10
const RESTART_EN = 0x20
const BYTE = 1e-4

const reg = (m: Rp2350, at: number, unit = I2C0) => word(m, unit + at)
const send = (m: Rp2350, ...commands: number[]) => commands.forEach((c) => put(m, I2C0 + DATA, c))

function setMaster(m: Rp2350, target: number, control: number) {
  put(m, I2C0 + ENABLE, 0)
  put(m, I2C0 + CON, control)
  put(m, I2C0 + TAR, target)
  put(m, I2C0 + 0x14, 48)
  put(m, I2C0 + 0x18, 59)
  put(m, I2C0 + 0xa0, 5)
  put(m, I2C0 + 0x7c, 4)
  put(m, I2C0 + ENABLE, 1)
}
function master(target: number, control = MASTER) {
  const m = idleChip()
  const bus = new OpenDrain(m, [0], [1])
  for (const p of [0, 1]) selectPin(m, p, 3, 0x5a)
  setMaster(m, target, control)
  return { m, bus }
}
function pair(slave: number, address: number, target = address, control = MASTER) {
  const m = idleChip()
  const bus = new OpenDrain(m, [0, 2], [1, 3])
  for (const p of [0, 1, 2, 3]) selectPin(m, p, 3, 0x5a)
  put(m, I2C1 + ENABLE, 0)
  put(m, I2C1 + CON, slave)
  put(m, I2C1 + SAR, address)
  put(m, I2C1 + ENABLE, 1)
  setMaster(m, target, control)
  return { m, bus }
}

describe("rp2350 i2c master", () => {
  it("writes, restarts and reads, acknowledging all but the last byte (RP2350 datasheet, §12.2.6.3 and table 1112)", () => {
    const { m, bus } = master(0x50)
    const target = i2cTarget(m, bus, 0x50)
    target.reply = [0xde, 0xad]
    send(m, 0x12, 0x34, READ | RESTART, READ | STOP)
    runBus(m, bus, 8 * BYTE)
    expect(bus.events).toEqual(["S", "a0+", "12+", "34+", "S", "a1+", "de+", "ad-", "P"])
    expect(target.got).toEqual([0x12, 0x34])
    expect([reg(m, DATA), reg(m, DATA)]).toEqual([FIRST | 0xde, 0xad])
    expect(reg(m, STATUS)).toBe(0b110)
  })

  it("clocks at HCNT + SPKLEN + 7 and LCNT + 1 cycles of clk_sys (§12.2.14.1)", () => {
    const { m, bus } = master(0x50)
    i2cTarget(m, bus, 0x50)
    send(m, STOP | 0x55)
    runBus(m, bus, 4 * BYTE)
    const cycles = (seconds: number) => Math.round(seconds * 12e6)
    expect(Math.abs(cycles((bus.rises[8] - bus.rises[1]) / 7) - 120)).toBeLessThanOrEqual(1)
    expect(Math.abs(cycles(bus.falls[2] - bus.rises[1]) - 60)).toBeLessThanOrEqual(1)
  })

  it("reaches 10-bit addresses, with a restart before it reads (§12.2.6.2.2 and §12.2.6.3.2)", () => {
    const { m, bus } = master(0x2a5, MASTER | TEN_BIT)
    const target = i2cTarget(m, bus, 0x2a5, true)
    target.reply = [0x77, 0x78]
    send(m, 0x11, READ | STOP)
    runBus(m, bus, 9 * BYTE)
    expect(bus.events).toEqual(["S", "f4+", "a5+", "11+", "S", "f5+", "77-", "P"])
    send(m, READ | STOP)
    runBus(m, bus, 9 * BYTE)
    expect(bus.events.slice(8)).toEqual(["S", "f4+", "a5+", "S", "f5+", "78-", "P"])
    expect([reg(m, DATA), reg(m, DATA)]).toEqual([FIRST | 0x77, FIRST | 0x78])
  })

  it("names what was not acknowledged and stops: address, second address byte, data (table 1138)", () => {
    const refused = (target: number, control: number, address: number, ten: boolean, after: number) => {
      const { m, bus } = master(target, control)
      i2cTarget(m, bus, address, ten).refuse = (n) => n === after
      send(m, 1, 2, STOP | 3)
      runBus(m, bus, 6 * BYTE)
      expect(bus.events.at(-1)).toBe("P")
      expect(reg(m, RAW) & TX_ABRT).toBe(TX_ABRT)
      expect(reg(m, TXFLR)).toBe(0)
      return reg(m, ABORT) & 0x1ffff
    }
    expect(refused(0x51, MASTER, 0x50, false, 9)).toBe(1 << 0)
    expect(refused(0x2a5, MASTER | TEN_BIT, 0x1a5, true, 9)).toBe(1 << 1)
    expect(refused(0x1a5, MASTER | TEN_BIT, 0x1a4, true, 9)).toBe(1 << 2)
    expect(refused(0x50, MASTER, 0x50, false, 1)).toBe(1 << 3)
  })

  it("drops what is written after an abort until IC_CLR_TX_ABRT is read (§12.2.10.1.2)", () => {
    const { m, bus } = master(0x51)
    i2cTarget(m, bus, 0x51).refuse = (n) => n === 0
    send(m, STOP | 1)
    runBus(m, bus, 4 * BYTE)
    send(m, STOP | 2)
    runBus(m, bus, 4 * BYTE)
    expect(bus.events).toEqual(["S", "a2+", "01-", "P"])
    reg(m, CLR_TX_ABRT)
    expect(reg(m, ABORT)).toBe(0)
    send(m, STOP | 3)
    runBus(m, bus, 4 * BYTE)
    expect(bus.events.slice(4)).toEqual(["S", "a2+", "03-", "P"])
  })

  it("waits for a device that stretches the clock (§12.2.9)", () => {
    const { m, bus } = master(0x50)
    const target = i2cTarget(m, bus, 0x50)
    target.stretch = 50e-6
    send(m, 0x12, STOP | 0x34)
    runBus(m, bus, 10 * BYTE)
    expect(target.got).toEqual([0x12, 0x34])
    expect(bus.events.at(-1)).toBe("P")
    expect(bus.rises[8] - bus.falls[8]).toBeGreaterThan(49e-6)
  })

  it("holds SCL low when commands run out without a STOP, until more come or it is aborted (§12.2.10)", () => {
    const { m, bus } = master(0x50)
    i2cTarget(m, bus, 0x50)
    send(m, 1)
    runBus(m, bus, 5 * BYTE)
    expect(bus.scl).toBe(false)
    send(m, 2)
    runBus(m, bus, 3 * BYTE)
    expect(bus.events).toEqual(["S", "a0+", "01+", "02+"])
    put(m, I2C0 + ENABLE, 3)
    runBus(m, bus, 3 * BYTE)
    expect(bus.events.at(-1)).toBe("P")
    expect([reg(m, ABORT) & 0x1ffff, reg(m, ENABLE)]).toEqual([1 << 16, 1])
  })

  it("lets go of the bus when another master wins the arbitration (§12.2.8)", () => {
    const { m, bus } = master(0x50)
    i2cTarget(m, bus, 0x50)
    const rival = bus.attach(() => {
      if (bus.rises.length === 11 && !bus.scl) rival.sda = false
    })
    send(m, STOP | 0xff)
    runBus(m, bus, 4 * BYTE)
    expect(reg(m, ABORT) & 0x1ffff).toBe(1 << 12)
    expect([m.gpio.drive[0], m.gpio.drive[1]]).toEqual(["pullup", "pullup"])
  })

  it("sends STOP and START where a restart is due but IC_RESTART_EN is 0 (table 1112, RESTART)", () => {
    const { m, bus } = master(0x50, MASTER & ~RESTART_EN)
    i2cTarget(m, bus, 0x50)
    send(m, 0x12, RESTART | STOP | 0x13)
    runBus(m, bus, 9 * BYTE)
    expect(bus.events).toEqual(["S", "a0+", "12+", "P", "S", "a0+", "13+", "P"])
  })

  it("asks for data by the FIFO thresholds (table 1120 and table 1121)", () => {
    const { m, bus } = master(0x50)
    i2cTarget(m, bus, 0x50).reply = [1, 2, 3]
    put(m, I2C0 + RX_TL, 2)
    put(m, I2C0 + TX_TL, 1)
    send(m, READ, READ, READ | STOP)
    expect(reg(m, RAW) & TX_EMPTY).toBe(0)
    runBus(m, bus, 1.5 * BYTE)
    expect(reg(m, RAW) & (TX_EMPTY | RX_FULL)).toBe(0)
    runBus(m, bus, 5 * BYTE)
    expect(reg(m, RAW) & (TX_EMPTY | RX_FULL)).toBe(TX_EMPTY | RX_FULL)
    reg(m, DATA)
    expect(reg(m, RAW) & RX_FULL).toBe(0)
  })
})

describe("rp2350 i2c slave", () => {
  it("acknowledges its address and data and files the bytes (§12.2.10.1.3)", () => {
    const { m, bus } = pair(2, 0x33)
    send(m, 0xaa, STOP | 0xbb)
    runBus(m, bus, 5 * BYTE)
    expect(bus.events).toEqual(["S", "66+", "aa+", "bb+", "P"])
    expect([reg(m, DATA, I2C1), reg(m, DATA, I2C1)].map((v) => v & 255)).toEqual([0xaa, 0xbb])
    expect(reg(m, RAW, I2C1) & STOP_DET).toBe(STOP_DET)
  })

  it("holds SCL low on a read until it is given each byte, and tells of the last (§12.2.10.1.2)", () => {
    const { m, bus } = pair(2, 0x33)
    send(m, READ, READ | STOP)
    for (const v of [0x5c, 0x6d]) {
      runBus(m, bus, 3 * BYTE)
      expect(bus.scl).toBe(false)
      expect(reg(m, RAW, I2C1) & RD_REQ).toBe(RD_REQ)
      reg(m, CLR_RD_REQ, I2C1)
      put(m, I2C1 + DATA, v)
    }
    runBus(m, bus, 3 * BYTE)
    expect(bus.events).toEqual(["S", "67+", "5c+", "6d-", "P"])
    expect(reg(m, RAW, I2C1) & (RX_DONE | RD_REQ)).toBe(RX_DONE)
  })

  it("throws out data left in its FIFO when a read request comes (§12.2.10.1.2, step 4)", () => {
    const { m, bus } = pair(2, 0x33)
    put(m, I2C1 + DATA, 0x99)
    send(m, READ | STOP)
    runBus(m, bus, 4 * BYTE)
    expect(reg(m, RAW, I2C1) & (TX_ABRT | RD_REQ)).toBe(TX_ABRT | RD_REQ)
    expect(reg(m, ABORT, I2C1) & (1 << 13)).toBe(1 << 13)
    expect(bus.scl).toBe(false)
  })

  it("empties its FIFO when the master takes fewer bytes than it was given (§12.2.10.1.4)", () => {
    const { m, bus } = pair(2, 0x33)
    send(m, READ | STOP)
    runBus(m, bus, 3 * BYTE)
    for (const v of [1, 2, 3]) put(m, I2C1 + DATA, v)
    runBus(m, bus, 3 * BYTE)
    expect(bus.events).toEqual(["S", "67+", "01-", "P"])
    expect(reg(m, TXFLR, I2C1)).toBe(0)
  })

  it("answers to a 10-bit address of its own (table 1109, IC_10BITADDR_SLAVE)", () => {
    const { m, bus } = pair(2 | 8, 0x233, 0x233, MASTER | TEN_BIT)
    send(m, STOP | 0xaa)
    runBus(m, bus, 5 * BYTE)
    expect(bus.events).toEqual(["S", "f4+", "33+", "aa+", "P"])
    expect(reg(m, RXFLR, I2C1)).toBe(1)
  })

  it("keeps quiet for another address and takes a general call (table 1104)", () => {
    const { m, bus } = pair(2, 0x33, 0x34)
    send(m, STOP | 1)
    runBus(m, bus, 4 * BYTE)
    expect(bus.events).toEqual(["S", "68-", "P"])
    reg(m, CLR_TX_ABRT)
    setMaster(m, 0x800, MASTER)
    send(m, STOP | 6)
    runBus(m, bus, 4 * BYTE)
    expect(bus.events.slice(3)).toEqual(["S", "00+", "06+", "P"])
    expect(reg(m, RAW, I2C1) & GEN_CALL).toBe(GEN_CALL)
    expect(reg(m, DATA, I2C1) & 255).toBe(6)
  })

  it("loses the byte that finds sixteen in its FIFO and says so (table 1119, RX_OVER)", () => {
    const { m, bus } = pair(2, 0x33)
    for (let n = 0; n < 16; n++) send(m, n)
    runBus(m, bus, 17 * BYTE)
    expect([reg(m, RXFLR, I2C1), reg(m, RAW, I2C1) & RX_OVER]).toEqual([16, 0])
    send(m, STOP | 16)
    runBus(m, bus, 3 * BYTE)
    expect([reg(m, RXFLR, I2C1), reg(m, RAW, I2C1) & RX_OVER]).toEqual([16, RX_OVER])
  })
})
