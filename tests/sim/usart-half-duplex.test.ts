/**
 * STM32 USART single-wire half-duplex (HDSEL, RM0090 §30.3.10), the way 1-Wire over a USART uses
 * it: TX is released between frames, the receiver reads the TX pad and so hears its own frame —
 * and whatever else pulls the line low meanwhile. A 1-Wire reset is 0xF0 at 9600 baud: alone on
 * the line it comes back 0xF0; a presence pulse over its data bits brings back less.
 */
import { describe, expect, it } from "vitest"
import { Usart, USART_SPECS } from "@/mcu/periph/usart"

const HCLK = 16e6
const V1 = { SR: 0x00, DR: 0x04, BRR: 0x08, CR1: 0x0c, CR3: 0x14 }
const CR1 = { RE: 1 << 2, TE: 1 << 3, UE: 1 << 13 }
const HDSEL = 1 << 3
const RXNE = 1 << 5

/** A USART in half-duplex on an open-drain line with a pull-up, and a slave that may pull it low over [from, to) seconds. */
function line(baud: number) {
  const u = new Usart(USART_SPECS[1], "v1")
  u.setClock(HCLK, HCLK)
  const drives: (boolean | null)[] = []
  let tx: boolean | null = null
  u.onTx = (level) => {
    tx = level
    drives.push(level)
  }
  u.write(V1.BRR, Math.round(HCLK / baud), 4)
  u.write(V1.CR3, HDSEL, 4)
  u.write(V1.CR1, CR1.UE | CR1.TE | CR1.RE, 4)
  let cycle = 0
  let level = true
  const run = (seconds: number, slaveLow: (t: number) => boolean = () => false) => {
    const end = cycle + Math.round(seconds * HCLK)
    for (; cycle < end; cycle++) {
      // Open drain: low when TX or the slave pulls it; the pull-up otherwise.
      const now = !(tx === false || slaveLow(cycle / HCLK))
      if (now !== level) {
        level = now
        u.rxEdge(level)
      }
      u.tick(1)
    }
  }
  return { u, drives, run, time: () => cycle / HCLK }
}

describe("USART half-duplex (HDSEL)", () => {
  it("TX is released, not driven high, while no frame goes out", () => {
    const { u, drives, run } = line(9600)
    expect.soft(drives, "enabled: not driven high").toEqual([])
    u.write(V1.DR, 0x55, 4)
    run(1.2e-3)
    expect.soft(drives.at(-1), "after the frame: released").toBeNull()
  })

  it("hears its own frame: 0xF0 alone on the line comes back 0xF0", () => {
    const { u, run } = line(9600)
    u.write(V1.DR, 0xf0, 4)
    run(1.2e-3)
    expect.soft(u.read(V1.SR, 4) & RXNE).toBeTruthy()
    expect.soft(u.read(V1.DR, 4)).toBe(0xf0)
  })

  it("a presence pulse over the data bits comes back as less than 0xF0", () => {
    const { u, run, time } = line(9600)
    const start = time()
    u.write(V1.DR, 0xf0, 4)
    // 0xF0 at 9600: start + four 0s = 521 µs low; the slave answers 30 µs after the rise for 120 µs.
    const rise = start + 5 / 9600
    run(1.2e-3, (t) => t >= rise + 30e-6 && t < rise + 150e-6)
    const got = u.read(V1.DR, 4)
    expect(got).toBeLessThan(0xf0)
    expect(got & 0x0f).toBe(0)
  })

  it("a 1-Wire read slot at 115200: 0xFF comes back 0xFF for a 1, less for a slave's 0", () => {
    const { u, run, time } = line(115200)
    u.write(V1.DR, 0xff, 4)
    run(100e-6)
    expect.soft(u.read(V1.DR, 4), "1").toBe(0xff)
    const start = time()
    u.write(V1.DR, 0xff, 4)
    // The slave holds the line from the start bit's fall for 30 µs: bits 0–2 at 8.68 µs each read 0.
    run(100e-6, (t) => t >= start && t < start + 30e-6)
    expect.soft(u.read(V1.DR, 4) & 1, "0").toBe(0)
  })
})
