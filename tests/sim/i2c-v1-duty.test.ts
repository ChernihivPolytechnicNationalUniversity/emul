/**
 * The F4 I²C (v1) fast-mode duty cycle, RM0090 §27.6.8 I2C_CCR: DUTY=0 gives Tlow/Thigh = 2,
 * DUTY=1 gives Tlow/Thigh = 16/9 (Thigh = 9 × CCR × TPCLK1, Tlow = 16 × CCR × TPCLK1).
 * Measured on SCL while the master clocks an address byte out onto an empty, pulled-up bus.
 */
import { describe, expect, it } from "vitest"
import { I2c, I2C_SPECS } from "@/mcu/periph/i2c"

const HCLK = 168e6
const PCLK = 42e6
const R = { CR1: 0x00, CR2: 0x04, DR: 0x10, SR1: 0x14, CCR: 0x1c, TRISE: 0x20 }
const CR1 = { PE: 1 << 0, START: 1 << 8 }
const SR1_SB = 1 << 0
const CCR = { FS: 1 << 15, DUTY: 1 << 14 }

function measure(ccr: number): { low: number; high: number } {
  const i2c = new I2c(I2C_SPECS[0], "v1")
  i2c.setClock(PCLK, HCLK)
  let cycles = 0
  const now = () => cycles / HCLK
  const edges: { t: number; level: boolean }[] = []
  i2c.onOut = (line, level) => {
    // Nothing else on the bus: each line follows the master (pull-ups make a release read high).
    if (line === "SCL") edges.push({ t: now(), level })
    i2c.pinEdge(line, level)
  }
  const wr = (off: number, v: number) => i2c.write(off, v >>> 0, 4)
  const rd = (off: number) => i2c.read(off, 4)
  const until = (cond: () => boolean, seconds = 1e-3) => {
    const end = cycles + seconds * HCLK
    while (cycles < end && !cond()) {
      const step = Math.min(i2c.cyclesUntilEvent(), 20)
      cycles += step
      i2c.tick(step)
    }
    return cond()
  }
  wr(R.CR2, PCLK / 1e6)
  wr(R.CCR, ccr)
  wr(R.TRISE, 13)
  wr(R.CR1, CR1.PE)
  wr(R.CR1, CR1.PE | CR1.START)
  expect(until(() => (rd(R.SR1) & SR1_SB) !== 0), "SB after START").toBe(true)
  rd(R.SR1)
  wr(R.DR, 0x50 << 1)
  until(() => edges.length >= 14)
  // Whole periods from the middle of the byte, away from the START/first-bit setup.
  const lows: number[] = []
  const highs: number[] = []
  for (let i = 3; i + 1 < edges.length && i < 13; i++) {
    const d = edges[i + 1].t - edges[i].t
    ;(edges[i].level ? highs : lows).push(d)
  }
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  return { low: avg(lows), high: avg(highs) }
}

describe("I2C v1 fast-mode duty (RM0090 §27.6.8)", () => {
  it("DUTY=0: Tlow = 2 × CCR, Thigh = CCR (in PCLK1 periods)", () => {
    const ccr = 35 // 400 kHz from 42 MHz: 3 × 35 / 42 MHz = 2.5 µs
    const { low, high } = measure(CCR.FS | ccr)
    expect.soft(high * PCLK, "Thigh").toBeNear(ccr, 0.5)
    expect.soft(low * PCLK, "Tlow").toBeNear(2 * ccr, 0.5)
  })

  it("DUTY=1: Tlow = 16 × CCR, Thigh = 9 × CCR", () => {
    const ccr = 4 // 25 × 4 / 42 MHz ≈ 2.38 µs → 420 kHz, CubeMX's pick for 400 kHz at 16/9
    const { low, high } = measure(CCR.FS | CCR.DUTY | ccr)
    expect.soft(high * PCLK, "Thigh").toBeNear(9 * ccr, 0.5)
    expect.soft(low * PCLK, "Tlow").toBeNear(16 * ccr, 0.5)
    expect.soft(low, "SCL low longer than high").toBeGreaterThan(high)
  })
})
