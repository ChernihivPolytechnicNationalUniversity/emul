/**
 * The STM32 I²C master and a bus it does not own alone (RM0090 §27.3.3–27.3.4, §27.6.7;
 * RM0385 §30.4.8, §30.7.7):
 *  - v1 BUSY follows the bus: set while SDA or SCL is low (a slave stuck holding SDA after a
 *    reset mid-read), cleared by a STOP; a START waits for it, so HAL's first check times out
 *    with HAL_BUSY, and nine clocks plus a STOP free it;
 *  - v2 BUSY is set by a START on the bus and cleared by a STOP;
 *  - sending a 1 while someone else pulls SDA low loses arbitration: ARLO, lines released,
 *    back to slave mode.
 */
import { describe, expect, it } from "vitest"
import { STM32F446RE } from "@/mcu/chip"
import { bareStm32 } from "../lib/bare-stm32"
import { I2c, I2C_SPECS } from "@/mcu/periph/i2c"
import { i2cClock } from "../lib/i2c-block"

const HCLK = 16e6
const V1 = { CR1: 0x00, CR2: 0x04, DR: 0x10, SR1: 0x14, SR2: 0x18, CCR: 0x1c, TRISE: 0x20 }
const V2 = { CR1: 0x00, CR2: 0x04, TIMINGR: 0x10, ISR: 0x18, ICR: 0x1c, TXDR: 0x28 }
const SR1_SB = 1 << 0
const SR1_ARLO = 1 << 9
const SR2_MSL = 1 << 0
const SR2_BUSY = 1 << 1
const ISR_BUSY = 1 << 15
const ISR_ARLO = 1 << 9

/** The block on a wired-AND bus with one other party whose SDA/SCL drive the test sets. */
function bench(flavour: "v1" | "v2", i2c = new I2c(I2C_SPECS[0], flavour)) {
  i2c.setClock(HCLK, HCLK)
  const own = { SDA: true, SCL: true }
  const other = { SDA: true, SCL: true }
  const level = { SDA: true, SCL: true }
  const resolve = () => {
    for (const line of ["SCL", "SDA"] as const) {
      const l = own[line] && other[line]
      if (l !== level[line]) {
        level[line] = l
        i2c.pinEdge(line, l)
      }
    }
  }
  i2c.onOut = (line, l) => {
    own[line] = l
    resolve()
  }
  const wr = (off: number, v: number) => i2c.write(off, v >>> 0, 4)
  const rd = (off: number) => i2c.read(off, 4) >>> 0
  const { run } = i2cClock(i2c, HCLK, 4)
  const set = (line: "SDA" | "SCL", l: boolean) => {
    other[line] = l
    resolve()
  }
  if (flavour === "v1") {
    wr(V1.CR2, 16)
    wr(V1.CCR, 80) // 100 kHz
    wr(V1.TRISE, 17)
    wr(V1.CR1, 1)
  } else {
    wr(V2.TIMINGR, 0x30420f13)
    wr(V2.CR1, 1)
  }
  return { i2c, wr, rd, run, set, level, own }
}

