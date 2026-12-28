/**
 * The I²C slave scaffold on the shared framer: address match, a slave refusing a byte (NACK),
 * a read ended by the master's NACK (the slave lets go of SDA), repeated START, and another
 * part's address left alone — with the analyser's decoder fed the same wire and agreeing.
 */
import { describe, expect, it } from "vitest"
import { I2cSlave } from "@/sim/digital-part"
import { decodeI2c, type EdgeSeries } from "@/sim/protocols"
import { I2cTestMaster } from "../lib/i2c-master"

/** A register file at 0x2A: first byte written is the pointer; refuses writes to 0xFx. */
class Regs extends I2cSlave {
  readonly pins = ["SDA", "SCL"] as const
  regs = Array.from({ length: 256 }, (_, i) => i ^ 0x5a)
  ptr = 0
  first = true
  reads = 0
  constructor() {
    super("U1", "SDA", "SCL")
  }
  protected address() {
    return 0x2a
  }
  protected onSelected() {
    this.first = true
  }
  protected onByte(b: number) {
    if (this.first) {
      this.first = false
      this.ptr = b
      return
    }
    if (this.ptr >= 0xf0) return false
    this.regs[this.ptr++] = b
  }
  protected nextByte() {
    this.reads++
    return this.regs[this.ptr++ & 0xff]
  }
  configure() {}
  snapshot() {
    return null
  }
}

/** Records SDA/SCL as the bus resolves them, for the decoder. */
function recorded(part: Regs) {
  const sda: [number, boolean][] = [[0, true]]
  const scl: [number, boolean][] = [[0, true]]
  const input = part.input.bind(part)
  part.input = (pin, level, time) => {
    ;(pin === "SDA" ? sda : scl).push([time, level])
    input(pin, level, time)
  }
  const series = (xs: [number, boolean][]): EdgeSeries => ({ times: Float64Array.from(xs.map((x) => x[0])), levels: Uint8Array.from(xs.map((x) => (x[1] ? 1 : 0))), count: xs.length, last: xs[xs.length - 1][1] })
  return () => decodeI2c(series(sda), series(scl), 0, Infinity).map((f) => f.text)
}

describe("I²C slave scaffold", () => {
  it("writes, then reads back through a repeated START; the master's NACK ends the read", () => {
    const s = new Regs()
    const decoded = recorded(s)
    const m = new I2cTestMaster(s)
    m.start()
    expect.soft(m.write(0x2a << 1), "address ACK").toBe(true)
    expect.soft(m.write(0x10), "pointer ACK").toBe(true)
    expect.soft(m.write(0x11), "data ACK").toBe(true)
    m.start()
    expect.soft(m.write((0x2a << 1) | 1), "read address ACK").toBe(true)
    expect.soft([m.read(true), m.read(false)], "pointer moved past the write").toEqual([0x11 ^ 0x5a, 0x12 ^ 0x5a])
    // After the NACK the slave must not hold SDA: the master can make a STOP.
    m.stop()
    expect.soft(s.drive("SDA"), "SDA released").toBe(null)
    expect.soft(s.reads, "no byte fetched past the NACK").toBe(2)
    expect.soft(decoded().join(" | ")).toBe("S | 0x2A W A | 0x10 A | 0x11 A | Sr | 0x2A R A | 0x4B 'K' A | 0x48 'H' N | P")
  })

  it("NACKs a byte the part refuses, and the analyser marks it", () => {
    const s = new Regs()
    const decoded = recorded(s)
    const m = new I2cTestMaster(s)
    m.start()
    m.write(0x2a << 1)
    m.write(0xf0)
    expect(m.write(0x01), "refused").toBe(false)
    m.stop()
    expect(decoded()).toEqual(["S", "0x2A W A", "0xF0 A", "0x01 N", "P"])
  })

  it("leaves another address alone", () => {
    const s = new Regs()
    const m = new I2cTestMaster(s)
    m.start()
    expect.soft(m.write(0x2b << 1), "no ACK").toBe(false)
    expect.soft(m.write(0x00), "nothing after it either").toBe(false)
    m.stop()
    expect.soft(s.drive("SDA")).toBe(null)
  })
})

/** Needs 50 µs after every byte written to it: holds SCL low through the acknowledge's fall. */
class Slow extends Regs {
  protected onByte(b: number) {
    this.stretch(50e-6)
    return super.onByte(b)
  }
}

describe("I²C clock stretching (UM10204 §3.1.9)", () => {
  it("holds SCL low after each byte; the master waits and the data goes through", () => {
    const s = new Slow()
    const m = new I2cTestMaster(s)
    m.start()
    m.write(0x2a << 1)
    m.write(0x20)
    m.write(0x77)
    m.write(0x78)
    m.stop()
    // From the SCL fall into the acknowledge slot the master spends two quarter periods (2 × 2.5 µs)
    // before it releases SCL; it waits out the remaining 45 µs of each stretch.
    expect.soft(m.stretched * 1e6, "three bytes × (50 − 5) µs").toBeNear(3 * 45, 0.01)
    expect.soft(s.regs.slice(0x20, 0x22), "written").toEqual([0x77, 0x78])
    expect.soft(s.drive("SCL"), "SCL let go").toBe(null)
  })

  it("reports each stretch to the bus monitor, on its SCL pin, as long as it held the line", () => {
    const s = new Slow()
    const m = new I2cTestMaster(s)
    m.start()
    m.write(0x2a << 1)
    m.write(0x20)
    m.write(0x77)
    m.stop()
    expect(s.busEvents.map((e) => [e.kind, e.pin, Math.round((e.to - e.from) * 1e6)])).toEqual([
      ["stretch", "SCL", 50],
      ["stretch", "SCL", 50],
    ])
  })
})
