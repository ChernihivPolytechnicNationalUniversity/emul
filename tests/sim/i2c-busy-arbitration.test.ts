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
import { I2c, I2C_SPECS } from "@/mcu/periph/i2c"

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
function bench(flavour: "v1" | "v2") {
  const i2c = new I2c(I2C_SPECS[0], flavour)
  i2c.setClock(HCLK, HCLK)
  let cycles = 0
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
  const run = (seconds: number, until: () => boolean = () => false) => {
    const end = cycles + seconds * HCLK
    while (cycles < end && !until()) {
      const step = Math.min(i2c.cyclesUntilEvent(), 4)
      cycles += step
      i2c.tick(step)
    }
    return until()
  }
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

describe("I2C v1: BUSY follows the bus", () => {
  it("a slave holding SDA low keeps BUSY set and the START waiting; nine clocks and a STOP free it", () => {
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
  })

  it("a STOP clears BUSY after someone else's transfer", () => {
    const b = bench("v1")
    b.set("SDA", false) // START
    b.set("SCL", false)
    expect.soft(b.rd(V1.SR2) & SR2_BUSY).toBe(SR2_BUSY)
    b.set("SCL", true)
    b.set("SDA", true) // STOP
    expect.soft(b.rd(V1.SR2) & SR2_BUSY).toBe(0)
  })
})

describe("I2C v2: BUSY from START to STOP", () => {
  it("is set by a START on the bus and cleared by the STOP", () => {
    const b = bench("v2")
    expect.soft(b.rd(V2.ISR) & ISR_BUSY, "idle").toBe(0)
    b.set("SDA", false)
    expect.soft(b.rd(V2.ISR) & ISR_BUSY, "after a START").toBe(ISR_BUSY)
    b.set("SDA", true)
    expect.soft(b.rd(V2.ISR) & ISR_BUSY, "after the STOP").toBe(0)
  })
})

describe.each(["v1", "v2"] as const)("I2C %s: arbitration", (flavour) => {
  it("loses it when sending a 1 that reads back 0: ARLO, lines released, slave mode", () => {
    const b = bench(flavour)
    let pulled = false
    // The other master sends 0x20 (0010 0000) while we send 0x50 << 1 = 0xA0 (1010 0000):
    // the first bit differs — we release SDA for a 1 and read its 0.
    if (flavour === "v1") {
      b.wr(V1.CR1, 1 | (1 << 8))
      b.run(1e-3, () => (b.rd(V1.SR1) & SR1_SB) !== 0)
      b.rd(V1.SR1)
      b.wr(V1.DR, 0xa0)
    } else b.wr(V2.CR2, (0x50 << 1) | (1 << 13) | (1 << 16))
    // Pull SDA as soon as SCL rises with our SDA released: the other master's 0.
    const flag = flavour === "v1" ? () => (b.rd(V1.SR1) & SR1_ARLO) !== 0 : () => (b.rd(V2.ISR) & ISR_ARLO) !== 0
    const lost = b.run(2e-3, () => {
      if (!pulled && b.own.SDA && b.level.SCL === false) {
        b.set("SDA", false)
        pulled = true
      }
      return flag()
    })
    expect.soft(lost, "ARLO").toBe(true)
    expect.soft(b.own.SDA && b.own.SCL, "both lines released").toBe(true)
    if (flavour === "v1") expect.soft(b.rd(V1.SR2) & SR2_MSL, "no longer master").toBe(0)
  })
})