describe("I2C v1 BUSY", () => {
  it("stays set and holds the START back while a slave holds SDA low, until a STOP (RM0390 pp. 762–769)", () => {
    const b = bench("v1")
    b.set("SDA", false) // the slave was mid-byte when the MCU reset
    expect.soft(b.rd(V1.SR2) & SR2_BUSY, "BUSY with SDA held low").toBe(SR2_BUSY)
    b.wr(V1.CR1, 1 | (1 << 8))
    expect.soft(b.run(1e-3, () => (b.rd(V1.SR1) & SR1_SB) !== 0), "no START while the bus is busy").toBe(false)
    // Bus recovery, as firmware does it with the pins as GPIO: the slave lets go, a STOP is seen.
    b.set("SCL", false)
    b.set("SDA", true)
    b.set("SCL", true)
    b.set("SDA", false)
    b.set("SDA", true)
    expect.soft(b.run(1e-3, () => (b.rd(V1.SR1) & SR1_SB) !== 0), "the waiting START goes once the bus is free").toBe(true)
    expect.soft(b.rd(V1.SR2) & (SR2_BUSY | SR2_MSL), "master now").toBe(SR2_BUSY | SR2_MSL)

    const { mcu, set, pending } = bareStm32(STM32F446RE)
    set(0x40023840, 1 << 21)
    const f = bench("v1", mcu.i2c[0])
    f.wr(V1.CR1, 0x101)
    f.run(20e-6)
    f.wr(V1.DR, 0)
    expect.soft(f.rd(V1.SR1) & 1, "SB requires SR1 before DR").toBe(1)
    f.wr(V1.DR, 0)
    f.set("SDA", false)
    f.rd(V1.SR1)
    f.run(100e-6)
    f.rd(V1.SR2)
    expect.soft(f.rd(V1.SR1) & 0x82, "ACK between SR1 and SR2 clears ADDR and releases TX").toBe(0x80)
    f.wr(V1.DR, 0)
    f.run(100e-6)
    expect.soft(f.rd(V1.SR1) & 4, "TX BTF").toBe(4)
    f.rd(V1.DR)
    expect.soft(f.rd(V1.SR1) & 4, "DR read clears TX BTF").toBe(0)
    f.wr(V1.CR1, 0xc01)
    f.wr(V1.CR1, 0xc00)
    expect.soft(f.rd(V1.CR1), "PE clear drops ACK and POS").toBe(0)
    f.set("SDA", true)
    f.wr(V1.CR1, 0x8000)
    f.wr(V1.CCR, 80)
    expect.soft([f.rd(V1.CR1), f.rd(V1.CCR)], "SWRST holds reset").toEqual([0x8000, 0])
    f.wr(V1.CR1, 0)
    f.wr(V1.CCR, 80)
    expect.soft(f.rd(V1.CCR), "SWRST released").toBe(80)

    const standing = () => f.rd(V1.CR1) & 0x200
    const address = (byte: number) => {
      f.run(1e-3, () => (f.rd(V1.SR1) & SR1_SB) !== 0)
      f.wr(V1.DR, byte)
      f.set("SDA", false)
      f.run(1e-3, () => (f.rd(V1.SR1) & 2) !== 0)
      f.rd(V1.SR2)
    }
    f.wr(V1.CR2, 16 | (1 << 9))
    expect.soft([pending(31), pending(32)], "ITEVTEN with no event").toEqual([false, false])
    f.wr(V1.CR1, 0x101)
    f.run(1e-3, () => (f.rd(V1.SR1) & SR1_SB) !== 0)
    expect.soft([pending(31), pending(32)], "SB asks for I2C1_EV and not for I2C1_ER (RM0390 p. 237)").toEqual([true, false])
    f.wr(V1.CR2, 16)
    address(0)
    f.wr(V1.DR, 0)
    f.run(100e-6)
    f.set("SDA", true)
    f.set("SCL", false)
    f.wr(V1.CR1, 0x201)
    f.run(5e-3)
    expect.soft(standing(), "STOP stays set while a client stretches SCL (RM0390 p. 768)").toBe(0x200)
    f.set("SCL", true)
    const bothClear = () => standing() === 0 && (f.rd(V1.SR2) & SR2_BUSY) === 0
    expect.soft(f.run(100e-6, bothClear), "and clears with the STOP on the wire").toBe(true)

    f.wr(V1.CR1, 0x101)
    address(0)
    f.wr(V1.DR, 0)
    f.wr(V1.DR, 0)
    f.wr(V1.CR1, 0x101)
    let sawBtf = false
    f.run(1e-3, () => {
      sawBtf ||= (f.rd(V1.SR1) & 4) !== 0
      return (f.rd(V1.SR1) & SR1_SB) !== 0
    })
    expect.soft(sawBtf, "no BTF before a repeated START with a byte waiting in DR (RM0390 p. 769)").toBe(false)

    f.set("SDA", false)
    f.wr(V1.CR1, 0x8000)
    f.wr(V1.CR1, 0)
    f.wr(V1.CCR, 80)
    f.wr(V1.CR1, 0x101)
    // github.com/uliano/brio docs/stm32f4/i2c.md: SWRST leaves the next START parking while the line is held, measured on a NUCLEO-F446RE.
    expect.soft(f.run(1e-3, () => (f.rd(V1.SR1) & SR1_SB) !== 0), "SWRST sees the held SDA").toBe(false)
    f.set("SDA", true)
    expect.soft(f.run(1e-3, () => (f.rd(V1.SR1) & SR1_SB) !== 0), "released: the START goes").toBe(true)
  })

  it("is cleared by a STOP after someone else's transfer", () => {
    const b = bench("v1")
    b.set("SDA", false) // START
    b.set("SCL", false)
    expect.soft(b.rd(V1.SR2) & SR2_BUSY).toBe(SR2_BUSY)
    b.set("SCL", true)
    b.set("SDA", true) // STOP
    expect.soft(b.rd(V1.SR2) & SR2_BUSY).toBe(0)
  })
})

describe("I2C v2 BUSY", () => {
  it("is set by a START on the bus and cleared by the STOP", () => {
    const b = bench("v2")
    expect.soft(b.rd(V2.ISR) & ISR_BUSY, "idle").toBe(0)
    b.set("SDA", false)
    expect.soft(b.rd(V2.ISR) & ISR_BUSY, "after a START").toBe(ISR_BUSY)
    b.set("SDA", true)
    expect.soft(b.rd(V2.ISR) & ISR_BUSY, "after the STOP").toBe(0)
  })
})

describe("I2C arbitration", () => {
  // The other master sends 0x20 (0010 0000) while we send 0x50 << 1 = 0xA0 (1010 0000):
  // the first bit differs — we release SDA for a 1 and read its 0.
  const loseFirstBit = (b: ReturnType<typeof bench>, lost: () => boolean) => {
    let pulled = false
    return b.run(2e-3, () => {
      if (!pulled && b.own.SDA && b.level.SCL === false) {
        b.set("SDA", false)
        pulled = true
      }
      return lost()
    })
  }

  it("is lost by v1 when a 1 reads back 0: ARLO, lines released, slave mode", () => {
    const b = bench("v1")
    b.wr(V1.CR1, 1 | (1 << 8))
    b.run(1e-3, () => (b.rd(V1.SR1) & SR1_SB) !== 0)
    b.rd(V1.SR1)
    b.wr(V1.DR, 0xa0)
    expect.soft(loseFirstBit(b, () => (b.rd(V1.SR1) & SR1_ARLO) !== 0), "ARLO").toBe(true)
    expect.soft(b.own, "both lines released").toEqual({ SDA: true, SCL: true })
    expect.soft(b.rd(V1.SR2) & SR2_MSL, "no longer master").toBe(0)
  })

  it("is lost by v2 when a 1 reads back 0: ARLO, lines released", () => {
    const b = bench("v2")
    b.wr(V2.CR2, (0x50 << 1) | (1 << 13) | (1 << 16))
    expect.soft(loseFirstBit(b, () => (b.rd(V2.ISR) & ISR_ARLO) !== 0), "ARLO").toBe(true)
    expect.soft(b.own, "both lines released").toEqual({ SDA: true, SCL: true })
  })
})
